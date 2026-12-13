import { PipPosition, PipShape, PipSize, RecordFormat } from '../shared/types';

export interface SelectedMime {
  mimeType: string;
  extension: 'mp4' | 'webm';
  fallbackUsed: boolean;
}

export function selectRecorderMime(preferred: RecordFormat): SelectedMime {
  const mp4Candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4;codecs=h264,aac',
    'video/mp4',
  ];
  const webmCandidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm',
  ];

  if (preferred === 'mp4') {
    for (const mime of mp4Candidates) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return { mimeType: mime, extension: 'mp4', fallbackUsed: false };
      }
    }
    for (const mime of webmCandidates) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return { mimeType: mime, extension: 'webm', fallbackUsed: true };
      }
    }
  } else {
    for (const mime of webmCandidates) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return { mimeType: mime, extension: 'webm', fallbackUsed: false };
      }
    }
  }

  return { mimeType: '', extension: 'webm', fallbackUsed: preferred === 'mp4' };
}

export interface AudioMixer {
  stream: MediaStream;
  cleanup: () => void;
}

export function createAudioMixer(
  displayStream: MediaStream,
  micStream: MediaStream | null
): AudioMixer | null {
  const displayAudioTracks = displayStream.getAudioTracks();
  const micAudioTracks = micStream?.getAudioTracks() ?? [];

  if (displayAudioTracks.length === 0 && micAudioTracks.length === 0) {
    return null;
  }

  // If only one source exists, pass it through directly with zero processing overhead
  if (displayAudioTracks.length > 0 && micAudioTracks.length === 0) {
    return {
      stream: new MediaStream(displayAudioTracks),
      cleanup: () => {},
    };
  }
  if (displayAudioTracks.length === 0 && micAudioTracks.length > 0) {
    return {
      stream: new MediaStream(micAudioTracks),
      cleanup: () => {},
    };
  }

  const audioCtx = new AudioContext();
  const dest = audioCtx.createMediaStreamDestination();

  const sysSource = audioCtx.createMediaStreamSource(new MediaStream(displayAudioTracks));
  const sysGain = audioCtx.createGain();
  sysGain.gain.value = 0.9;
  sysSource.connect(sysGain).connect(dest);

  const micSource = audioCtx.createMediaStreamSource(new MediaStream(micAudioTracks));
  const micGain = audioCtx.createGain();
  micGain.gain.value = 1.0;
  micSource.connect(micGain).connect(dest);

  return {
    stream: dest.stream,
    cleanup: () => {
      dest.stream.getTracks().forEach((track) => track.stop());
      void audioCtx.close().catch(() => {});
    },
  };
}

export interface PipOptions {
  position: PipPosition;
  shape: PipShape;
  size: PipSize;
  mirror: boolean;
}

export interface VideoCompositor {
  stream: MediaStream;
  width: number;
  height: number;
  updatePipOptions: (next: PipOptions) => void;
  cleanup: () => void;
}

/**
 * Composites screen video + Webcam PiP onto a Canvas driven by a Web Worker timer,
 * so frame rendering keeps running smoothly at 30fps even when this tab is in the background.
 */
export async function createPipCompositor(
  displayStream: MediaStream,
  webcamStream: MediaStream,
  initialPip: PipOptions
): Promise<VideoCompositor> {
  const screenVideo = document.createElement('video');
  screenVideo.srcObject = displayStream;
  screenVideo.muted = true;
  screenVideo.playsInline = true;
  await screenVideo.play();

  const camVideo = document.createElement('video');
  camVideo.srcObject = webcamStream;
  camVideo.muted = true;
  camVideo.playsInline = true;
  await camVideo.play();

  const settings = displayStream.getVideoTracks()[0]?.getSettings();
  let width = screenVideo.videoWidth || settings?.width || 1920;
  let height = screenVideo.videoHeight || settings?.height || 1080;

  // Keep real-time canvas compositing crisp & responsive (cap at 1080p)
  const MAX_W = 1920;
  const MAX_H = 1080;
  const scale = Math.min(1, MAX_W / width, MAX_H / height);
  width = Math.max(2, Math.round((width * scale) / 2) * 2);
  height = Math.max(2, Math.round((height * scale) / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  let pip = { ...initialPip };

  const drawFrame = () => {
    if (screenVideo.readyState >= 2) {
      ctx.drawImage(screenVideo, 0, 0, width, height);
    }

    if (camVideo.readyState >= 2 && camVideo.videoWidth > 0) {
      const sizeRatio = pip.size === 'sm' ? 0.14 : pip.size === 'lg' ? 0.24 : 0.18;
      const baseDim = Math.round(Math.min(width, height) * sizeRatio);
      const pipW = pip.shape === 'circle' ? baseDim : Math.round(baseDim * 1.33);
      const pipH = baseDim;
      const margin = Math.round(Math.min(width, height) * 0.032);

      const x = pip.position.includes('right') ? width - pipW - margin : margin;
      const y = pip.position.includes('bottom') ? height - pipH - margin : margin;

      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;

      // Clip path
      ctx.beginPath();
      if (pip.shape === 'circle') {
        ctx.arc(x + pipW / 2, y + pipH / 2, pipH / 2, 0, Math.PI * 2);
      } else {
        const r = Math.round(pipH * 0.14);
        ctx.roundRect(x, y, pipW, pipH, r);
      }
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.clip();

      // Center-crop webcam aspect ratio to fill PiP cleanly
      const camAspect = camVideo.videoWidth / camVideo.videoHeight;
      const boxAspect = pipW / pipH;
      let sx = 0;
      let sy = 0;
      let sw = camVideo.videoWidth;
      let sh = camVideo.videoHeight;
      if (camAspect > boxAspect) {
        sw = camVideo.videoHeight * boxAspect;
        sx = (camVideo.videoWidth - sw) / 2;
      } else {
        sh = camVideo.videoWidth / boxAspect;
        sy = (camVideo.videoHeight - sh) / 2;
      }

      if (pip.mirror) {
        ctx.translate(x + pipW, y);
        ctx.scale(-1, 1);
        ctx.drawImage(camVideo, sx, sy, sw, sh, 0, 0, pipW, pipH);
      } else {
        ctx.drawImage(camVideo, sx, sy, sw, sh, x, y, pipW, pipH);
      }
      ctx.restore();

      // Crisp ring border
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = Math.max(2, Math.round(width * 0.0022));
      ctx.beginPath();
      if (pip.shape === 'circle') {
        ctx.arc(x + pipW / 2, y + pipH / 2, pipH / 2, 0, Math.PI * 2);
      } else {
        const r = Math.round(pipH * 0.14);
        ctx.roundRect(x, y, pipW, pipH, r);
      }
      ctx.stroke();
      ctx.restore();
    }
  };

  // Draw immediately so first frame is never black
  drawFrame();

  // Same-origin Web Worker timer (MV3 CSP compliant) prevents background-tab rAF throttling
  const workerUrl =
    typeof chrome !== 'undefined' && chrome.runtime?.getURL
      ? chrome.runtime.getURL('timer-worker.js')
      : './timer-worker.js';
  const worker = new Worker(workerUrl);
  worker.onmessage = drawFrame;
  worker.postMessage({ cmd: 'start', intervalMs: Math.round(1000 / 30) });

  const stream = canvas.captureStream(30);

  return {
    stream,
    width,
    height,
    updatePipOptions: (next) => {
      pip = { ...next };
    },
    cleanup: () => {
      worker.postMessage({ cmd: 'stop' });
      worker.terminate();
      stream.getTracks().forEach((track) => track.stop());
      screenVideo.srcObject = null;
      camVideo.srcObject = null;
    },
  };
}
