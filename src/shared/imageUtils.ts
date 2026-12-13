import { Rect } from './types';

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  const base64 = btoa(binary);
  return `data:${blob.type || 'image/png'};base64,${base64}`;
}

async function decodeBitmap(dataUrl: string): Promise<ImageBitmap> {
  const blob = await dataUrlToBlob(dataUrl);
  return createImageBitmap(blob);
}

export async function makeThumbnail(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 440 / bitmap.width);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.min(248, Math.round(bitmap.height * scale)));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法生成缩略图');
    ctx.drawImage(bitmap, 0, 0, bitmap.width, Math.min(bitmap.height, height / scale), 0, 0, width, height);
    return blobToDataUrl(await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 }));
  } finally {
    bitmap.close();
  }
}

export async function cropDataUrl(
  dataUrl: string,
  rect: Rect,
  dpr: number
): Promise<{ blob: Blob; width: number; height: number }> {
  const bmp = await decodeBitmap(dataUrl);
  const sx = Math.max(0, Math.round(rect.x * dpr));
  const sy = Math.max(0, Math.round(rect.y * dpr));
  const sw = Math.max(1, Math.min(bmp.width - sx, Math.round(rect.width * dpr)));
  const sh = Math.max(1, Math.min(bmp.height - sy, Math.round(rect.height * dpr)));

  const canvas = new OffscreenCanvas(sw, sh);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bmp.close();
    throw new Error('Failed to create OffscreenCanvas 2d context');
  }
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  bmp.close();

  const outBlob = await canvas.convertToBlob({ type: 'image/png' });
  return { blob: outBlob, width: sw, height: sh };
}

export function createFullPageCanvas(width: number, height: number, dpr: number) {
  const scale = Math.min(dpr, 24000 / height, 24000 / width, Math.sqrt(64_000_000 / (width * height)));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建长图画布');
  let covered = 0;
  const dispose = () => {
    canvas.width = 0;
    canvas.height = 0;
  };
  return {
    async append(dataUrl: string, scrollY: number, viewportHeight: number) {
      const bottom = Math.min(height, scrollY + viewportHeight);
      if (scrollY > covered + 1 || bottom <= covered) throw new Error('页面滚动位置异常，请重试');
      const bitmap = await decodeBitmap(dataUrl);
      try {
        const sourceScale = bitmap.height / viewportHeight;
        const topPixel = Math.round(covered * scale);
        const bottomPixel = Math.round(bottom * scale);
        ctx.drawImage(bitmap, 0, Math.max(0, covered - scrollY) * sourceScale,
          bitmap.width, (bottom - covered) * sourceScale,
          0, topPixel, canvas.width, bottomPixel - topPixel);
        covered = bottom;
      } finally {
        bitmap.close();
      }
    },
    async finish() {
      if (covered !== height) throw new Error('页面未截取完整，请重试');
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const result = { blob, width: canvas.width, height: canvas.height };
      dispose();
      return result;
    },
    dispose,
  };
}

export function formatFileName(prefix: string, ext: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${prefix}-${stamp}.${ext}`;
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}
