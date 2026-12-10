import AudioToolbox
import AVFoundation
import CoreMedia
import Dispatch
import Foundation

final class CowatchAudio {
    private static let sampleRate = 16_000
    private let chunkFrames: Int
    private let microphone: Bool
    private static let maxInputFrames = 8_192

    private let config: CowatchConfig
    private let queue = DispatchQueue(label: "echo.cowatch.audio", qos: .utility)
    // Bound the copied input waiting for conversion. ReplayKit owns the original.
    private let inputSlots = DispatchSemaphore(value: 4)
    private let countLock = NSLock()
    private var acceptedChunks = 0

    // Conversion, chunk assembly and upload scheduling all run on queue.
    private var resampler: Resampler?
    private var pcm = Data()
    private var squareSum = 0.0
    private var uploading = false
    private var queuedWAV: Data?
    private var onDrained: (() -> Void)?

    init(config: CowatchConfig, microphone: Bool = false) {
        self.microphone = microphone
        self.chunkFrames = (microphone ? 5 : 10) * Self.sampleRate
        self.config = config
    }

    var sentChunks: Int {
        countLock.lock()
        defer { countLock.unlock() }
        return acceptedChunks
    }

    func enqueue(_ buffer: CMSampleBuffer) {
        guard microphoneEnabled else { return }
        let total = CMSampleBufferGetNumSamples(buffer)
        guard total > 0, total <= Int(Int32.max) else { return }
        var offset = 0
        while offset < total {
            guard inputSlots.wait(timeout: .now()) == .success else { return }
            let frames = min(total - offset, Self.maxInputFrames)
            // ReplayKit owns the sample buffer only for the duration of its callback.
            guard let input = PCMInput(buffer, offset: offset, frames: frames) else {
                inputSlots.signal()
                return
            }
            queue.async { [self] in
                defer { inputSlots.signal() }
                autoreleasepool { consume(input) }
            }
            offset += frames
        }
    }

    func finish(_ completion: @escaping () -> Void) {
        queue.async { [self] in
            onDrained = completion
            resampler?.convert([], endOfStream: true, output: append)
            resampler = nil
            emitChunk(minFrames: 2 * Self.sampleRate)
            finishIfDrained()
        }
    }

    private var microphoneEnabled: Bool {
        !microphone || CowatchConfig.groupDefaults?.bool(forKey: CowatchSettings.microphoneKey) == true
    }

    private func consume(_ input: PCMInput) {
        guard microphoneEnabled else { return }
        if resampler?.inputRate != input.sampleRate {
            resampler?.convert([], endOfStream: true, output: append)
            resampler = Resampler(inputRate: input.sampleRate)
        }
        resampler?.convert(input.monoSamples(), output: append)
    }

    private struct PCMInput {
        let sampleRate: Double
        let frames: Int
        let channels: Int
        let planar: Bool
        let isFloat: Bool
        let bigEndian: Bool
        let bytes: Data

        init?(_ buffer: CMSampleBuffer, offset: Int, frames: Int) {
            guard let description = CMSampleBufferGetFormatDescription(buffer),
                  let stream = CMAudioFormatDescriptionGetStreamBasicDescription(description)?.pointee,
                  stream.mFormatID == kAudioFormatLinearPCM,
                  (8_000...192_000).contains(stream.mSampleRate) else { return nil }

            let flags = stream.mFormatFlags
            let channels = Int(stream.mChannelsPerFrame)
            let planar = flags & kAudioFormatFlagIsNonInterleaved != 0
            let isFloat = flags & kAudioFormatFlagIsFloat != 0
            let bytesPerSample = isFloat ? 4 : 2
            let channelsPerBuffer = planar ? 1 : channels
            guard (1...8).contains(channels), stream.mBitsPerChannel == UInt32(bytesPerSample * 8),
                  stream.mBytesPerFrame == UInt32(bytesPerSample * channelsPerBuffer),
                  isFloat || flags & kAudioFormatFlagIsSignedInteger != 0 else { return nil }

            let count = planar ? channels : 1
            let planeBytes = frames * Int(stream.mBytesPerFrame)
            let buffers = AudioBufferList.allocate(maximumBuffers: count)
            defer { buffers.unsafeMutablePointer.deallocate() }
            buffers.unsafeMutablePointer.pointee.mNumberBuffers = UInt32(count)
            var bytes = Data(count: planeBytes * count)
            let status = bytes.withUnsafeMutableBytes { (raw: UnsafeMutableRawBufferPointer) -> OSStatus in
                for plane in 0..<count {
                    buffers[plane] = AudioBuffer(mNumberChannels: UInt32(channelsPerBuffer),
                                                 mDataByteSize: UInt32(planeBytes),
                                                 mData: raw.baseAddress!.advanced(by: plane * planeBytes))
                }
                return CMSampleBufferCopyPCMDataIntoAudioBufferList(buffer, at: Int32(offset), frameCount: Int32(frames),
                                                                    into: buffers.unsafeMutablePointer)
            }
            guard status == noErr else { return nil }
            self.sampleRate = stream.mSampleRate
            self.frames = frames
            self.channels = channels
            self.planar = planar
            self.isFloat = isFloat
            self.bigEndian = flags & kAudioFormatFlagIsBigEndian != 0
            self.bytes = bytes
        }

        func monoSamples() -> [Float] {
            bytes.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
                var mono = [Float](repeating: 0, count: frames)
                for frame in 0..<frames {
                    for channel in 0..<channels {
                        let sample = planar ? channel * frames + frame : frame * channels + channel
                        if isFloat {
                            let word = raw.loadUnaligned(fromByteOffset: sample * 4, as: UInt32.self)
                            let value = Float(bitPattern: bigEndian ? UInt32(bigEndian: word) : UInt32(littleEndian: word))
                            if value.isFinite { mono[frame] += min(1, max(-1, value)) }
                        } else {
                            let word = raw.loadUnaligned(fromByteOffset: sample * 2, as: Int16.self)
                            mono[frame] += Float(bigEndian ? Int16(bigEndian: word) : Int16(littleEndian: word)) / 32_768
                        }
                    }
                    mono[frame] /= Float(channels)
                }
                return mono
            }
        }
    }

    private func append(_ samples: UnsafeBufferPointer<Int16>) {
        guard let base = samples.baseAddress else { return }
        let bytesPerFrame = MemoryLayout<Int16>.size
        var offset = 0
        while offset < samples.count {
            let count = min(samples.count - offset, chunkFrames - pcm.count / bytesPerFrame)
            let frames = samples[offset..<(offset + count)]
            for value in frames { squareSum += Double(value) * Double(value) }
            // The native Int16 output on iOS is little-endian, as required by PCM WAV.
            pcm.append(contentsOf: UnsafeRawBufferPointer(start: base.advanced(by: offset), count: count * bytesPerFrame))
            offset += count
            if pcm.count == chunkFrames * bytesPerFrame { emitChunk(minFrames: chunkFrames) }
        }
    }

    private func emitChunk(minFrames: Int) {
        defer {
            pcm.removeAll(keepingCapacity: true)
            squareSum = 0
        }
        let frames = pcm.count / MemoryLayout<Int16>.size
        guard frames >= minFrames, sqrt(squareSum / Double(frames)) / 32_768 >= 0.003 else { return }
        let wav = Self.wav(pcm)
        if uploading {
            queuedWAV = wav // Replace the oldest waiting segment.
        } else {
            upload(wav)
        }
    }

    private func upload(_ wav: Data) {
        guard microphoneEnabled, let request = try? config.request(forWAV: wav, microphone: microphone) else { return }
        uploading = true
        CowatchHTTP.session.dataTask(with: request) { [self] _, response, error in
            let accepted = error == nil && (response as? HTTPURLResponse).map { (200..<300).contains($0.statusCode) } == true
            queue.async { [self] in
                uploading = false
                if accepted {
                    countLock.lock()
                    acceptedChunks += 1
                    countLock.unlock()
                }
                if let next = queuedWAV {
                    queuedWAV = nil
                    upload(next)
                }
                finishIfDrained()
            }
        }.resume()
    }

    private func finishIfDrained() {
        guard !uploading, let completion = onDrained else { return }
        onDrained = nil
        completion()
    }

    private static func wav(_ pcm: Data) -> Data {
        var bytes = Data(capacity: 44 + pcm.count)
        func appendLE<T: FixedWidthInteger>(_ value: T) {
            withUnsafeBytes(of: value.littleEndian) { bytes.append(contentsOf: $0) }
        }
        bytes.append(contentsOf: "RIFF".utf8)
        appendLE(UInt32(36 + pcm.count))
        bytes.append(contentsOf: "WAVEfmt ".utf8)
        appendLE(UInt32(16))
        appendLE(UInt16(1)) // PCM
        appendLE(UInt16(1)) // mono
        appendLE(UInt32(sampleRate))
        appendLE(UInt32(sampleRate * 2))
        appendLE(UInt16(2)) // block alignment
        appendLE(UInt16(16))
        bytes.append(contentsOf: "data".utf8)
        appendLE(UInt32(pcm.count))
        bytes.append(pcm)
        return bytes
    }

    private final class Resampler {
        let inputRate: Double
        private let converter: AVAudioConverter
        private let input: AVAudioPCMBuffer
        private let output: AVAudioPCMBuffer

        init?(inputRate: Double) {
            guard let source = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: inputRate,
                                             channels: 1, interleaved: false),
                  let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Double(CowatchAudio.sampleRate),
                                             channels: 1, interleaved: false),
                  let converter = AVAudioConverter(from: source, to: target),
                  let input = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: AVAudioFrameCount(CowatchAudio.maxInputFrames)),
                  let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: 4_096) else { return nil }
            self.inputRate = inputRate
            self.converter = converter
            self.input = input
            self.output = output
        }

        func convert(_ samples: [Float], endOfStream: Bool = false, output receive: (UnsafeBufferPointer<Int16>) -> Void) {
            guard let inputData = input.floatChannelData?[0], let outputData = output.int16ChannelData?[0] else { return }
            var offset = 0
            while true {
                output.frameLength = 0
                var error: NSError?
                let status = converter.convert(to: output, error: &error) { [input] requested, state in
                    let count = min(Int(requested), samples.count - offset)
                    guard count > 0 else {
                        state.pointee = endOfStream ? .endOfStream : .noDataNow
                        return nil
                    }
                    input.frameLength = AVAudioFrameCount(count)
                    samples.withUnsafeBufferPointer { source in
                        inputData.update(from: source.baseAddress!.advanced(by: offset), count: count)
                    }
                    offset += count
                    state.pointee = .haveData
                    return input
                }
                guard status != .error, output.frameLength > 0 else { return }
                receive(UnsafeBufferPointer(start: outputData, count: Int(output.frameLength)))
                if status != .haveData { return }
            }
        }
    }
}
