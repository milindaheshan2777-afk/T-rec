export type AspectRatioId = '16:9' | '9:16' | '1:1' | '4:5' | '4:3' | '21:9';

export interface AspectRatioPreset {
  id: AspectRatioId;
  label: string;
  useCase: string;
  width: number;
  height: number;
  ratioValue: number;
}

export const ASPECT_RATIOS: AspectRatioPreset[] = [
  {
    id: '16:9',
    label: '16:9',
    useCase: 'YouTube · Desktop',
    width: 1920,
    height: 1080,
    ratioValue: 16 / 9,
  },
  {
    id: '9:16',
    label: '9:16',
    useCase: 'Shorts · Reels · TikTok',
    width: 1080,
    height: 1920,
    ratioValue: 9 / 16,
  },
  {
    id: '1:1',
    label: '1:1',
    useCase: 'Square · LinkedIn',
    width: 1080,
    height: 1080,
    ratioValue: 1,
  },
  {
    id: '4:5',
    label: '4:5',
    useCase: 'Portrait · Social',
    width: 1080,
    height: 1350,
    ratioValue: 4 / 5,
  },
  {
    id: '4:3',
    label: '4:3',
    useCase: 'Classic · Slides',
    width: 1440,
    height: 1080,
    ratioValue: 4 / 3,
  },
  {
    id: '21:9',
    label: '21:9',
    useCase: 'Ultrawide · Cinema',
    width: 2560,
    height: 1080,
    ratioValue: 21 / 9,
  },
];

export interface BackdropPreset {
  id: string;
  name: string;
  colors: [string, string];
  angle: number;
  swatch: string;
}

export const BACKDROP_PRESETS: BackdropPreset[] = [
  {
    id: 'carbon',
    name: 'Carbon Slate',
    colors: ['#0F172A', '#1E293B'],
    angle: 135,
    swatch: 'linear-gradient(135deg, #0F172A, #1E293B)',
  },
  {
    id: 'cobalt',
    name: 'Studio Cobalt',
    colors: ['#0F172A', '#1D4ED8'],
    angle: 135,
    swatch: 'linear-gradient(135deg, #0F172A, #1D4ED8)',
  },
  {
    id: 'graphite',
    name: 'Graphite Mist',
    colors: ['#18181B', '#3F3F46'],
    angle: 145,
    swatch: 'linear-gradient(145deg, #18181B, #3F3F46)',
  },
  {
    id: 'indigo-slate',
    name: 'Nordic Indigo',
    colors: ['#1E1B4B', '#312E81'],
    angle: 135,
    swatch: 'linear-gradient(135deg, #1E1B4B, #312E81)',
  },
  {
    id: 'ivory',
    name: 'Architectural Ivory',
    colors: ['#E2E8F0', '#CBD5E1'],
    angle: 135,
    swatch: 'linear-gradient(135deg, #E2E8F0, #CBD5E1)',
  },
  {
    id: 'pitch',
    name: 'Pure Black',
    colors: ['#05070A', '#0B0F14'],
    angle: 180,
    swatch: 'linear-gradient(180deg, #05070A, #0B0F14)',
  },
];

export type TrackingMode = 'hybrid' | 'pointer' | 'motion' | 'off';
export type ScaleFitMode = 'contain' | 'cover';

export interface MouseTrackingSettings {
  mode: TrackingMode;
  zoomDepth: number; // 1.15 - 2.4
  smoothness: number; // 0.04 - 0.25
  autoResetDelayMs: number;
  showCursorSpotlight: boolean;
  showClickRipples: boolean;
  cursorColor: string;
}

export type KeystrokeDisplayMode = 'all' | 'shortcuts';
export type OverlayPosition = 'bottom-center' | 'top-center' | 'bottom-left';

export interface TypingOverlaySettings {
  enabled: boolean;
  displayMode: KeystrokeDisplayMode;
  position: OverlayPosition;
  maskCharacters: boolean;
  fontSize: number;
}

export type WebcamPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
export type WebcamShape = 'circle' | 'rounded';
export type WebcamFilterId = 'none' | 'vivid' | 'warm' | 'cinema' | 'soft' | 'bw';

export interface WebcamFilterPreset {
  id: WebcamFilterId;
  label: string;
  cssFilter: string;
}

export const WEBCAM_FILTERS: WebcamFilterPreset[] = [
  { id: 'none', label: 'Natural', cssFilter: 'none' },
  { id: 'vivid', label: 'Vivid', cssFilter: 'contrast(1.08) saturate(1.22) brightness(1.03)' },
  { id: 'warm', label: 'Warm', cssFilter: 'sepia(18%) saturate(1.16) brightness(1.03)' },
  { id: 'cinema', label: 'Cinema', cssFilter: 'contrast(1.18) saturate(0.82) brightness(0.97)' },
  { id: 'soft', label: 'Soft', cssFilter: 'brightness(1.06) contrast(0.95) saturate(1.05)' },
  { id: 'bw', label: 'B&W', cssFilter: 'grayscale(100%) contrast(1.12)' },
];

export interface CanvasStyleSettings {
  backdropId: string;
  padding: number;
  borderRadius: number;
  shadow: boolean;
  fitMode: ScaleFitMode;
  webcamEnabled: boolean;
  webcamPosition: WebcamPosition;
  webcamShape: WebcamShape;
  webcamSize: number;
  webcamFilter: WebcamFilterId;
}

export type VideoQualityFps = 60 | 30;
export type VideoFormatPref = 'auto' | 'smooth' | 'webm' | 'mp4';
export type PerformanceProfile = 'low' | 'balanced' | 'high';

export interface RecordingConfig {
  aspectRatio: AspectRatioId;
  fps: VideoQualityFps;
  bitrateMbps: number;
  formatPref: VideoFormatPref;
  performanceProfile: PerformanceProfile;
  lowPerfMode: boolean;
}

export interface ClickRipple {
  x: number; // normalized 0..1 relative to source screen
  y: number;
  createdAt: number;
  color: string;
}

export interface KeystrokeItem {
  id: string;
  label: string;
  isShortcut: boolean;
  timestamp: number;
}

export interface TypingState {
  typedBuffer: string;
  lastTypedAt: number;
  recentShortcuts: KeystrokeItem[];
}

export interface RecordingItem {
  id: string;
  name: string;
  blob: Blob;
  url: string;
  mimeType: string;
  extension: string;
  durationSec: number;
  sizeBytes: number;
  aspectRatio: AspectRatioId;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  createdAt: number;
}
