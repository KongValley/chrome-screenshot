import { Annotation, Point } from './types';

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  strokeWidth: number
): void {
  const headLen = Math.max(14, strokeWidth * 3.8);
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const shaftEndX = x2 - Math.cos(angle) * (headLen * 0.65);
  const shaftEndY = y2 - Math.sin(angle) * (headLen * 0.65);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(shaftEndX, shaftEndY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(
    x2 - headLen * Math.cos(angle - Math.PI / 6),
    y2 - headLen * Math.sin(angle - Math.PI / 6)
  );
  ctx.lineTo(
    x2 - headLen * Math.cos(angle + Math.PI / 6),
    y2 - headLen * Math.sin(angle + Math.PI / 6)
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawMosaic(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  blockSize: number
): void {
  const rx = Math.max(0, Math.floor(Math.min(x, x + width)));
  const ry = Math.max(0, Math.floor(Math.min(y, y + height)));
  const rw = Math.min(ctx.canvas.width - rx, Math.ceil(Math.abs(width)));
  const rh = Math.min(ctx.canvas.height - ry, Math.ceil(Math.abs(height)));
  if (rw < 2 || rh < 2) return;

  const size = Math.max(4, blockSize);
  const sampleW = Math.max(1, Math.ceil(rw / size));
  const sampleH = Math.max(1, Math.ceil(rh / size));

  const temp = document.createElement('canvas');
  temp.width = sampleW;
  temp.height = sampleH;
  const tctx = temp.getContext('2d');
  if (!tctx) return;

  tctx.imageSmoothingEnabled = true;
  tctx.drawImage(ctx.canvas, rx, ry, rw, rh, 0, 0, sampleW, sampleH);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(temp, 0, 0, sampleW, sampleH, rx, ry, rw, rh);
  ctx.restore();
}

export function getAnnotationBounds(
  ann: Annotation,
  ctx?: CanvasRenderingContext2D | null
): { x: number; y: number; width: number; height: number } {
  switch (ann.type) {
    case 'pen': {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of ann.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      const pad = ann.strokeWidth;
      return { x: minX - pad, y: minY - pad, width: maxX - minX + pad * 2, height: maxY - minY + pad * 2 };
    }
    case 'arrow': {
      const minX = Math.min(ann.x1, ann.x2);
      const minY = Math.min(ann.y1, ann.y2);
      const pad = Math.max(10, ann.strokeWidth * 2);
      return {
        x: minX - pad,
        y: minY - pad,
        width: Math.abs(ann.x2 - ann.x1) + pad * 2,
        height: Math.abs(ann.y2 - ann.y1) + pad * 2,
      };
    }
    case 'rect':
    case 'ellipse':
    case 'mosaic': {
      const x = Math.min(ann.x, ann.x + ann.width);
      const y = Math.min(ann.y, ann.y + ann.height);
      return { x, y, width: Math.abs(ann.width), height: Math.abs(ann.height) };
    }
    case 'text': {
      const lines = ann.text.split('\n');
      let maxW = ann.fontSize * 2;
      if (ctx) {
        ctx.save();
        ctx.font = `600 ${ann.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif`;
        for (const line of lines) {
          maxW = Math.max(maxW, ctx.measureText(line).width);
        }
        ctx.restore();
      }
      const lineH = ann.fontSize * 1.25;
      return { x: ann.x, y: ann.y, width: maxW + 8, height: lines.length * lineH + 4 };
    }
  }
}

export function renderComposition(
  ctx: CanvasRenderingContext2D,
  baseImg: HTMLImageElement,
  annotations: Annotation[],
  selectedId: string | null = null,
  draft: Annotation | null = null
): void {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.drawImage(baseImg, 0, 0, ctx.canvas.width, ctx.canvas.height);

  const list = draft ? [...annotations, draft] : annotations;

  // Render mosaics first so strokes/text on top of redacted areas remain crisp
  for (const ann of list) {
    if (ann.type === 'mosaic') {
      drawMosaic(ctx, ann.x, ann.y, ann.width, ann.height, ann.blockSize);
    }
  }

  for (const ann of list) {
    if (ann.type === 'mosaic') continue;
    ctx.save();
    switch (ann.type) {
      case 'pen': {
        if (ann.points.length < 2) break;
        ctx.strokeStyle = ann.color;
        ctx.lineWidth = ann.strokeWidth;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(ann.points[0].x, ann.points[0].y);
        for (let i = 1; i < ann.points.length - 1; i++) {
          const midX = (ann.points[i].x + ann.points[i + 1].x) / 2;
          const midY = (ann.points[i].y + ann.points[i + 1].y) / 2;
          ctx.quadraticCurveTo(ann.points[i].x, ann.points[i].y, midX, midY);
        }
        const last = ann.points[ann.points.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
        break;
      }
      case 'arrow': {
        drawArrow(ctx, ann.x1, ann.y1, ann.x2, ann.y2, ann.color, ann.strokeWidth);
        break;
      }
      case 'rect': {
        ctx.strokeStyle = ann.color;
        ctx.lineWidth = ann.strokeWidth;
        ctx.lineJoin = 'round';
        ctx.strokeRect(ann.x, ann.y, ann.width, ann.height);
        break;
      }
      case 'ellipse': {
        ctx.strokeStyle = ann.color;
        ctx.lineWidth = ann.strokeWidth;
        const cx = ann.x + ann.width / 2;
        const cy = ann.y + ann.height / 2;
        const rx = Math.abs(ann.width / 2);
        const ry = Math.abs(ann.height / 2);
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 'text': {
        ctx.font = `600 ${ann.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif`;
        ctx.textBaseline = 'top';
        ctx.fillStyle = ann.color;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
        ctx.shadowBlur = 4;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 1;
        const lines = ann.text.split('\n');
        const lineH = ann.fontSize * 1.25;
        lines.forEach((line, idx) => {
          ctx.fillText(line, ann.x, ann.y + idx * lineH);
        });
        break;
      }
    }
    ctx.restore();
  }

  if (selectedId) {
    const target = annotations.find((a) => a.id === selectedId);
    if (target) {
      const b = getAnnotationBounds(target, ctx);
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(b.x - 4, b.y - 4, b.width + 8, b.height + 8);
      ctx.restore();
    }
  }
}

export function hitTestAnnotation(
  pt: Point,
  annotations: Annotation[],
  ctx: CanvasRenderingContext2D | null
): Annotation | null {
  for (let i = annotations.length - 1; i >= 0; i--) {
    const ann = annotations[i];
    const b = getAnnotationBounds(ann, ctx);
    const pad = 8;
    if (
      pt.x >= b.x - pad &&
      pt.x <= b.x + b.width + pad &&
      pt.y >= b.y - pad &&
      pt.y <= b.y + b.height + pad
    ) {
      return ann;
    }
  }
  return null;
}

export function translateAnnotation(ann: Annotation, dx: number, dy: number): Annotation {
  switch (ann.type) {
    case 'pen':
      return { ...ann, points: ann.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
    case 'arrow':
      return { ...ann, x1: ann.x1 + dx, y1: ann.y1 + dy, x2: ann.x2 + dx, y2: ann.y2 + dy };
    case 'rect':
    case 'ellipse':
    case 'mosaic':
    case 'text':
      return { ...ann, x: ann.x + dx, y: ann.y + dy };
  }
}
