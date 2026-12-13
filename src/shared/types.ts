export type CaptureMode = 'visible' | 'region' | 'fullpage';

export type RecordSource = 'tab' | 'window' | 'screen';
export type RecordFormat = 'mp4' | 'webm';
export type PipPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
export type PipShape = 'circle' | 'rounded';
export type PipSize = 'sm' | 'md' | 'lg';

export interface RecordConfig {
  source: RecordSource;
  systemAudio: boolean;
  micAudio: boolean;
  webcamPip: boolean;
  pipPosition: PipPosition;
  pipShape: PipShape;
  pipSize: PipSize;
  pipMirror: boolean;
  format: RecordFormat;
  countdown: 0 | 3;
}

export const DEFAULT_RECORD_CONFIG: RecordConfig = {
  source: 'tab',
  systemAudio: true,
  micAudio: true,
  webcamPip: false,
  pipPosition: 'bottom-right',
  pipShape: 'circle',
  pipSize: 'md',
  pipMirror: true,
  format: 'mp4',
  countdown: 3,
};

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaptureSummary {
  id: string;
  thumbnail: string;
  width: number;
  height: number;
  mode: CaptureMode;
  title: string;
  url: string;
  createdAt: number;
}

export interface CaptureItem extends Omit<CaptureSummary, 'thumbnail'> {
  blob: Blob;
}

export interface RecordingState {
  isRecording: boolean;
  isPaused: boolean;
  startedAt: number | null;
  elapsedMs: number;
  recorderTabId: number | null;
}

export const RECORDING_STATE_KEY = 'snapcast_recording_state';
export type RecorderAction = 'pause' | 'resume' | 'stop';

export type RuntimeMessage =
  | { type: 'CAPTURE_VISIBLE' }
  | { type: 'START_REGION_SELECT' }
  | { type: 'START_FULLPAGE_CAPTURE' }
  | { type: 'OPEN_RECORDER'; config?: Partial<RecordConfig>; autoStart?: boolean }
  | { type: 'OPEN_EDITOR'; captureId?: string }
  | { type: 'GET_RECORDING_STATE' }
  | { type: 'UPDATE_RECORDING_STATE'; state: Partial<RecordingState> }
  | { type: 'CONTROL_RECORDING'; action: RecorderAction }
  | { type: 'APPLY_RECORDER_ACTION'; action: RecorderAction }
  | {
      type: 'REGION_SELECTED';
      rect: Rect;
      dpr: number;
      action: 'edit' | 'copy' | 'download';
      title: string;
      url: string;
    }
  | {
      type: 'CAPTURE_VIEWPORT_FRAME';
      sessionId: string;
      index: number;
      scrollY: number;
      viewportHeight: number;
      totalWidth: number;
      totalHeight: number;
      dpr: number;
    }
  | {
      type: 'FULLPAGE_STITCH_AND_OPEN';
      sessionId: string;
      title: string;
      url: string;
    }
  | { type: 'CANCEL_FULLPAGE'; sessionId: string }
  | { type: 'CONTENT_START_REGION' }
  | { type: 'CONTENT_START_FULLPAGE' }
  | { type: 'CONTENT_RECORDING_STATUS'; isRecording: boolean; isPaused: boolean; elapsedMs: number };
