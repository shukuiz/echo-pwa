import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { lehuiApi, type WorldDraft, type WorldSong } from "@/lib/lehui";
import { useMusic } from "@/components/music/MusicProvider";
import { releaseCloudAudio } from "@/lib/cloud-player";

type MusicStatus = "idle" | "loading" | "song" | "ambience" | "paused";
type Channels = {
  context: AudioContext; music: GainNode; voice: GainNode;
  musicNode?: AudioBufferSourceNode; voiceNode?: AudioBufferSourceNode;
  ambience?: Promise<AudioBuffer>; current?: AudioBuffer; position: number; started: number;
};

function stopSource(node?: AudioBufferSourceNode) {
  if (!node) return;
  node.stop();
  node.disconnect();
}

async function makeAmbience(context: AudioContext) {
  const rate = 16000, duration = 24;
  const buffer = context.createBuffer(2, rate * duration, rate);
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  const chords = [[130.81, 164.81, 196, 246.94], [110, 130.81, 164.81, 196], [87.31, 130.81, 164.81, 220], [98, 146.83, 196, 246.94]];
  const tau = Math.PI * 2;
  for (let i = 0; i < left.length; i++) {
    const time = i / rate, chord = Math.floor(time / 6), local = time % 6;
    const blend = .5 - .5 * Math.cos(Math.PI * Math.max(0, (local - 4.6) / 1.4));
    let pad = 0, shimmer = 0;
    for (let note = 0; note < 4; note++) {
      const f = Math.round(chords[chord][note] * duration) / duration;
      const next = Math.round(chords[(chord + 1) % 4][note] * duration) / duration;
      const drift = .26 * Math.sin(tau * time / 12 + note);
      pad += ((1 - blend) * Math.sin(tau * f * time + drift) + blend * Math.sin(tau * next * time + drift)) * (note === 0 ? .069 : .039);
      shimmer += ((1 - blend) * Math.sin(tau * f * 2 * time) + blend * Math.sin(tau * next * 2 * time)) * .007;
    }
    left[i] = pad + shimmer * .8;
    right[i] = pad - shimmer * .55;
    if (i % 12000 === 11999) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return buffer;
}

export function useDateAudio() {
  const localMusic = useMusic();
  const [musicVolume, setMusicVolume] = useState(35);
  const [voiceVolume, setVoiceVolume] = useState(75);
  const [status, setStatus] = useState<MusicStatus>("idle");
  const [fallback, setFallback] = useState(false);
  const [song, setSong] = useState<WorldSong | null>(null);
  const [voiceReady, setVoiceReady] = useState(false);
  const channels = useRef<Channels>();
  const musicRequest = useRef<AbortController>();
  const speechRequest = useRef<AbortController>();
  const currentMode = useRef<"song" | "ambience">("ambience");

  const stopVoice = useCallback(() => {
    speechRequest.current?.abort();
    const graph = channels.current;
    if (!graph) return;
    stopSource(graph.voiceNode);
    graph.voiceNode = undefined;
  }, []);

  const stop = useCallback(() => {
    musicRequest.current?.abort();
    stopVoice();
    const graph = channels.current;
    if (graph) {
      stopSource(graph.musicNode);
      graph.musicNode = undefined;
      graph.current = undefined;
      graph.position = 0;
    }
    setStatus("idle");
  }, [stopVoice]);

  useEffect(() => {
    let live = true;
    api.getVoice().then(voice => { if (live) setVoiceReady(!!(voice.enabled && voice.hasKey)); }).catch(() => {});
    return () => {
      live = false;
      musicRequest.current?.abort();
      speechRequest.current?.abort();
      const graph = channels.current;
      channels.current = undefined;
      if (graph) void graph.context.close().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (channels.current) channels.current.music.gain.value = musicVolume / 100;
  }, [musicVolume]);

  useEffect(() => {
    if (channels.current) channels.current.voice.gain.value = voiceVolume / 100;
  }, [voiceVolume]);

  function unlock() {
    if (!channels.current) {
      if (!window.AudioContext) return;
      const context = new AudioContext();
      const music = context.createGain(), voice = context.createGain();
      music.gain.value = musicVolume / 100;
      voice.gain.value = voiceVolume / 100;
      music.connect(context.destination);
      voice.connect(context.destination);
      channels.current = { context, music, voice, position: 0, started: 0 };
    }
    const graph = channels.current;
    if (graph.context.state !== "running") void graph.context.resume().catch(() => {});
    return graph;
  }

  function play(graph: Channels, buffer: AudioBuffer) {
    const node = graph.context.createBufferSource();
    node.buffer = buffer;
    node.loop = true;
    node.connect(graph.music);
    node.start(0, graph.position % buffer.duration);
    graph.musicNode = node;
    graph.started = graph.context.currentTime;
    graph.current = buffer;
    setStatus(currentMode.current);
  }

  async function start(world: WorldDraft, train: boolean) {
    stop();
    releaseCloudAudio();
    if (localMusic.position.playing) localMusic.toggle();
    setSong(world.song);
    setFallback(false);
    const graph = unlock();
    if (!graph) return;
    const request = new AbortController();
    musicRequest.current = request;
    setStatus("loading");
    let track = world.song;
    try {
      if (!track && train) track = await lehuiApi.trainSong(request.signal);
      if (request.signal.aborted) return;
      setSong(track);
      if (track) {
        const blob = await lehuiApi.track(track.id, request.signal);
        const buffer = await graph.context.decodeAudioData(await blob.arrayBuffer());
        if (request.signal.aborted) return;
        currentMode.current = "song";
        play(graph, buffer);
        return;
      }
    } catch {
      if (request.signal.aborted) return;
    }
    setFallback(!!track || train);
    currentMode.current = "ambience";
    try {
      graph.ambience ||= makeAmbience(graph.context);
      const buffer = await graph.ambience;
      if (!request.signal.aborted) play(graph, buffer);
    } catch {
      if (!request.signal.aborted) setStatus("paused");
    }
  }

  function toggle(world: WorldDraft, train: boolean) {
    const graph = unlock();
    if (!graph) return;
    if (graph.musicNode) {
      graph.position += graph.context.currentTime - graph.started;
      stopSource(graph.musicNode);
      graph.musicNode = undefined;
      setStatus("paused");
    } else if (status === "loading") {
      musicRequest.current?.abort();
      setStatus("paused");
    } else if (graph.current) {
      play(graph, graph.current);
    } else {
      void start(world, train);
    }
  }

  async function say(text: string) {
    const graph = channels.current;
    if (!graph || !voiceReady || !text.trim()) return;
    stopVoice();
    const request = new AbortController();
    speechRequest.current = request;
    try {
      const blob = await api.speak(text, request.signal);
      const buffer = await graph.context.decodeAudioData(await blob.arrayBuffer());
      if (request.signal.aborted) return;
      const node = graph.context.createBufferSource();
      node.buffer = buffer;
      node.connect(graph.voice);
      node.onended = () => {
        node.disconnect();
        if (graph.voiceNode === node) graph.voiceNode = undefined;
      };
      graph.voiceNode = node;
      node.start();
    } catch {}
  }

  return { musicVolume, setMusicVolume, voiceVolume, setVoiceVolume, voiceReady,
    status, fallback, song, start, stop, stopVoice, toggle, unlock, say };
}

export type DateAudio = ReturnType<typeof useDateAudio>;
