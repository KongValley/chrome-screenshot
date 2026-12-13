import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Video,
  Monitor,
  AppWindow,
  Globe,
  Mic,
  Volume2,
  UserCircle2,
  Pause,
  Play,
  Square,
  Download,
  Sparkles,
  RotateCcw,
  AlertCircle,
  FlipHorizontal2,
  Loader2,
  X,
} from 'lucide-react';
import {
  PipPosition,
  PipShape,
  PipSize,
  RecorderAction,
  RecordSource,
  RuntimeMessage,
} from '../shared/types';
import { useRecordConfig } from '../shared/useRecordConfig';
import { formatDuration, formatFileName } from '../shared/imageUtils';
import { ThemeToggle } from '../shared/ThemeToggle';
import {
  AudioMixer,
  createAudioMixer,
  createPipCompositor,
  selectRecorderMime,
  VideoCompositor,
} from './compositor';
import { exportVideoBlobToGif, gifRangeError, MAX_GIF_FRAMES } from './gifExporter';

type StudioPhase = 'setup' | 'starting' | 'countdown' | 'cancelled' | 'recording' | 'review';

interface RecordedResult {
  blob: Blob;
  url: string;
  extension: 'mp4' | 'webm';
  mimeType: string;
  durationMs: number;
  width: number;
  height: number;
  fallbackNotice?: string;
}

export default function App() {
  const [phase, setPhase] = useState<StudioPhase>('setup');
  const { config, ready, updateConfig, saveError } = useRecordConfig();
  const [countdownVal, setCountdownVal] = useState<number>(3);
  const [isPaused, setIsPaused] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RecordedResult | null>(null);

  // Preview webcam in setup mode
  const [micLevel, setMicLevel] = useState(0);
  const setupCamVideoRef = useRef<HTMLVideoElement | null>(null);
  const livePreviewRef = useRef<HTMLVideoElement | null>(null);

  // Active streams & recorder refs
  const displayStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const audioMixerRef = useRef<AudioMixer | null>(null);
  const compositorRef = useRef<VideoCompositor | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const startupRef = useRef<AbortController | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const elapsedRef = useRef(0);
  const lastTickRef = useRef(0);
  const isPausedRef = useRef(false);

  // GIF export state
  const [gifStart, setGifStart] = useState(0);
  const [gifEnd, setGifEnd] = useState(10);
  const [gifFps, setGifFps] = useState(10);
  const [gifWidth, setGifWidth] = useState(640);
  const [gifProgress, setGifProgress] = useState<number | null>(null);
  const gifAbortRef = useRef<AbortController | null>(null);
  const gifDuration = Math.max(0.1, Number(((result?.durationMs ?? 0) / 1000).toFixed(1)));
  const gifError = gifRangeError(gifStart, gifEnd, gifFps, gifDuration);

  // Keep PiP compositor synced if user tweaks PiP during recording
  useEffect(() => {
    compositorRef.current?.updatePipOptions({
      position: config.pipPosition,
      shape: config.pipShape,
      size: config.pipSize,
      mirror: config.pipMirror,
    });
  }, [config.pipPosition, config.pipShape, config.pipSize, config.pipMirror]);

  // Setup mode: live webcam preview when webcamPip enabled
  useEffect(() => {
    if (!ready || phase !== 'setup' || !config.webcamPip) {
      if (setupCamVideoRef.current) setupCamVideoRef.current.srcObject = null;
      return;
    }

    let cancelled = false;
    let localStream: MediaStream | null = null;
    void navigator.mediaDevices
      .getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStream = stream;
        if (setupCamVideoRef.current) {
          setupCamVideoRef.current.srcObject = stream;
        }
      })
      .catch(() => {
        if (!cancelled) setError('无法访问摄像头，请检查浏览器权限设置');
      });

    return () => {
      cancelled = true;
      localStream?.getTracks().forEach((t) => t.stop());
    };
  }, [ready, phase, config.webcamPip]);

  // Setup mode: live microphone level meter when micAudio enabled
  useEffect(() => {
    if (!ready || phase !== 'setup' || !config.micAudio) {
      setMicLevel(0);
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let rafId = 0;

    void navigator.mediaDevices
      .getUserMedia({ audio: true, video: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        audioCtx = new AudioContext();
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        const src = audioCtx.createMediaStreamSource(s);
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        const sample = () => {
          if (cancelled) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const avg = sum / data.length;
          setMicLevel(Math.min(100, Math.round((avg / 90) * 100)));
          rafId = requestAnimationFrame(sample);
        };
        sample();
      })
      .catch(() => {
        // Ignore silently until user actually starts recording
      });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
      void audioCtx?.close().catch(() => {});
    };
  }, [ready, phase, config.micAudio]);

  const syncRecordingState = useCallback((isRecording: boolean, paused: boolean, ms: number) => {
    void chrome.runtime
      .sendMessage({
        type: 'UPDATE_RECORDING_STATE',
        state: {
          isRecording,
          isPaused: paused,
          elapsedMs: ms,
          startedAt: isRecording ? Date.now() - ms : null,
        },
      } satisfies RuntimeMessage)
      .catch(() => {});
  }, []);

  const cleanupRecordingResources = useCallback(() => {
    startupRef.current?.abort();
    startupRef.current = null;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    compositorRef.current?.cleanup();
    compositorRef.current = null;
    audioMixerRef.current?.cleanup();
    audioMixerRef.current = null;

    displayStreamRef.current?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    displayStreamRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
    camStreamRef.current = null;
    recorderRef.current = null;
    if (livePreviewRef.current) livePreviewRef.current.srcObject = null;
  }, []);

  const cancelStartup = useCallback(() => {
    if (!startupRef.current) return;
    cleanupRecordingResources();
    setPhase('cancelled');
  }, [cleanupRecordingResources]);

  useEffect(() => {
    cancelStartup();
  }, [config.micAudio, config.webcamPip, config.systemAudio, config.source, cancelStartup]);

  const updateElapsed = useCallback(() => {
    if (isPausedRef.current) return;
    const now = Date.now();
    elapsedRef.current += now - lastTickRef.current;
    lastTickRef.current = now;
    setElapsedMs(elapsedRef.current);
  }, []);

  const stopRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      updateElapsed();
      isPausedRef.current = true;
      rec.stop();
      micStreamRef.current?.getTracks().forEach((track) => track.stop());
      camStreamRef.current?.getTracks().forEach((track) => track.stop());
    }
  }, [updateElapsed]);

  const applyAction = useCallback((action: RecorderAction) => {
    const rec = recorderRef.current;
    if (!rec || rec.state === 'inactive') return false;
    if (action === 'stop') {
      stopRecording();
    } else if (action === 'pause' && rec.state === 'recording') {
      updateElapsed();
      rec.pause();
      isPausedRef.current = true;
      setIsPaused(true);
      syncRecordingState(true, true, elapsedRef.current);
    } else if (action === 'resume' && rec.state === 'paused') {
      rec.resume();
      lastTickRef.current = Date.now();
      isPausedRef.current = false;
      setIsPaused(false);
      syncRecordingState(true, false, elapsedRef.current);
    }
    return true;
  }, [stopRecording, syncRecordingState, updateElapsed]);

  // Listen for Pause/Stop commands sent from Popup via Background
  useEffect(() => {
    const listener = (message: RuntimeMessage, _sender: chrome.runtime.MessageSender, respond: (value: unknown) => void) => {
      if (message.type !== 'APPLY_RECORDER_ACTION') return;
      respond(applyAction(message.action) ? { ok: true } : { ok: false, error: '录制已结束' });
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [applyAction]);

  // Cleanup on page unload
  useEffect(() => {
    return () => {
      cleanupRecordingResources();
      gifAbortRef.current?.abort();
    };
  }, [cleanupRecordingResources]);

  const startRecording = async () => {
    if (!ready || startupRef.current || phase !== 'setup') return;
    const startup = new AbortController();
    startupRef.current = startup;
    const { signal } = startup;
    setPhase('starting');
    setError(null);
    try {
      const displaySurfaceMap: Record<RecordSource, string> = {
        tab: 'browser',
        window: 'window',
        screen: 'monitor',
      };

      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          displaySurface: displaySurfaceMap[config.source],
          frameRate: { ideal: 30, max: 60 },
        } as MediaTrackConstraints,
        audio: config.systemAudio,
      });
      if (signal.aborted) {
        displayStream.getTracks().forEach((track) => track.stop());
        return;
      }
      displayStreamRef.current = displayStream;
      const displayTrack = displayStream.getVideoTracks()[0];
      if (!displayTrack) throw new Error('没有可用的屏幕画面');
      displayTrack.onended = () => {
        if (startupRef.current === startup) cancelStartup();
        else stopRecording();
      };
      const cancelled = (pendingStream?: MediaStream | null) => {
        if (!signal.aborted && displayTrack.readyState === 'live') return false;
        pendingStream?.getTracks().forEach((track) => track.stop());
        if (startupRef.current === startup) cancelStartup();
        return true;
      };
      if (cancelled()) return;

      let micStream: MediaStream | null = null;
      if (config.micAudio) {
        try {
          micStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false,
          });
          if (cancelled(micStream)) return;
          micStreamRef.current = micStream;
        } catch {
          if (cancelled()) return;
          setError('麦克风权限获取失败，已仅录制画面/系统声音');
        }
      }

      let camStream: MediaStream | null = null;
      if (config.webcamPip) {
        try {
          camStream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 640 }, height: { ideal: 480 } },
            audio: false,
          });
          if (cancelled(camStream)) return;
          camStreamRef.current = camStream;
        } catch {
          if (cancelled()) return;
          setError('摄像头权限获取失败，已关闭画中画继续录制');
        }
      }

      // Optional 3-second countdown after user chooses the screen/tab
      if (config.countdown > 0) {
        setPhase('countdown');
        for (let c = config.countdown; c >= 1; c--) {
          setCountdownVal(c);
          await new Promise((r) => setTimeout(r, 1000));
          if (cancelled()) return;
        }
      }

      // Video track: direct screen stream OR Web Worker PiP compositor
      let videoTrack: MediaStreamTrack;
      let outWidth = displayStream.getVideoTracks()[0]?.getSettings().width || 1920;
      let outHeight = displayStream.getVideoTracks()[0]?.getSettings().height || 1080;
      let previewStream: MediaStream;

      if (camStream) {
        const comp = await createPipCompositor(displayStream, camStream, {
          position: config.pipPosition,
          shape: config.pipShape,
          size: config.pipSize,
          mirror: config.pipMirror,
        });
        if (cancelled()) {
          comp.cleanup();
          return;
        }
        compositorRef.current = comp;
        videoTrack = comp.stream.getVideoTracks()[0];
        outWidth = comp.width;
        outHeight = comp.height;
        previewStream = comp.stream;
      } else {
        videoTrack = displayStream.getVideoTracks()[0];
        previewStream = displayStream;
      }

      // Audio track: mix system + mic cleanly
      const mixer = createAudioMixer(displayStream, micStream);
      audioMixerRef.current = mixer;

      const combinedTracks: MediaStreamTrack[] = [videoTrack];
      if (mixer) {
        combinedTracks.push(...mixer.stream.getAudioTracks());
      }
      const combinedStream = new MediaStream(combinedTracks);

      const selectedMime = selectRecorderMime(config.format);
      const recorderOptions: MediaRecorderOptions = {
        videoBitsPerSecond: 5_000_000,
      };
      if (selectedMime.mimeType) {
        recorderOptions.mimeType = selectedMime.mimeType;
      }

      const recorder = new MediaRecorder(combinedStream, recorderOptions);
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        const finalDuration = elapsedRef.current;
        const mime = selectedMime.mimeType || recorder.mimeType || 'video/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        const url = URL.createObjectURL(blob);

        cleanupRecordingResources();
        syncRecordingState(false, false, 0);

        const sec = Math.max(0.1, Number((finalDuration / 1000).toFixed(1)));
        setGifStart(0);
        setGifEnd(Math.min(sec, 15));
        setResult({
          blob,
          url,
          extension: selectedMime.extension,
          mimeType: mime,
          durationMs: finalDuration,
          width: outWidth,
          height: outHeight,
          fallbackNotice: selectedMime.fallbackUsed
            ? '当前 Chrome 版本不支持原生 MP4 编码，已自动回退为高清 WebM 格式'
            : undefined,
        });
        setPhase('review');
      };

      elapsedRef.current = 0;
      lastTickRef.current = Date.now();
      isPausedRef.current = false;
      setElapsedMs(0);
      setIsPaused(false);
      setPhase('recording');

      // Attach live preview stream once recording view renders
      setTimeout(() => {
        if (livePreviewRef.current) {
          livePreviewRef.current.srcObject = previewStream;
        }
      }, 50);

      recorder.start(1000);
      startupRef.current = null;
      syncRecordingState(true, false, 0);

      timerRef.current = window.setInterval(updateElapsed, 250);
    } catch (err) {
      if (signal.aborted) return;
      cleanupRecordingResources();
      setPhase('cancelled');
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        // User cancelled Chrome picker
        return;
      }
      setError(err instanceof Error ? err.message : '启动录屏失败');
    }
  };

  const downloadVideo = () => {
    if (!result) return;
    const a = document.createElement('a');
    a.href = result.url;
    a.download = formatFileName('snapcast-recording', result.extension);
    a.click();
  };

  const handleExportGif = async () => {
    if (!result || gifError) return;
    setError(null);
    const controller = new AbortController();
    gifAbortRef.current = controller;
    setGifProgress(0.01);

    try {
      const gifBlob = await exportVideoBlobToGif(result.blob, {
        startSec: gifStart,
        endSec: gifEnd,
        fps: gifFps,
        maxWidth: gifWidth,
        signal: controller.signal,
        onProgress: (p) => setGifProgress(p),
      });
      const url = URL.createObjectURL(gifBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = formatFileName('snapcast-clip', 'gif');
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'GIF 导出失败');
      }
    } finally {
      gifAbortRef.current = null;
      setGifProgress(null);
    }
  };

  const resetToSetup = () => {
    gifAbortRef.current?.abort();
    if (result?.url) URL.revokeObjectURL(result.url);
    setResult(null);
    setError(null);
    setPhase('setup');
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const sources: Array<{ id: RecordSource; label: string; desc: string; icon: React.ReactNode }> = [
    { id: 'tab', label: '标签页', desc: '录制单个网页', icon: <Globe className="w-5 h-5" /> },
    { id: 'window', label: '应用窗口', desc: '录制指定软件', icon: <AppWindow className="w-5 h-5" /> },
    { id: 'screen', label: '整个屏幕', desc: '录制完整显示器', icon: <Monitor className="w-5 h-5" /> },
  ];

  const pipPositions: Array<{ id: PipPosition; label: string }> = [
    { id: 'top-left', label: '左上' },
    { id: 'top-right', label: '右上' },
    { id: 'bottom-left', label: '左下' },
    { id: 'bottom-right', label: '右下' },
  ];

  const isAutoStartHint = new URLSearchParams(window.location.search).get('autostart') === '1';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="h-14 px-6 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/70 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-rose-500 to-indigo-600 flex items-center justify-center shadow">
            <Video className="w-4 h-4 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-semibold">SnapCast 录屏工作室</h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">支持画中画合成 · 系统+麦克风混录 · MP4 / WebM / GIF 导出</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {phase === 'recording' && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/40 text-xs font-mono text-rose-700 dark:text-rose-200">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  isPaused ? 'bg-amber-400' : 'bg-rose-500 animate-pulse'
                }`}
              />
              <span>{isPaused ? '已暂停' : 'REC'}</span>
              <span>{formatDuration(elapsedMs)}</span>
            </div>
          )}
          <ThemeToggle showLabel />
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-6">
        {error && (
          <div className="mb-5 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-500/40 text-sm text-rose-700 dark:text-rose-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-500 dark:text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
            <button onClick={() => setError(null)} className="text-rose-500 dark:text-rose-300 hover:text-rose-700 dark:hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* PHASE 1: SETUP */}
        {saveError && <p className="mb-4 text-sm text-rose-600 dark:text-rose-300">无法保存录屏配置，请检查存储空间。</p>}
        {!ready && <p className="text-sm text-slate-500 dark:text-slate-400">正在加载录屏配置…</p>}
        {phase === 'starting' && <p className="text-sm text-slate-500 dark:text-slate-400">正在等待画面选择和设备授权…</p>}
        {phase === 'cancelled' && (
          <div className="text-center space-y-4 py-24">
            <p className="text-slate-700 dark:text-slate-200">录制未开始，已释放设备。</p>
            <button className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer" onClick={() => setPhase('setup')}>
              返回设置并恢复预览
            </button>
          </div>
        )}
        {ready && phase === 'setup' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Settings */}
            <div className="lg:col-span-7 space-y-5">
              {isAutoStartHint && (
                <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 text-xs text-indigo-700 dark:text-indigo-200">
                  已同步你的录屏配置，点击下方「选择画面并开始录制」即可弹出 Chrome 画面选择器。
                </div>
              )}

              {/* Source */}
              <section className="p-5 rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 shadow-xs dark:shadow-none space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">1. 选择录制范围</h2>
                <div className="grid grid-cols-3 gap-3">
                  {sources.map((src) => (
                    <button
                      key={src.id}
                      onClick={() => updateConfig({ source: src.id })}
                      className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                        config.source === src.id
                          ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-500 text-rose-900 dark:text-rose-100'
                          : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="mb-2 text-rose-500 dark:text-rose-400">{src.icon}</div>
                      <div className="text-sm font-medium">{src.label}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{src.desc}</div>
                    </button>
                  ))}
                </div>
              </section>

              {/* Audio & Camera */}
              <section className="p-5 rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 shadow-xs dark:shadow-none space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">2. 音频与摄像头</h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    onClick={() => updateConfig({ systemAudio: !config.systemAudio })}
                    className={`flex items-center justify-between p-3.5 rounded-xl border transition cursor-pointer ${
                      config.systemAudio
                        ? 'bg-sky-50 dark:bg-sky-500/10 border-sky-400 dark:border-sky-500/50 text-sky-900 dark:text-sky-100'
                        : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 text-sm">
                      <Volume2 className="w-4 h-4 text-sky-500 dark:text-sky-400" />
                      <span>系统/标签页声音</span>
                    </div>
                    <span className="text-xs font-medium">{config.systemAudio ? '开启' : '关闭'}</span>
                  </button>

                  <button
                    onClick={() => updateConfig({ micAudio: !config.micAudio })}
                    className={`flex items-center justify-between p-3.5 rounded-xl border transition cursor-pointer ${
                      config.micAudio
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-400 dark:border-emerald-500/50 text-emerald-900 dark:text-emerald-100'
                        : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 text-sm">
                      <Mic className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
                      <span>麦克风人声</span>
                    </div>
                    <span className="text-xs font-medium">{config.micAudio ? '开启' : '关闭'}</span>
                  </button>
                </div>

                {/* Live Mic Meter */}
                {config.micAudio && (
                  <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 flex items-center gap-3">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">麦克风音量</span>
                    <div className="flex-1 h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-lime-400 transition-all duration-75"
                        style={{ width: `${micLevel}%` }}
                      />
                    </div>
                  </div>
                )}

                <button
                  onClick={() => updateConfig({ webcamPip: !config.webcamPip })}
                  className={`w-full flex items-center justify-between p-3.5 rounded-xl border transition cursor-pointer ${
                    config.webcamPip
                      ? 'bg-violet-50 dark:bg-violet-500/15 border-violet-400 dark:border-violet-500/50 text-violet-900 dark:text-violet-100'
                      : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <div className="flex items-center gap-2.5 text-sm">
                    <UserCircle2 className="w-4 h-4 text-violet-500 dark:text-violet-400" />
                    <span>摄像头画中画（实时合成进视频画面）</span>
                  </div>
                  <span className="text-xs font-medium">{config.webcamPip ? '开启' : '关闭'}</span>
                </button>
              </section>

              {/* Format & Countdown */}
              <section className="p-5 rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 shadow-xs dark:shadow-none flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="text-xs text-slate-500 dark:text-slate-400">输出格式</span>
                  <div className="flex gap-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-lg border border-slate-200 dark:border-slate-800">
                    {(['mp4', 'webm'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        onClick={() => updateConfig({ format: fmt })}
                        className={`px-3 py-1 rounded-md text-xs font-medium uppercase cursor-pointer ${
                          config.format === fmt ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-xs text-slate-500 dark:text-slate-400">开始倒计时</span>
                  <div className="flex gap-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-lg border border-slate-200 dark:border-slate-800">
                    {([3, 0] as const).map((sec) => (
                      <button
                        key={sec}
                        onClick={() => updateConfig({ countdown: sec })}
                        className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                          config.countdown === sec ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {sec === 0 ? '无' : `${sec} 秒`}
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              <button
                onClick={() => void startRecording()}
                className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white font-semibold text-base shadow-xl shadow-rose-500/25 dark:shadow-rose-950/50 transition flex items-center justify-center gap-2.5 cursor-pointer"
              >
                <span className="w-3 h-3 rounded-full bg-white" />
                <span>选择画面并开始录制</span>
              </button>
            </div>

            {/* Right: PiP Visual Stage Preview */}
            <div className="lg:col-span-5">
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 shadow-xs dark:shadow-none space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">画中画预览</h2>
                  {config.webcamPip && (
                    <button
                      onClick={() => updateConfig({ pipMirror: !config.pipMirror })}
                      className={`text-xs flex items-center gap-1 px-2 py-1 rounded-md border cursor-pointer ${
                        config.pipMirror
                          ? 'bg-violet-50 dark:bg-violet-500/20 border-violet-300 dark:border-violet-500/50 text-violet-700 dark:text-violet-200'
                          : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <FlipHorizontal2 className="w-3.5 h-3.5" />
                      镜像
                    </button>
                  )}
                </div>

                {/* Mock Screen Stage */}
                <div className="relative aspect-video rounded-xl bg-gradient-to-br from-slate-200 via-slate-100 to-slate-200 dark:from-slate-800 dark:via-slate-900 dark:to-slate-950 border border-slate-300/80 dark:border-slate-700/80 overflow-hidden flex items-center justify-center">
                  <div className="text-center text-xs text-slate-500 pointer-events-none">
                    <Monitor className="w-8 h-8 mx-auto mb-1.5 opacity-50 dark:opacity-40" />
                    <span>屏幕画面区域</span>
                  </div>

                  {config.webcamPip && (
                    <div
                      className={`absolute overflow-hidden border-2 border-white/90 shadow-2xl bg-slate-950 transition-all ${
                        config.pipShape === 'circle' ? 'rounded-full' : 'rounded-xl'
                      } ${
                        config.pipPosition === 'bottom-right'
                          ? 'bottom-3 right-3'
                          : config.pipPosition === 'bottom-left'
                            ? 'bottom-3 left-3'
                            : config.pipPosition === 'top-right'
                              ? 'top-3 right-3'
                              : 'top-3 left-3'
                      }`}
                      style={{
                        width:
                          config.pipShape === 'circle'
                            ? config.pipSize === 'sm'
                              ? 56
                              : config.pipSize === 'lg'
                                ? 92
                                : 72
                            : config.pipSize === 'sm'
                              ? 74
                              : config.pipSize === 'lg'
                                ? 120
                                : 96,
                        height:
                          config.pipSize === 'sm' ? 56 : config.pipSize === 'lg' ? 92 : 72,
                      }}
                    >
                      <video
                        ref={setupCamVideoRef}
                        autoPlay
                        muted
                        playsInline
                        className="w-full h-full object-cover"
                        style={{ transform: config.pipMirror ? 'scaleX(-1)' : undefined }}
                      />
                    </div>
                  )}
                </div>

                {config.webcamPip ? (
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">位置</span>
                      <div className="flex gap-1">
                        {pipPositions.map((p) => (
                          <button
                            key={p.id}
                            onClick={() => updateConfig({ pipPosition: p.id })}
                            className={`px-2 py-1 rounded-md cursor-pointer ${
                              config.pipPosition === p.id
                                ? 'bg-violet-600 text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">形状</span>
                      <div className="flex gap-1">
                        {(
                          [
                            ['circle', '圆形'],
                            ['rounded', '圆角矩形'],
                          ] as Array<[PipShape, string]>
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            onClick={() => updateConfig({ pipShape: id })}
                            className={`px-2.5 py-1 rounded-md cursor-pointer ${
                              config.pipShape === id
                                ? 'bg-violet-600 text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">尺寸</span>
                      <div className="flex gap-1">
                        {(
                          [
                            ['sm', '小'],
                            ['md', '中'],
                            ['lg', '大'],
                          ] as Array<[PipSize, string]>
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            onClick={() => updateConfig({ pipSize: id })}
                            className={`px-2.5 py-1 rounded-md cursor-pointer ${
                              config.pipSize === id
                                ? 'bg-violet-600 text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 leading-relaxed">
                    开启「摄像头画中画」后，可在此实时预览人像浮窗并调整位置、形状和大小。录制期间切到其他标签页也会保持 30fps 流畅合成。
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* PHASE 2: COUNTDOWN */}
        {phase === 'countdown' && (
          <div className="flex flex-col items-center justify-center py-24 space-y-4">
            <div className="w-32 h-32 rounded-full bg-rose-50 dark:bg-rose-500/15 border-4 border-rose-500 flex items-center justify-center text-6xl font-bold text-rose-500 dark:text-rose-400 animate-pulse">
              {countdownVal}
            </div>
            <p className="text-slate-500 dark:text-slate-400 text-sm">即将开始录制，请切换到目标画面...</p>
            <button className="px-4 py-2 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 cursor-pointer" onClick={cancelStartup}>取消录制</button>
          </div>
        )}

        {/* PHASE 3: ACTIVE RECORDING */}
        {phase === 'recording' && (
          <div className="space-y-5 max-w-3xl mx-auto">
            <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-black aspect-video shadow-2xl">
              <video ref={livePreviewRef} autoPlay muted playsInline className="w-full h-full object-contain" />
            </div>

            <div className="flex items-center justify-between p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs dark:shadow-none">
              <div className="flex items-center gap-3">
                <span
                  className={`w-3 h-3 rounded-full ${
                    isPaused ? 'bg-amber-400' : 'bg-rose-500 animate-pulse'
                  }`}
                />
                <div>
                  <div className="text-sm font-semibold">
                    {isPaused ? '录制已暂停' : '正在高清录制中'}
                  </div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{formatDuration(elapsedMs)}</div>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  onClick={() => applyAction(isPaused ? 'resume' : 'pause')}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-sm font-medium cursor-pointer"
                >
                  {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                  <span>{isPaused ? '继续录制' : '暂停'}</span>
                </button>
                <button
                  onClick={stopRecording}
                  className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold cursor-pointer"
                >
                  <Square className="w-4 h-4" />
                  <span>停止并导出</span>
                </button>
              </div>
            </div>

            <p className="text-center text-xs text-slate-500">
              提示：现在可以放心切换到其他网页或软件进行操作，随时点击浏览器右上角插件图标也能暂停或停止录制。
            </p>
          </div>
        )}

        {/* PHASE 4: REVIEW & EXPORT */}
        {phase === 'review' && result && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 space-y-4">
              {result.fallbackNotice && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-800 dark:text-amber-200">
                  {result.fallbackNotice}
                </div>
              )}

              <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-black shadow-2xl">
                <video src={result.url} controls className="w-full max-h-[62vh] object-contain" />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs dark:shadow-none">
                <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                  <span>时长：{formatDuration(result.durationMs)}</span>
                  <span>
                    分辨率：{result.width}×{result.height}
                  </span>
                  <span>大小：{formatBytes(result.blob.size)}</span>
                  <span className="uppercase px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium">
                    {result.extension}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={resetToSetup}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>重新录制</span>
                  </button>
                  <button
                    onClick={downloadVideo}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>下载 {result.extension.toUpperCase()}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Right: GIF Exporter */}
            <div className="lg:col-span-4">
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 shadow-xs dark:shadow-none space-y-4">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-500 dark:text-amber-400" />
                  <h2 className="text-sm font-semibold">导出动态 GIF</h2>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  本地转码，每次最多 {MAX_GIF_FRAMES} 帧。当前帧率可导出 {MAX_GIF_FRAMES / gifFps} 秒。
                </p>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <label className="space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 block">起始秒数</span>
                    <input
                      type="number"
                      min={0}
                      max={gifDuration}
                      step={0.01}
                      value={gifStart}
                      onChange={(e) => setGifStart(Math.max(0, Number(e.target.value)))}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 block">结束秒数</span>
                    <input
                      type="number"
                      min={0.1}
                      max={gifDuration}
                      step={0.01}
                      value={gifEnd}
                      onChange={(e) => setGifEnd(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500"
                    />
                  </label>
                </div>

                <div className="space-y-1.5 text-xs">
                  <span className="text-slate-500 dark:text-slate-400 block">帧率 (FPS)</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[8, 10, 15].map((fps) => (
                      <button
                        key={fps}
                        onClick={() => setGifFps(fps)}
                        className={`py-1.5 rounded-lg cursor-pointer ${
                          gifFps === fps
                            ? 'bg-indigo-600 text-white font-medium'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {fps} FPS
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 text-xs">
                  <span className="text-slate-500 dark:text-slate-400 block">最大宽度</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[480, 640, 800].map((w) => (
                      <button
                        key={w}
                        onClick={() => setGifWidth(w)}
                        className={`py-1.5 rounded-lg cursor-pointer ${
                          gifWidth === w
                            ? 'bg-indigo-600 text-white font-medium'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {w}px
                      </button>
                    ))}
                  </div>
                </div>

                {gifError && <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">{gifError}</p>}
                {gifProgress !== null ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                      <span className="flex items-center gap-1.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500 dark:text-indigo-400" />
                        正在编码 GIF...
                      </span>
                      <span className="font-mono">{Math.round(gifProgress * 100)}%</span>
                    </div>
                    <div className="h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-indigo-500 transition-all duration-100"
                        style={{ width: `${Math.round(gifProgress * 100)}%` }}
                      />
                    </div>
                    <button
                      onClick={() => gifAbortRef.current?.abort()}
                      className="w-full py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      取消转换
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => void handleExportGif()}
                    disabled={!!gifError}
                    className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    生成并下载 GIF
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
