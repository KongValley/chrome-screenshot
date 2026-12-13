export type ToolType =
  | 'select'
  | 'pen'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'mosaic'
  | 'crop';

export interface Point {
  x: number;
  y: number;
}

export type Annotation =
  | {
      id: string;
      type: 'pen';
      points: Point[];
      color: string;
      strokeWidth: number;
    }
  | {
      id: string;
      type: 'arrow';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      strokeWidth: number;
    }
  | {
      id: string;
      type: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
      color: string;
      strokeWidth: number;
    }
  | {
      id: string;
      type: 'ellipse';
      x: number;
      y: number;
      width: number;
      height: number;
      color: string;
      strokeWidth: number;
    }
  | {
      id: string;
      type: 'text';
      x: number;
      y: number;
      text: string;
      color: string;
      fontSize: number;
    }
  | {
      id: string;
      type: 'mosaic';
      x: number;
      y: number;
      width: number;
      height: number;
      blockSize: number;
    };

export interface EditorSnapshot {
  imageSrc: string;
  width: number;
  height: number;
  annotations: Annotation[];
}

export const COLOR_PALETTE = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#38bdf8',
  '#6366f1',
  '#ffffff',
  '#0f172a',
];

export const STROKE_SIZES = [
  { label: '细', value: 3, fontSize: 18, mosaic: 10 },
  { label: '中', value: 5, fontSize: 26, mosaic: 16 },
  { label: '粗', value: 9, fontSize: 36, mosaic: 24 },
  { label: '特粗', value: 14, fontSize: 48, mosaic: 34 },
];
