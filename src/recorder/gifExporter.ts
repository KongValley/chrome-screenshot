import { GIFEncoder, applyPalette, quantize } from 'gifenc';

export const MAX_GIF_FRAMES = 450;

export function gifRangeError(start: number, end: number, fps: number, duration: number): string | null {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    return '结束时间必须大于起始时间';
  }
  if (end > duration) return '所选时间超出录制时长';
  if ((end - start) * fps > MAX_GIF_FRAMES + 1e-8) {
    return `当前帧率最多导出 ${MAX_GIF_FRAMES / fps} 秒，请缩短片段或降低帧率`;
  }
  return null;
}

export interface GifExportOptions {
  startSec: number;
  endSec: number;
  fps: number;
  maxWidth: number;
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('视频定位帧失败'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = timeSec;
  });
}

export async function exportVideoBlobToGif(
  videoBlob: Blob,
  options: GifExportOptions
): Promise<Blob> {
  const url = URL.createObjectURL(videoBlob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('无法加载视频用于 GIF 转换'));
    });

    // Some WebM recordings report Infinity duration until seeked once
    let totalDuration = video.duration;
    if (!Number.isFinite(totalDuration) || totalDuration <= 0) {
      await seekVideo(video, 1e6);
      totalDuration = video.duration;
      await seekVideo(video, 0);
    }

    const fps = Math.max(2, Math.min(20, options.fps));
    const start = options.startSec;
    const end = Math.min(options.endSec, totalDuration);
    const rangeError = gifRangeError(start, end, fps, totalDuration);
    if (rangeError) throw new Error(rangeError);
    const clipDuration = end - start;

    const srcW = video.videoWidth || 640;
    const srcH = video.videoHeight || 360;
    const scale = Math.min(1, options.maxWidth / srcW);
    const outW = Math.max(2, Math.round((srcW * scale) / 2) * 2);
    const outH = Math.max(2, Math.round((srcH * scale) / 2) * 2);

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('无法创建 Canvas 上下文');

    const frameInterval = 1 / fps;
    const delayMs = Math.round(1000 / fps);
    const totalFrames = Math.max(1, Math.ceil(clipDuration * fps - 1e-8));

    const gif = GIFEncoder();

    for (let i = 0; i < totalFrames; i++) {
      if (options.signal?.aborted) {
        throw new DOMException('已取消 GIF 导出', 'AbortError');
      }

      const t = Math.min(end, start + i * frameInterval);
      await seekVideo(video, t);
      ctx.drawImage(video, 0, 0, outW, outH);

      const { data } = ctx.getImageData(0, 0, outW, outH);
      const palette = quantize(data, 256);
      const index = applyPalette(data, palette);
      gif.writeFrame(index, outW, outH, { palette, delay: delayMs });

      options.onProgress?.((i + 1) / totalFrames);
      // Yield briefly to keep UI responsive
      await new Promise((r) => setTimeout(r, 0));
    }

    gif.finish();
    const bytes = gif.bytes();
    return new Blob([new Uint8Array(bytes)], { type: 'image/gif' });
  } finally {
    video.src = '';
    URL.revokeObjectURL(url);
  }
}
