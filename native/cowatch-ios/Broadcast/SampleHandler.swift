import CoreImage
import CoreMedia
import Dispatch
import Foundation
import ImageIO
import ReplayKit

final class SampleHandler: RPBroadcastSampleHandler {
    private let context = CIContext(options: [.cacheIntermediates: false])
    private let rgb = CGColorSpaceCreateDeviceRGB()
    private let gray = CGColorSpaceCreateDeviceGray()
    private let uploadSlot = DispatchSemaphore(value: 1)
    private var activeUpload: URLSessionDataTask?
    private var mic: CowatchAudio?
    private let micState = NSLock()
    private var settingsReady = false
    private var micStopping = false
    private var notifications: CowatchNotifications?
    private var audio: CowatchAudio?
    private var previousThumbnail: [UInt8]?
    private var config = CowatchConfig(server: "", token: "")
    private var appGroupOK = false
    private var broadcasting = false
    private var nextFrameAt: TimeInterval = 0
    private var seq = 0
    private var sentFrameProbe = false

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        let defaults = CowatchConfig.groupDefaults
        config = CowatchConfig.load(from: defaults)
        micState.lock()
        audio = CowatchAudio(config: config)
        mic = nil
        settingsReady = false
        micStopping = false
        micState.unlock()
        notifications = CowatchNotifications(config: config)
        (defaults ?? .standard).set(0, forKey: "CowatchInbox." + config.server + ".count")
        appGroupOK = defaults != nil
        previousThumbnail = nil
        nextFrameAt = 0
        seq = 0
        broadcasting = true
        sentFrameProbe = false
        CowatchProbe.send(CowatchProbe(event: "start", appGroupOK: appGroupOK,
                                       hasServer: !config.server.isEmpty, hasToken: !config.token.isEmpty,
                                       note: ""), server: config.server)

        if uploadSlot.wait(timeout: .now()) == .success {
            activeUpload = upload(heartbeat(event: "start")) { [uploadSlot] in uploadSlot.signal() }
        }
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        guard broadcasting else { return }
        if sampleBufferType == .audioMic {
            let micAllowed = CowatchConfig.groupDefaults?.bool(forKey: CowatchSettings.microphoneKey) ?? false
            micState.lock()
            let channel: CowatchAudio?
            if !micStopping && settingsReady && micAllowed {
                if mic == nil { mic = CowatchAudio(config: config, microphone: true) }
                channel = mic
            } else {
                mic = nil
                channel = nil
            }
            micState.unlock()
            channel?.enqueue(sampleBuffer)
            return
        }
        if sampleBufferType == .audioApp {
            micState.lock()
            let channel = audio
            micState.unlock()
            channel?.enqueue(sampleBuffer)
            return
        }
        guard sampleBufferType == .video, let buffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            return
        }
        let now = ProcessInfo.processInfo.systemUptime
        guard now >= nextFrameAt, uploadSlot.wait(timeout: .now()) == .success else { return }
        nextFrameAt = now + 3

        autoreleasepool {
            var image = CIImage(cvPixelBuffer: buffer)
            if let value = CMGetAttachment(sampleBuffer, key: RPVideoSampleOrientationKey as CFString,
                                           attachmentModeOut: nil) as? NSNumber,
               let orientation = CGImagePropertyOrientation(rawValue: value.uint32Value) {
                image = image.oriented(orientation)
            }
            let extent = image.extent
            let scale = min(1, 720 / max(extent.width, extent.height))
            let width = max(1, Int((extent.width * scale).rounded()))
            let height = max(1, Int((extent.height * scale).rounded()))
            let resized = image
                .transformed(by: CGAffineTransform(translationX: -extent.minX, y: -extent.minY))
                .transformed(by: CGAffineTransform(scaleX: CGFloat(width) / extent.width,
                                                   y: CGFloat(height) / extent.height))
                .cropped(to: CGRect(x: 0, y: 0, width: CGFloat(width), height: CGFloat(height)))
            let thumbnail = grayscaleThumbnail(resized)
            let changed = frameDifference(thumbnail)
            let lastStatus = (activeUpload?.response as? HTTPURLResponse)?.statusCode ?? 0
            if previousThumbnail != nil, changed < 0.01, activeUpload?.error == nil, (200..<300).contains(lastStatus) {
                activeUpload = upload(heartbeat(width: width, height: height, changed: changed)) {
                    [uploadSlot] in uploadSlot.signal()
                }
                return
            }
            let quality = CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String)
            guard let jpeg = context.jpegRepresentation(of: resized, colorSpace: rgb, options: [quality: 0.6]) else {
                uploadSlot.signal()
                return
            }

            if !sentFrameProbe {
                sentFrameProbe = true
                CowatchProbe.send(CowatchProbe(event: "firstFrame", appGroupOK: appGroupOK,
                                               hasServer: !config.server.isEmpty, hasToken: !config.token.isEmpty,
                                               note: "\(width)x\(height) \(jpeg.count)B"), server: config.server)
            }
            previousThumbnail = thumbnail
            activeUpload = upload(heartbeat(width: width, height: height, jpeg: jpeg, changed: changed)) {
                [uploadSlot] in uploadSlot.signal()
            }
        }
    }

    override func broadcastFinished() {
        broadcasting = false
        micState.lock()
        micStopping = true
        settingsReady = false
        let channels = [audio, mic].compactMap { $0 }
        micState.unlock()
        let audioDeadline = DispatchTime.now() + 3
        let drained = DispatchGroup()
        for channel in channels {
            drained.enter()
            channel.finish { drained.leave() }
        }
        if uploadSlot.wait(timeout: .now() + .milliseconds(500)) == .success {
            uploadSlot.signal()
        } else {
            activeUpload?.cancel()
        }
        activeUpload = nil
        // ReplayKit 在回调结束后可能立即回收插件，两路音频共用同一个收尾期限。
        _ = drained.wait(timeout: audioDeadline)
        let stopped = DispatchSemaphore(value: 0)
        _ = upload(heartbeat(event: "stop")) { stopped.signal() }
        _ = stopped.wait(timeout: .now() + 2)
        micState.lock()
        audio = nil
        mic = nil
        micState.unlock()
    }

    private func grayscaleThumbnail(_ image: CIImage) -> [UInt8] {
        let thumbnail = image.transformed(by: CGAffineTransform(
            scaleX: 16 / image.extent.width, y: 16 / image.extent.height
        ))
        var pixels = [UInt8](repeating: 0, count: 16 * 16)
        pixels.withUnsafeMutableBytes { bytes in
            if let base = bytes.baseAddress {
                context.render(thumbnail, toBitmap: base, rowBytes: 16,
                               bounds: CGRect(x: 0, y: 0, width: 16, height: 16), format: .L8, colorSpace: gray)
            }
        }
        return pixels
    }

    private func frameDifference(_ pixels: [UInt8]) -> Double {
        guard let previousThumbnail else { return 0 }
        let total = zip(pixels, previousThumbnail).reduce(0) { sum, pair in
            sum + abs(Int(pair.0) - Int(pair.1))
        }
        return Double(total) / Double(pixels.count * 255)
    }

    private func heartbeat(width: Int = 0, height: Int = 0, jpeg: Data? = nil, changed: Double = 0,
                           event: String? = nil) -> Heartbeat {
        defer { seq += 1 }
        micState.lock()
        let currentAudio = audio
        let currentMic = mic
        micState.unlock()
        return Heartbeat(
            seq: seq, w: width, h: height, bytes: jpeg?.count ?? 0, changed: changed,
            appGroupOK: appGroupOK, event: event, frame: jpeg?.base64EncodedString(), audioChunks: currentAudio?.sentChunks,
            micChunks: currentMic?.sentChunks,
            notified: (CowatchConfig.groupDefaults ?? .standard).integer(forKey: "CowatchInbox." + config.server + ".count")
        )
    }

    private func upload(_ heartbeat: Heartbeat, completion: @escaping () -> Void) -> URLSessionDataTask? {
        guard let request = try? config.request(for: heartbeat) else {
            completion()
            return nil
        }
        let task = CowatchHTTP.session.dataTask(with: request) { [weak self, notifications] data, response, _ in
            defer { completion() }
            guard (response as? HTTPURLResponse)?.statusCode == 200, let data,
                  let ack = try? JSONDecoder().decode(HeartbeatReply.self, from: data) else { return }
            if let settings = ack.settings, let self {
                self.micState.lock()
                settings.save(to: CowatchConfig.groupDefaults)
                if !self.micStopping { self.settingsReady = true }
                self.micState.unlock()
            }
            if !ack.messages.isEmpty, let notifications {
                Task { await notifications.deliver(ack.messages, fromExtension: true) }
            }
        }
        task.resume()
        return task
    }
}
