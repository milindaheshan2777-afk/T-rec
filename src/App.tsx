import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Download,
  Film,
  Keyboard,
  Maximize2,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  MousePointer2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  ZoomIn,
} from 'lucide-react';
import {
  ASPECT_RATIOS,
  BACKDROP_PRESETS,
  CanvasStyleSettings,
  ClickRipple,
  MouseTrackingSettings,
  RecordingConfig,
  RecordingItem,
  TypingOverlaySettings,
  TypingState,
  WEBCAM_FILTERS,
} from './types/recorder';
import { TopBar, StudioView } from './components/TopBar';
import {
  DemoInteractiveState,
  handleDemoStageClick,
  renderDemoStageCanvas,
} from './components/DemoStage';
import {
  RecordingReviewModal,
  pickSupportedMimeType,
} from './components/RecordingReviewModal';
import { renderCompositorFrame, CompositorCache } from './utils/compositor';
import { CameraRig, FrameMotionTracker } from './utils/motionTracker';
import { BackgroundFrameTimer } from './utils/workerTimer';

const STORAGE_KEY = 'framecast_studio_prefs_v1';

interface SavedPrefs {
  recordingConfig: RecordingConfig;
  canvasStyle: CanvasStyleSettings;
  mouseSettings: MouseTrackingSettings;
  typingSettings: TypingOverlaySettings;
}

const IS_LOW_CORE_DEVICE =
  typeof navigator !== 'undefined' &&
  typeof navigator.hardwareConcurrency === 'number' &&
  navigator.hardwareConcurrency <= 4;

const DEFAULT_RECORDING_CONFIG: RecordingConfig = {
  aspectRatio: '16:9',
  fps: 30,
  bitrateMbps: IS_LOW_CORE_DEVICE ? 6 : 8,
  formatPref: IS_LOW_CORE_DEVICE ? 'smooth' : 'auto',
  performanceProfile: IS_LOW_CORE_DEVICE ? 'low' : 'balanced',
  lowPerfMode: IS_LOW_CORE_DEVICE,
};

const DEFAULT_CANVAS_STYLE: CanvasStyleSettings = {
  backdropId: 'carbon',
  padding: 48,
  borderRadius: 18,
  shadow: true,
  fitMode: 'contain',
  webcamEnabled: false,
  webcamPosition: 'bottom-right',
  webcamShape: 'circle',
  webcamSize: 18,
  webcamFilter: 'none',
};

const DEFAULT_MOUSE_SETTINGS: MouseTrackingSettings = {
  mode: 'hybrid',
  zoomDepth: 1.65,
  smoothness: 0.11,
  autoResetDelayMs: 2200,
  showCursorSpotlight: true,
  showClickRipples: true,
  cursorColor: '#3B82F6',
};

const DEFAULT_TYPING_SETTINGS: TypingOverlaySettings = {
  enabled: true,
  displayMode: 'all',
  position: 'bottom-center',
  maskCharacters: false,
  fontSize: 28,
};

function loadPrefs(): SavedPrefs | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SavedPrefs;
  } catch {
    return null;
  }
}

function formatTimer(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatKeyEvent(e: KeyboardEvent): {
  isModifierCombo: boolean;
  label: string;
  char: string | null;
} {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.metaKey) parts.push('⌘');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey && (parts.length > 0 || e.key.length > 1)) parts.push('Shift');

  const specialMap: Record<string, string> = {
    Enter: 'Enter ↵',
    Tab: 'Tab ⇥',
    Escape: 'Esc',
    Backspace: '⌫',
    Delete: 'Del',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    ' ': 'Space',
  };

  if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) {
    return { isModifierCombo: false, label: '', char: null };
  }

  const mapped = specialMap[e.key];
  if (parts.length > 0) {
    const keyName = mapped ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
    return {
      isModifierCombo: true,
      label: [...parts, keyName].join(' + '),
      char: null,
    };
  }

  if (mapped) {
    if (e.key === ' ') {
      return { isModifierCombo: false, label: 'Space', char: ' ' };
    }
    return { isModifierCombo: true, label: mapped, char: null };
  }

  if (e.key.length === 1) {
    return { isModifierCombo: false, label: e.key, char: e.key };
  }

  return { isModifierCombo: true, label: e.key, char: null };
}

export default function App() {
  const initialPrefs = useMemo(() => loadPrefs(), []);

  const [activeView, setActiveView] = useState<StudioView>('studio');
  const [recordingConfig, setRecordingConfig] = useState<RecordingConfig>({
    ...DEFAULT_RECORDING_CONFIG,
    ...(initialPrefs?.recordingConfig ?? {}),
  });
  const [canvasStyle, setCanvasStyle] = useState<CanvasStyleSettings>({
    ...DEFAULT_CANVAS_STYLE,
    ...(initialPrefs?.canvasStyle ?? {}),
  });
  const [mouseSettings, setMouseSettings] = useState<MouseTrackingSettings>(
    initialPrefs?.mouseSettings ?? DEFAULT_MOUSE_SETTINGS
  );
  const [typingSettings, setTypingSettings] = useState<TypingOverlaySettings>(
    initialPrefs?.typingSettings ?? DEFAULT_TYPING_SETTINGS
  );

  // Media streams & status
  const [screenActive, setScreenActive] = useState(false);
  const [screenHasAudio, setScreenHasAudio] = useState(false);
  const [systemAudioEnabled, setSystemAudioEnabled] = useState(true);
  const [systemVolume, setSystemVolume] = useState(1);

  const [micActive, setMicActive] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [micVolume, setMicVolume] = useState(1);

  const [webcamActive, setWebcamActive] = useState(false);
  const [demoActive, setDemoActive] = useState(true);

  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Recording state
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [useCountdown, setUseCountdown] = useState(false);

  // Live HUD indicators
  const [lastKeystrokePreview, setLastKeystrokePreview] = useState<string>('Ready');

  // Recorded exports
  const [recordings, setRecordings] = useState<RecordingItem[]>([]);
  const [reviewItem, setReviewItem] = useState<RecordingItem | null>(null);

  // DOM & Engine Refs (meters & zoom updated via refs to avoid React re-renders during recording)
  const compositorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const demoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sysMeterBarRef = useRef<HTMLDivElement | null>(null);
  const micMeterBarRef = useRef<HTMLDivElement | null>(null);
  const zoomLabelRef = useRef<HTMLSpanElement | null>(null);
  const zoomBtnTextRef = useRef<HTMLSpanElement | null>(null);
  const compositorCacheRef = useRef<CompositorCache>(new CompositorCache());
  const audioSampleBufRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(128));

  const screenStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);

  // Web Audio graph refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const sysSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const sysGainRef = useRef<GainNode | null>(null);
  const sysAnalyserRef = useRef<AnalyserNode | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micGainRef = useRef<GainNode | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);

  // Recorder & Worker refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordStartTimeRef = useRef<number>(0);
  const pausedDurationRef = useRef<number>(0);
  const pauseStartedAtRef = useRef<number>(0);
  const workerTimerRef = useRef<BackgroundFrameTimer>(new BackgroundFrameTimer());

  // Tracking & Demo refs
  const cameraRigRef = useRef<CameraRig>(new CameraRig());
  const motionTrackerRef = useRef<FrameMotionTracker>(new FrameMotionTracker());
  const pointerRef = useRef({ x: 0.5, y: 0.5, visible: false, lastMovedAt: 0 });
  const ripplesRef = useRef<ClickRipple[]>([]);
  const lastDrawRectRef = useRef({ x: 0, y: 0, w: 1920, h: 1080 });
  const lastFrameRectRef = useRef({ x: 0, y: 0, w: 1920, h: 1080 });

  const typingStateRef = useRef<TypingState>({
    typedBuffer: '',
    lastTypedAt: 0,
    recentShortcuts: [],
  });

  const demoStateRef = useRef<DemoInteractiveState>({
    pointerX: 0.5,
    pointerY: 0.5,
    typedText: '',
    activeButton: 0,
    lastClickAt: 0,
  });

  // Refs synced with latest state for render loop
  const latestStateRef = useRef({
    recordingConfig,
    canvasStyle,
    mouseSettings,
    typingSettings,
    screenActive,
    webcamActive,
    demoActive,
  });

  useEffect(() => {
    latestStateRef.current = {
      recordingConfig,
      canvasStyle,
      mouseSettings,
      typingSettings,
      screenActive,
      webcamActive,
      demoActive,
    };
  }, [
    recordingConfig,
    canvasStyle,
    mouseSettings,
    typingSettings,
    screenActive,
    webcamActive,
    demoActive,
  ]);

  // Persist user preferences
  useEffect(() => {
    try {
      const payload: SavedPrefs = {
        recordingConfig,
        canvasStyle,
        mouseSettings,
        typingSettings,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [recordingConfig, canvasStyle, mouseSettings, typingSettings]);

  const activePreset = useMemo(
    () => ASPECT_RATIOS.find((r) => r.id === recordingConfig.aspectRatio) ?? ASPECT_RATIOS[0],
    [recordingConfig.aspectRatio]
  );

  // Initialize Demo offscreen canvas once
  useEffect(() => {
    if (!demoCanvasRef.current) {
      demoCanvasRef.current = document.createElement('canvas');
      demoCanvasRef.current.width = 1920;
      demoCanvasRef.current.height = 1080;
    }
  }, []);

  // Ensure AudioContext & destination exist
  const ensureAudioGraph = useCallback(async () => {
    if (!audioCtxRef.current) {
      const ctx = new AudioContext();
      const dest = ctx.createMediaStreamDestination();
      audioCtxRef.current = ctx;
      audioDestRef.current = dest;
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
    return {
      ctx: audioCtxRef.current,
      dest: audioDestRef.current!,
    };
  }, []);

  // Sync audio gains
  useEffect(() => {
    if (sysGainRef.current) {
      sysGainRef.current.gain.value = systemAudioEnabled ? systemVolume : 0;
    }
  }, [systemAudioEnabled, systemVolume]);

  useEffect(() => {
    if (micGainRef.current) {
      micGainRef.current.gain.value = micMuted ? 0 : micVolume;
    }
  }, [micMuted, micVolume]);

  // Audio RMS level meter polling via direct DOM updates (zero React re-renders)
  useEffect(() => {
    const intervalMs = isRecording ? 160 : 90;
    const interval = window.setInterval(() => {
      const readLevel = (analyser: AnalyserNode | null): number => {
        if (!analyser) return 0;
        if (audioSampleBufRef.current.length !== analyser.fftSize) {
          audioSampleBufRef.current = new Uint8Array(analyser.fftSize);
        }
        const arr = audioSampleBufRef.current;
        analyser.getByteTimeDomainData(arr);
        let sum = 0;
        for (let i = 0; i < arr.length; i++) {
          const v = (arr[i] - 128) / 128;
          sum += v * v;
        }
        return Math.min(1, Math.sqrt(sum / arr.length) * 3.2);
      };

      const sysLvl =
        screenHasAudio && systemAudioEnabled ? readLevel(sysAnalyserRef.current) : 0;
      const micLvl = micActive && !micMuted ? readLevel(micAnalyserRef.current) : 0;

      if (sysMeterBarRef.current) {
        sysMeterBarRef.current.style.width = `${Math.round(sysLvl * 100)}%`;
      }
      if (micMeterBarRef.current) {
        micMeterBarRef.current.style.width = `${Math.round(micLvl * 100)}%`;
      }
    }, intervalMs);

    return () => window.clearInterval(interval);
  }, [screenHasAudio, systemAudioEnabled, micActive, micMuted, isRecording]);

  // Stop Screen Share cleanly
  const stopScreenShare = useCallback(() => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (sysSourceRef.current) {
      sysSourceRef.current.disconnect();
      sysSourceRef.current = null;
    }
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = null;
    }
    motionTrackerRef.current.reset();
    setScreenActive(false);
    setScreenHasAudio(false);
  }, []);

  // Start Screen Share via getDisplayMedia
  const startScreenShare = useCallback(async (): Promise<boolean> => {
    setErrorBanner(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setErrorBanner('Screen capture is not supported in this browser.');
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: recordingConfig.fps, max: recordingConfig.fps },
        },
        audio: true,
      });

      stopScreenShare();
      screenStreamRef.current = stream;

      if (screenVideoRef.current) {
        screenVideoRef.current.srcObject = stream;
        await screenVideoRef.current.play().catch(() => {});
      }

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length > 0) {
        const { ctx, dest } = await ensureAudioGraph();
        const audioOnlyStream = new MediaStream(audioTracks);
        const source = ctx.createMediaStreamSource(audioOnlyStream);
        const gain = ctx.createGain();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        gain.gain.value = systemAudioEnabled ? systemVolume : 0;

        source.connect(gain);
        gain.connect(analyser);
        gain.connect(dest);

        sysSourceRef.current = source;
        sysGainRef.current = gain;
        sysAnalyserRef.current = analyser;
        setScreenHasAudio(true);
      } else {
        setScreenHasAudio(false);
      }

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          stopScreenShare();
        };
      }

      setScreenActive(true);
      setDemoActive(false);
      return true;
    } catch (err) {
      if (err instanceof Error && err.name !== 'AbortError' && err.name !== 'NotAllowedError') {
        setErrorBanner(err.message);
      }
      return false;
    }
  }, [ensureAudioGraph, recordingConfig.fps, stopScreenShare, systemAudioEnabled, systemVolume]);

  // Toggle Microphone
  const toggleMicrophone = useCallback(async () => {
    setErrorBanner(null);
    if (micActive) {
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }
      if (micSourceRef.current) {
        micSourceRef.current.disconnect();
        micSourceRef.current = null;
      }
      setMicActive(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;
      const { ctx, dest } = await ensureAudioGraph();
      const source = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      gain.gain.value = micMuted ? 0 : micVolume;

      source.connect(gain);
      gain.connect(analyser);
      gain.connect(dest);

      micSourceRef.current = source;
      micGainRef.current = gain;
      micAnalyserRef.current = analyser;
      setMicActive(true);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? `Microphone error: ${err.message}` : 'Microphone access denied.'
      );
    }
  }, [ensureAudioGraph, micActive, micMuted, micVolume]);

  // Toggle Webcam
  const toggleWebcam = useCallback(async () => {
    setErrorBanner(null);
    if (webcamActive) {
      if (webcamStreamRef.current) {
        webcamStreamRef.current.getTracks().forEach((t) => t.stop());
        webcamStreamRef.current = null;
      }
      if (webcamVideoRef.current) {
        webcamVideoRef.current.srcObject = null;
      }
      setWebcamActive(false);
      setCanvasStyle((prev) => ({ ...prev, webcamEnabled: false }));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 640 }, facingMode: 'user' },
        audio: false,
      });
      webcamStreamRef.current = stream;
      if (webcamVideoRef.current) {
        webcamVideoRef.current.srcObject = stream;
        await webcamVideoRef.current.play().catch(() => {});
      }
      setWebcamActive(true);
      setCanvasStyle((prev) => ({ ...prev, webcamEnabled: true }));
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? `Camera error: ${err.message}` : 'Camera access denied.'
      );
    }
  }, [webcamActive]);

  // Core Canvas Frame Render Step (driven by adaptive rAF when idle, and WorkerTimer when recording)
  const renderSingleFrame = useCallback(() => {
    const canvas = compositorCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const s = latestStateRef.current;
    const preset =
      ASPECT_RATIOS.find((r) => r.id === s.recordingConfig.aspectRatio) ?? ASPECT_RATIOS[0];

    if (canvas.width !== preset.width || canvas.height !== preset.height) {
      canvas.width = preset.width;
      canvas.height = preset.height;
    }

    const now = performance.now();

    // Update Demo Stage canvas if active (internally dirty-checked)
    if (!s.screenActive && s.demoActive && demoCanvasRef.current) {
      renderDemoStageCanvas(demoCanvasRef.current, demoStateRef.current, now);
    }

    // External Screen Motion Auto-Tracking
    const trackingMode = s.mouseSettings.mode;
    const pointerIsFresh = now - pointerRef.current.lastMovedAt < 1400;

    if (
      s.screenActive &&
      screenVideoRef.current &&
      (trackingMode === 'hybrid' || trackingMode === 'motion')
    ) {
      const sampleMs = s.recordingConfig.lowPerfMode ? 170 : 110;
      const motion = motionTrackerRef.current.sample(screenVideoRef.current, now, sampleMs);
      if (motion?.hasMotion && (trackingMode === 'motion' || !pointerIsFresh)) {
        cameraRigRef.current.setFocus(
          motion.x,
          motion.y,
          s.mouseSettings.zoomDepth,
          now
        );
      }
    }

    // Step frame-rate-independent camera rig
    if (trackingMode === 'off') {
      cameraRigRef.current.resetZoom();
    }
    cameraRigRef.current.step(
      now,
      s.mouseSettings.smoothness,
      s.mouseSettings.autoResetDelayMs
    );

    // Prune expired ripples
    if (ripplesRef.current.length > 0) {
      ripplesRef.current = ripplesRef.current.filter((r) => now - r.createdAt <= 700);
    }

    const { frameRect, drawRect } = renderCompositorFrame({
      ctx,
      preset,
      sourceVideo: screenVideoRef.current,
      sourceActive: s.screenActive,
      webcamVideo: webcamVideoRef.current,
      webcamActive: s.webcamActive,
      demoCanvas: demoCanvasRef.current,
      demoActive: s.demoActive,
      canvasStyle: s.canvasStyle,
      mouseSettings: s.mouseSettings,
      typingSettings: s.typingSettings,
      camera: cameraRigRef.current,
      pointer: pointerRef.current,
      ripples: ripplesRef.current,
      typingState: typingStateRef.current,
      now,
      lowPerfMode: s.recordingConfig.lowPerfMode,
      cache: compositorCacheRef.current,
    });

    lastFrameRectRef.current = frameRect;
    lastDrawRectRef.current = drawRect;
  }, []);

  // Adaptive Preview Loop (throttles idle preview to save CPU/GPU on low-end PCs)
  useEffect(() => {
    let rafId = 0;
    let lastPreviewRenderAt = 0;
    let lastZoomUiSync = 0;
    let lastZoomText = '';

    const loop = (now: number) => {
      if (!isRecording) {
        const s = latestStateRef.current;
        const isAnimating =
          s.screenActive ||
          s.webcamActive ||
          !cameraRigRef.current.isSettled() ||
          ripplesRef.current.length > 0 ||
          now - pointerRef.current.lastMovedAt < 1000 ||
          now - typingStateRef.current.lastTypedAt < 3000;

        const targetInterval = isAnimating
          ? 1000 / (s.recordingConfig.lowPerfMode ? 30 : s.recordingConfig.fps)
          : 1000 / 12;

        if (now - lastPreviewRenderAt >= targetInterval) {
          lastPreviewRenderAt = now;
          renderSingleFrame();
        }
      }

      if (now - lastZoomUiSync > 140) {
        lastZoomUiSync = now;
        const z = cameraRigRef.current.currentZoom;
        const text = `Zoom ${z.toFixed(2)}×`;
        if (text !== lastZoomText) {
          lastZoomText = text;
          if (zoomLabelRef.current) {
            zoomLabelRef.current.textContent = text;
            zoomLabelRef.current.className = z > 1.05 ? 'text-blue-400' : '';
          }
          if (zoomBtnTextRef.current) {
            zoomBtnTextRef.current.textContent = z > 1.05 ? 'Reset Zoom' : 'Test Zoom';
          }
        }
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return () => cancelAnimationFrame(rafId);
  }, [isRecording, renderSingleFrame]);

  // Stop Recording cleanly
  const stopRecording = useCallback(() => {
    workerTimerRef.current.stop();
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
    setIsRecording(false);
    setIsPaused(false);
  }, []);

  // Actually start MediaRecorder capture with lockstep frame pushing
  const beginMediaRecorder = useCallback(async () => {
    const canvas = compositorCanvasRef.current;
    if (!canvas) return;

    const preset =
      ASPECT_RATIOS.find((r) => r.id === recordingConfig.aspectRatio) ?? ASPECT_RATIOS[0];

    if (canvas.width !== preset.width || canvas.height !== preset.height) {
      canvas.width = preset.width;
      canvas.height = preset.height;
    }

    renderSingleFrame();

    // Prefer manual captureStream(0) + requestFrame() so completed frames push in exact lockstep
    let canvasStream = canvas.captureStream(0);
    let videoTrack = canvasStream.getVideoTracks()[0] as
      | (MediaStreamTrack & { requestFrame?: () => void })
      | undefined;
    const supportsRequestFrame = typeof videoTrack?.requestFrame === 'function';

    if (!supportsRequestFrame) {
      canvasStream.getTracks().forEach((t) => t.stop());
      canvasStream = canvas.captureStream(recordingConfig.fps);
      videoTrack = canvasStream.getVideoTracks()[0];
    }

    const tickRender = () => {
      renderSingleFrame();
      if (supportsRequestFrame && videoTrack?.requestFrame) {
        videoTrack.requestFrame();
      }
    };

    workerTimerRef.current.start(recordingConfig.fps, tickRender);

    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    const liveScreenHasAudio = (screenStreamRef.current?.getAudioTracks().length ?? 0) > 0;
    const liveMicActive = (micStreamRef.current?.getAudioTracks().length ?? 0) > 0;
    const hasAnyAudio =
      (liveScreenHasAudio && systemAudioEnabled) || (liveMicActive && !micMuted);
    if (hasAnyAudio && audioDestRef.current) {
      const audioTracks = audioDestRef.current.stream.getAudioTracks();
      tracks.push(...audioTracks);
    }

    const combinedStream = new MediaStream(tracks);
    const { mimeType, extension } = pickSupportedMimeType(recordingConfig.formatPref);

    recordedChunksRef.current = [];
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: recordingConfig.bitrateMbps * 1_000_000,
      });
    } catch {
      recorder = new MediaRecorder(combinedStream);
    }

    const capturedPreset = { ...preset };
    const capturedFps = recordingConfig.fps;
    const capturedHasAudio = tracks.some((t) => t.kind === 'audio');

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        recordedChunksRef.current.push(e.data);
      }
    };

    recorder.onstop = () => {
      workerTimerRef.current.stop();
      canvasStream.getVideoTracks().forEach((t) => t.stop());
      const totalPaused = pausedDurationRef.current;
      const durSec = Math.max(
        1,
        Math.round((Date.now() - recordStartTimeRef.current - totalPaused) / 1000)
      );
      const blob = new Blob(recordedChunksRef.current, { type: mimeType });
      const url = URL.createObjectURL(blob);
      const safeRatio = capturedPreset.id.replace(':', 'x');
      const timestamp = new Date().toISOString().slice(11, 19).replace(/:/g, '-');
      const name = `framecast-${safeRatio}-1080p-${timestamp}`;

      const item: RecordingItem = {
        id: crypto.randomUUID(),
        name,
        blob,
        url,
        mimeType,
        extension,
        durationSec: durSec,
        sizeBytes: blob.size,
        aspectRatio: capturedPreset.id,
        width: capturedPreset.width,
        height: capturedPreset.height,
        fps: capturedFps,
        hasAudio: capturedHasAudio,
        createdAt: Date.now(),
      };

      setRecordings((prev) => [item, ...prev]);
      setReviewItem(item);
      setIsRecording(false);
      setIsPaused(false);
      setElapsedSec(0);
    };

    recordStartTimeRef.current = Date.now();
    pausedDurationRef.current = 0;
    pauseStartedAtRef.current = 0;
    setElapsedSec(0);
    setIsPaused(false);
    setIsRecording(true);

    mediaRecorderRef.current = recorder;
    recorder.start(250);
    tickRender();
  }, [
    micActive,
    micMuted,
    recordingConfig.aspectRatio,
    recordingConfig.bitrateMbps,
    recordingConfig.formatPref,
    recordingConfig.fps,
    renderSingleFrame,
    screenHasAudio,
    systemAudioEnabled,
  ]);

  // Handle Start Recording button (prompts screen share if neither screen nor demo stage is active)
  const handleStartRecording = useCallback(async () => {
    if (isRecording) {
      stopRecording();
      return;
    }

    setErrorBanner(null);
    if (!screenActive && !demoActive) {
      const ok = await startScreenShare();
      if (!ok) return;
    }

    if (useCountdown) {
      setCountdown(3);
    } else {
      await beginMediaRecorder();
    }
  }, [beginMediaRecorder, demoActive, isRecording, screenActive, startScreenShare, stopRecording, useCountdown]);

  // Countdown effect
  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      setCountdown(null);
      void beginMediaRecorder();
      return;
    }
    const timer = window.setTimeout(() => {
      setCountdown((c) => (c !== null ? c - 1 : null));
    }, 850);
    return () => window.clearTimeout(timer);
  }, [beginMediaRecorder, countdown]);

  // Elapsed recording timer
  useEffect(() => {
    if (!isRecording || isPaused) return;
    const id = window.setInterval(() => {
      const ms = Date.now() - recordStartTimeRef.current - pausedDurationRef.current;
      setElapsedSec(Math.max(0, Math.floor(ms / 1000)));
    }, 250);
    return () => window.clearInterval(id);
  }, [isPaused, isRecording]);

  // Pause / Resume
  const togglePauseRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (!rec || !isRecording) return;
    if (rec.state === 'recording') {
      rec.pause();
      pauseStartedAtRef.current = Date.now();
      setIsPaused(true);
    } else if (rec.state === 'paused') {
      rec.resume();
      if (pauseStartedAtRef.current > 0) {
        pausedDurationRef.current += Date.now() - pauseStartedAtRef.current;
        pauseStartedAtRef.current = 0;
      }
      setIsPaused(false);
    }
  }, [isRecording]);

  // Stop recording automatically if user stops screen share externally while recording
  useEffect(() => {
    if (!screenActive && !demoActive && isRecording) {
      stopRecording();
    }
  }, [demoActive, isRecording, screenActive, stopRecording]);

  // Canvas Pointer Mapping (Auto-Track Cursor & Click Ripples)
  const mapClientToSource = useCallback((clientX: number, clientY: number) => {
    const canvas = compositorCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    const canvasX = ((clientX - rect.left) / rect.width) * canvas.width;
    const canvasY = ((clientY - rect.top) / rect.height) * canvas.height;
    const frame = lastFrameRectRef.current;
    const draw = lastDrawRectRef.current;

    if (
      canvasX < frame.x ||
      canvasX > frame.x + frame.w ||
      canvasY < frame.y ||
      canvasY > frame.y + frame.h
    ) {
      return null;
    }

    const normX = Math.min(1, Math.max(0, (canvasX - draw.x) / Math.max(1, draw.w)));
    const normY = Math.min(1, Math.max(0, (canvasY - draw.y) / Math.max(1, draw.h)));
    return { normX, normY };
  }, []);

  const handleCanvasPointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const mapped = mapClientToSource(e.clientX, e.clientY);
      if (!mapped) return;

      const now = performance.now();
      pointerRef.current = {
        x: mapped.normX,
        y: mapped.normY,
        visible: true,
        lastMovedAt: now,
      };
      demoStateRef.current.pointerX = mapped.normX;
      demoStateRef.current.pointerY = mapped.normY;

      if (mouseSettings.mode === 'hybrid' || mouseSettings.mode === 'pointer') {
        cameraRigRef.current.setFocus(
          mapped.normX,
          mapped.normY,
          mouseSettings.zoomDepth,
          now
        );
      }
    },
    [mapClientToSource, mouseSettings.mode, mouseSettings.zoomDepth]
  );

  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const mapped = mapClientToSource(e.clientX, e.clientY);
      if (!mapped) return;

      const now = performance.now();
      ripplesRef.current.push({
        x: mapped.normX,
        y: mapped.normY,
        createdAt: now,
        color: mouseSettings.cursorColor,
      });

      if (demoActive && !screenActive) {
        handleDemoStageClick(mapped.normX, mapped.normY, demoStateRef.current);
      }

      if (mouseSettings.mode === 'hybrid' || mouseSettings.mode === 'pointer') {
        cameraRigRef.current.setFocus(
          mapped.normX,
          mapped.normY,
          Math.min(2.4, mouseSettings.zoomDepth + 0.15),
          now
        );
      }
    },
    [demoActive, mapClientToSource, mouseSettings.cursorColor, mouseSettings.mode, mouseSettings.zoomDepth, screenActive]
  );

  // Global Keystroke & Typing Tracker + Studio Hotkeys
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isFormInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      // Studio global hotkeys with Ctrl+Shift or Alt when not typing in form
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyR') {
        e.preventDefault();
        void handleStartRecording();
        return;
      }

      if (isFormInput) return;

      const parsed = formatKeyEvent(e);
      if (!parsed.label) return;

      const now = performance.now();
      const ts = typingStateRef.current;

      // Update live typing state
      if (parsed.isModifierCombo) {
        ts.recentShortcuts = [
          ...ts.recentShortcuts.filter((k) => now - k.timestamp < 2200).slice(-2),
          {
            id: `${now}-${Math.random()}`,
            label: parsed.label,
            isShortcut: true,
            timestamp: now,
          },
        ];
        setLastKeystrokePreview(parsed.label);
      } else if (parsed.char !== null) {
        if (now - ts.lastTypedAt > 2600) {
          ts.typedBuffer = '';
        }
        ts.typedBuffer = (ts.typedBuffer + parsed.char).slice(-32);
        ts.lastTypedAt = now;
        setLastKeystrokePreview(ts.typedBuffer.trim() || 'Space');
      }

      if (e.key === 'Backspace' && !e.ctrlKey && !e.metaKey) {
        ts.typedBuffer = ts.typedBuffer.slice(0, -1);
        ts.lastTypedAt = now;
      }

      // Also update Demo Stage text editor when active
      if (demoActive && !screenActive && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === 'Backspace') {
          demoStateRef.current.typedText = demoStateRef.current.typedText.slice(0, -1);
        } else if (e.key === 'Enter') {
          demoStateRef.current.typedText += '\n';
        } else if (parsed.char !== null) {
          demoStateRef.current.typedText = (demoStateRef.current.typedText + parsed.char).slice(-420);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [demoActive, handleStartRecording, screenActive]);

  const handleDeleteRecording = useCallback((id: string) => {
    setRecordings((prev) => {
      const target = prev.find((r) => r.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((r) => r.id !== id);
    });
  }, []);

  const handleManualZoomPulse = () => {
    const rig = cameraRigRef.current;
    if (rig.targetZoom > 1.05) {
      rig.resetZoom();
    } else {
      rig.setFocus(
        pointerRef.current.x,
        pointerRef.current.y,
        mouseSettings.zoomDepth,
        performance.now(),
        true
      );
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-100 flex flex-col">
      {/* Hidden source video elements for hardware-accelerated canvas compositing */}
      <video ref={screenVideoRef} muted playsInline className="hidden" />
      <video ref={webcamVideoRef} muted playsInline className="hidden" />

      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        demoActive={demoActive && !screenActive}
        onToggleDemo={() => {
          if (screenActive) {
            stopScreenShare();
          }
          setDemoActive((d) => !d);
        }}
        isRecording={isRecording}
        onPrimaryAction={() => void handleStartRecording()}
        exportsCount={recordings.length}
      />

      {errorBanner && (
        <div className="bg-rose-500/10 border-b border-rose-500/20 px-6 py-2 text-xs text-rose-300 flex items-center justify-between">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-rose-200 hover:text-white underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {activeView === 'exports' ? (
        <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-8">
          <div className="flex items-center justify-between border-b border-white/[0.08] pb-5 mb-6">
            <div>
              <h1 className="text-2xl font-display font-bold text-slate-100">
                Recorded Exports
              </h1>
              <p className="text-sm text-slate-400 mt-1">
                Play back recordings, trim clips, download in 1080p, or re-frame into another aspect ratio.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveView('studio')}
              className="px-4 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
            >
              Back to Studio
            </button>
          </div>

          {recordings.length === 0 ? (
            <div className="border border-white/[0.08] bg-[#111622] rounded-2xl p-12 text-center">
              <Film className="w-8 h-8 text-slate-500 mx-auto mb-3" />
              <h2 className="text-base font-display font-semibold text-slate-200">
                No recordings yet
              </h2>
              <p className="text-sm text-slate-400 mt-1 max-w-md mx-auto">
                Share your screen or test on the Demo Stage and click Start Recording to create your first 1080p video.
              </p>
              <button
                type="button"
                onClick={() => setActiveView('studio')}
                className="mt-5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                Open Recorder Studio
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {recordings.map((item) => (
                <div
                  key={item.id}
                  className="border border-white/[0.08] bg-[#111622] rounded-xl overflow-hidden flex flex-col"
                >
                  <div className="aspect-video bg-black relative">
                    <video
                      src={item.url}
                      className="w-full h-full object-contain"
                      preload="metadata"
                    />
                  </div>
                  <div className="p-4 flex flex-col gap-3 flex-1">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-100 truncate">
                        {item.name}
                      </h3>
                      <p className="text-xs font-mono text-slate-400 mt-1 tabular-nums">
                        {item.aspectRatio} · {item.width}×{item.height} · {formatTimer(item.durationSec)} ·{' '}
                        {formatBytes(item.sizeBytes)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 mt-auto pt-2 border-t border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => setReviewItem(item)}
                        className="flex-1 py-2 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-slate-100 transition-colors cursor-pointer"
                      >
                        Preview & Re-Frame
                      </button>
                      <a
                        href={item.url}
                        download={`${item.name}.${item.extension}`}
                        className="py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        1080p
                      </a>
                      <button
                        type="button"
                        onClick={() => handleDeleteRecording(item.id)}
                        title="Delete"
                        className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-white/[0.05] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </main>
      ) : activeView === 'hotkeys' ? (
        <main className="flex-1 max-w-4xl w-full mx-auto px-6 py-8">
          <div className="flex items-center justify-between border-b border-white/[0.08] pb-5 mb-6">
            <div>
              <h1 className="text-2xl font-display font-bold text-slate-100">
                Keyboard Shortcuts & Keystroke Tracker
              </h1>
              <p className="text-sm text-slate-400 mt-1">
                Press any key combination to preview how the 1080p typing overlay formats it.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveView('studio')}
              className="px-4 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
            >
              Back to Studio
            </button>
          </div>

          <div className="border border-white/[0.08] bg-[#111622] rounded-xl p-6 mb-6 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400">Live Keystroke Monitor</p>
              <p className="text-xl font-mono font-semibold text-slate-100 mt-1">
                {lastKeystrokePreview}
              </p>
            </div>
            <Keyboard className="w-6 h-6 text-blue-400" />
          </div>

          <div className="border border-white/[0.08] bg-[#111622] rounded-xl divide-y divide-white/[0.06]">
            {[
              { action: 'Start / Stop Recording', keys: 'Ctrl + Shift + R' },
              { action: 'Capture Typed Words & Shortcuts', keys: 'Any key while studio focused' },
              { action: 'Auto-Zoom Cursor Follow', keys: 'Move pointer across stage' },
              { action: 'External App Auto-Zoom', keys: 'Hybrid / Smart Motion mode' },
            ].map((row) => (
              <div key={row.action} className="px-5 py-3.5 flex items-center justify-between text-sm">
                <span className="text-slate-200">{row.action}</span>
                <span className="font-mono text-xs text-blue-300 bg-blue-500/10 border border-blue-500/20 px-2.5 py-1 rounded-md">
                  {row.keys}
                </span>
              </div>
            ))}
          </div>
        </main>
      ) : (
        /* MAIN STUDIO WORKSPACE */
        <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0">
          {/* LEFT RAIL: Capture Source, Aspect Ratios, Audio Mixer */}
          <aside className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#0E131C] p-5 flex flex-col gap-6 overflow-y-auto lg:max-h-[calc(100vh-3.5rem)]">
            {/* 1. Capture Source */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-display font-semibold text-slate-300">
                  Capture Source
                </h2>
                <span className="text-[11px] font-mono text-slate-400">
                  {screenActive ? 'Screen Live' : demoActive ? 'Demo Stage' : 'Idle'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (screenActive) {
                      stopScreenShare();
                    } else {
                      void startScreenShare();
                    }
                  }}
                  className={`py-2.5 px-3 rounded-lg border text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                    screenActive
                      ? 'bg-blue-600/15 border-blue-500 text-blue-300'
                      : 'bg-white/[0.04] border-white/[0.08] text-slate-200 hover:bg-white/[0.08]'
                  }`}
                >
                  {screenActive ? (
                    <>
                      <MonitorOff className="w-3.5 h-3.5" />
                      Stop Share
                    </>
                  ) : (
                    <>
                      <Monitor className="w-3.5 h-3.5" />
                      Share Screen
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void toggleWebcam()}
                  className={`py-2.5 px-3 rounded-lg border text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                    webcamActive
                      ? 'bg-blue-600/15 border-blue-500 text-blue-300'
                      : 'bg-white/[0.04] border-white/[0.08] text-slate-200 hover:bg-white/[0.08]'
                  }`}
                >
                  {webcamActive ? (
                    <>
                      <Camera className="w-3.5 h-3.5" />
                      Camera On
                    </>
                  ) : (
                    <>
                      <CameraOff className="w-3.5 h-3.5" />
                      Camera Off
                    </>
                  )}
                </button>
              </div>

              {!screenActive && (
                <button
                  type="button"
                  onClick={() => setDemoActive((d) => !d)}
                  className={`w-full py-2 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer text-left flex items-center justify-between ${
                    demoActive
                      ? 'bg-white/[0.06] border-white/15 text-slate-100'
                      : 'bg-transparent border-white/[0.07] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>Interactive Demo Stage</span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {demoActive ? 'Active' : 'Off'}
                  </span>
                </button>
              )}
            </section>

            {/* 2. Aspect Ratio & 1080p Resolution */}
            <section className="space-y-3 pt-5 border-t border-white/[0.08]">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-display font-semibold text-slate-300">
                  Aspect Ratio (1080p)
                </h2>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {activePreset.width}×{activePreset.height}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {ASPECT_RATIOS.map((ratio) => {
                  const selected = recordingConfig.aspectRatio === ratio.id;
                  return (
                    <button
                      key={ratio.id}
                      type="button"
                      disabled={isRecording}
                      onClick={() =>
                        setRecordingConfig((prev) => ({ ...prev, aspectRatio: ratio.id }))
                      }
                      className={`py-2 px-2 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                        selected
                          ? 'bg-blue-600/20 border-blue-500 text-white'
                          : 'bg-white/[0.03] border-white/[0.07] text-slate-300 hover:bg-white/[0.07]'
                      }`}
                    >
                      <div className="text-xs font-mono font-semibold">{ratio.label}</div>
                      <div className="text-[10px] text-slate-400 truncate mt-0.5">
                        {ratio.useCase.split('·')[0].trim()}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Performance Profile & Output Mode */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] text-slate-400">PC Performance Mode</label>
                  <span className="text-[11px] font-mono text-slate-400">
                    {recordingConfig.lowPerfMode ? 'Lite Render' : 'Full FX'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 p-0.5 bg-black/30 rounded-lg border border-white/[0.06]">
                  {(
                    [
                      {
                        id: 'low',
                        label: 'Low-End PC',
                        fps: 30,
                        bitrateMbps: 6,
                        formatPref: 'smooth',
                        lowPerfMode: true,
                      },
                      {
                        id: 'balanced',
                        label: 'Balanced',
                        fps: 30,
                        bitrateMbps: 8,
                        formatPref: 'auto',
                        lowPerfMode: false,
                      },
                      {
                        id: 'high',
                        label: '60fps Pro',
                        fps: 60,
                        bitrateMbps: 12,
                        formatPref: 'auto',
                        lowPerfMode: false,
                      },
                    ] as const
                  ).map((prof) => (
                    <button
                      key={prof.id}
                      type="button"
                      disabled={isRecording}
                      onClick={() =>
                        setRecordingConfig((p) => ({
                          ...p,
                          performanceProfile: prof.id,
                          fps: prof.fps,
                          bitrateMbps: prof.bitrateMbps,
                          formatPref: prof.formatPref,
                          lowPerfMode: prof.lowPerfMode,
                        }))
                      }
                      className={`py-1.5 px-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50 ${
                        recordingConfig.performanceProfile === prof.id
                          ? 'bg-blue-600/25 text-blue-200 border border-blue-500/40'
                          : 'text-slate-400 hover:text-slate-200 border border-transparent'
                      }`}
                    >
                      {prof.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* FPS & Format */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Frame Rate</label>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-black/30 rounded-lg border border-white/[0.06]">
                    {([60, 30] as const).map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        disabled={isRecording}
                        onClick={() => setRecordingConfig((p) => ({ ...p, fps }))}
                        className={`py-1 text-xs font-mono rounded-md transition-colors cursor-pointer disabled:opacity-50 ${
                          recordingConfig.fps === fps
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {fps}fps
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Fit Mode</label>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-black/30 rounded-lg border border-white/[0.06]">
                    {(['contain', 'cover'] as const).map((fitMode) => (
                      <button
                        key={fitMode}
                        type="button"
                        onClick={() => setCanvasStyle((p) => ({ ...p, fitMode }))}
                        className={`py-1 text-xs rounded-md transition-colors cursor-pointer ${
                          canvasStyle.fitMode === fitMode
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {fitMode === 'contain' ? 'Fit' : 'Fill'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* 3. Audio Mixer (System Sound + Microphone) */}
            <section className="space-y-4 pt-5 border-t border-white/[0.08]">
              <h2 className="text-xs font-display font-semibold text-slate-300">
                Audio Mixer
              </h2>

              {/* System / Tab Audio */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setSystemAudioEnabled((v) => !v)}
                    className="flex items-center gap-2 text-xs text-slate-200 hover:text-white cursor-pointer"
                  >
                    {systemAudioEnabled ? (
                      <Volume2 className="w-3.5 h-3.5 text-blue-400" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                    )}
                    <span>System Audio</span>
                  </button>
                  <span className="text-[11px] font-mono text-slate-400">
                    {screenHasAudio ? (systemAudioEnabled ? 'Active' : 'Muted') : 'Not shared'}
                  </span>
                </div>
                <div className="h-1.5 bg-white/[0.06] rounded-full overflow-hidden">
                  <div
                    ref={sysMeterBarRef}
                    className="h-full bg-blue-500 transition-[width] duration-75"
                    style={{ width: '0%' }}
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={systemVolume}
                  onChange={(e) => setSystemVolume(parseFloat(e.target.value))}
                  className="studio-slider w-full"
                />
              </div>

              {/* Microphone Audio */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => void toggleMicrophone()}
                    className="flex items-center gap-2 text-xs text-slate-200 hover:text-white cursor-pointer"
                  >
                    {micActive && !micMuted ? (
                      <Mic className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <MicOff className="w-3.5 h-3.5 text-slate-500" />
                    )}
                    <span>{micActive ? 'Microphone On' : 'Enable Microphone'}</span>
                  </button>
                  {micActive && (
                    <button
                      type="button"
                      onClick={() => setMicMuted((m) => !m)}
                      className="text-[11px] font-mono text-slate-300 hover:text-white underline cursor-pointer"
                    >
                      {micMuted ? 'Unmute' : 'Mute'}
                    </button>
                  )}
                </div>
                <div className="h-1.5 bg-white/[0.06] rounded-full overflow-hidden">
                  <div
                    ref={micMeterBarRef}
                    className="h-full bg-emerald-500 transition-[width] duration-75"
                    style={{ width: '0%' }}
                  />
                </div>
                {micActive && (
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={micVolume}
                    onChange={(e) => setMicVolume(parseFloat(e.target.value))}
                    className="studio-slider w-full"
                  />
                )}
              </div>
            </section>
          </aside>

          {/* CENTER VIEWPORT: Live 1080p Compositor Preview + Transport */}
          <section className="lg:col-span-6 bg-[#070A0F] flex flex-col min-w-0">
            {/* Sub-toolbar metadata */}
            <div className="px-5 py-2.5 border-b border-white/[0.06] flex items-center justify-between gap-4 text-xs text-slate-400">
              <div className="flex items-center gap-2 font-mono tabular-nums truncate">
                <span>{activePreset.id}</span>
                <span aria-hidden="true">·</span>
                <span>{activePreset.width}×{activePreset.height}</span>
                <span aria-hidden="true">·</span>
                <span>{recordingConfig.fps}fps</span>
                <span aria-hidden="true">·</span>
                <span ref={zoomLabelRef}>Zoom 1.00×</span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleManualZoomPulse}
                  className="px-2.5 py-1 rounded bg-white/[0.05] hover:bg-white/[0.09] text-slate-200 text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ZoomIn className="w-3 h-3" />
                  <span ref={zoomBtnTextRef}>Test Zoom</span>
                </button>
              </div>
            </div>

            {/* Canvas Stage */}
            <div className="flex-1 p-5 md:p-8 flex items-center justify-center relative min-h-[360px] overflow-hidden">
              <canvas
                ref={compositorCanvasRef}
                onPointerMove={handleCanvasPointerMove}
                onPointerDown={handleCanvasPointerDown}
                className="max-w-full max-h-[64vh] w-auto h-auto rounded-lg shadow-2xl border border-white/[0.08] cursor-crosshair object-contain"
              />
              {countdown !== null && (
                <div className="absolute inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center pointer-events-none">
                  <div className="text-7xl font-display font-bold text-white tabular-nums">
                    {countdown}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Transport Bar */}
            <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#0B0F14] flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="font-mono text-lg font-semibold tabular-nums text-slate-100">
                  {formatTimer(elapsedSec)}
                </div>
                <span className="text-xs text-slate-400">
                  {isRecording
                    ? isPaused
                      ? 'Paused'
                      : 'Recording 1080p'
                    : 'Ready to capture'}
                </span>
              </div>

              <div className="flex items-center gap-2.5">
                {!isRecording && (
                  <label className="flex items-center gap-2 text-xs text-slate-400 mr-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={useCountdown}
                      onChange={(e) => setUseCountdown(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-800 text-blue-600"
                    />
                    <span>3s timer</span>
                  </label>
                )}

                {isRecording && (
                  <button
                    type="button"
                    onClick={togglePauseRecording}
                    className="px-3.5 py-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-slate-100 flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    {isPaused ? 'Resume' : 'Pause'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleStartRecording()}
                  className={`px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                    isRecording
                      ? 'bg-rose-600 hover:bg-rose-500 text-white'
                      : 'bg-blue-600 hover:bg-blue-500 text-white'
                  }`}
                >
                  {isRecording ? (
                    <>
                      <Square className="w-3.5 h-3.5 fill-current" />
                      Stop & Download
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-3.5 h-3.5" />
                      Record 1080p
                    </>
                  )}
                </button>
              </div>
            </div>
          </section>

          {/* RIGHT INSPECTOR: Auto-Track Cursor, Typing Overlay, Frame Styling */}
          <aside className="lg:col-span-3 border-t lg:border-t-0 lg:border-l border-white/[0.08] bg-[#0E131C] p-5 flex flex-col gap-6 overflow-y-auto lg:max-h-[calc(100vh-3.5rem)]">
            {/* 1. Mouse Auto-Tracking */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-display font-semibold text-slate-300 flex items-center gap-1.5">
                  <MousePointer2 className="w-3.5 h-3.5 text-blue-400" />
                  Mouse Auto-Track
                </h2>
                <button
                  type="button"
                  onClick={() => cameraRigRef.current.resetZoom()}
                  title="Reset camera zoom"
                  className="text-[11px] text-slate-400 hover:text-slate-200 flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'hybrid', label: 'Pointer + Motion' },
                    { id: 'pointer', label: 'Pointer Only' },
                    { id: 'motion', label: 'Screen Motion' },
                    { id: 'off', label: 'No Zoom' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setMouseSettings((p) => ({ ...p, mode: mode.id }))}
                    className={`py-1.5 px-2 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                      mouseSettings.mode === mode.id
                        ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                        : 'bg-white/[0.03] border-white/[0.07] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <div className="space-y-2.5 pt-1">
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Auto-Zoom Depth</span>
                    <span className="font-mono tabular-nums">{mouseSettings.zoomDepth.toFixed(2)}×</span>
                  </div>
                  <input
                    type="range"
                    min={1.15}
                    max={2.4}
                    step={0.05}
                    value={mouseSettings.zoomDepth}
                    onChange={(e) =>
                      setMouseSettings((p) => ({ ...p, zoomDepth: parseFloat(e.target.value) }))
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Follow Smoothness</span>
                    <span className="font-mono tabular-nums">
                      {Math.round(mouseSettings.smoothness * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.04}
                    max={0.28}
                    step={0.01}
                    value={mouseSettings.smoothness}
                    onChange={(e) =>
                      setMouseSettings((p) => ({ ...p, smoothness: parseFloat(e.target.value) }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mouseSettings.showCursorSpotlight}
                    onChange={(e) =>
                      setMouseSettings((p) => ({ ...p, showCursorSpotlight: e.target.checked }))
                    }
                    className="rounded border-slate-600 bg-slate-800 text-blue-600"
                  />
                  <span>Cursor Ring</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mouseSettings.showClickRipples}
                    onChange={(e) =>
                      setMouseSettings((p) => ({ ...p, showClickRipples: e.target.checked }))
                    }
                    className="rounded border-slate-600 bg-slate-800 text-blue-600"
                  />
                  <span>Click Ripples</span>
                </label>
              </div>
            </section>

            {/* 2. Typing & Keystroke Tracking */}
            <section className="space-y-3 pt-5 border-t border-white/[0.08]">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-display font-semibold text-slate-300 flex items-center gap-1.5">
                  <Keyboard className="w-3.5 h-3.5 text-blue-400" />
                  Typing & Keystroke HUD
                </h2>
                <button
                  type="button"
                  onClick={() => setTypingSettings((p) => ({ ...p, enabled: !p.enabled }))}
                  className={`text-[11px] font-mono px-2 py-0.5 rounded cursor-pointer ${
                    typingSettings.enabled
                      ? 'bg-blue-600/20 text-blue-300'
                      : 'bg-white/[0.06] text-slate-400'
                  }`}
                >
                  {typingSettings.enabled ? 'On' : 'Off'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setTypingSettings((p) => ({ ...p, displayMode: 'all' }))}
                  className={`py-1.5 px-2 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                    typingSettings.displayMode === 'all'
                      ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                      : 'bg-white/[0.03] border-white/[0.07] text-slate-400'
                  }`}
                >
                  All Typing + Keys
                </button>
                <button
                  type="button"
                  onClick={() => setTypingSettings((p) => ({ ...p, displayMode: 'shortcuts' }))}
                  className={`py-1.5 px-2 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                    typingSettings.displayMode === 'shortcuts'
                      ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                      : 'bg-white/[0.03] border-white/[0.07] text-slate-400'
                  }`}
                >
                  Shortcuts Only
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'bottom-center', label: 'Bottom' },
                    { id: 'top-center', label: 'Top' },
                    { id: 'bottom-left', label: 'Left' },
                  ] as const
                ).map((pos) => (
                  <button
                    key={pos.id}
                    type="button"
                    onClick={() => setTypingSettings((p) => ({ ...p, position: pos.id }))}
                    className={`py-1.5 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                      typingSettings.position === pos.id
                        ? 'bg-slate-800 border-white/20 text-white'
                        : 'bg-white/[0.02] border-white/[0.06] text-slate-400'
                    }`}
                  >
                    {pos.label}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={typingSettings.maskCharacters}
                  onChange={(e) =>
                    setTypingSettings((p) => ({ ...p, maskCharacters: e.target.checked }))
                  }
                  className="rounded border-slate-600 bg-slate-800 text-blue-600"
                />
                <span>Mask typed letters (•••)</span>
              </label>
            </section>

            {/* 3. Studio Frame & Backdrop */}
            <section className="space-y-3 pt-5 border-t border-white/[0.08]">
              <h2 className="text-xs font-display font-semibold text-slate-300">
                Studio Backdrop & Frame
              </h2>

              <div className="grid grid-cols-6 gap-2">
                {BACKDROP_PRESETS.map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    title={bg.name}
                    onClick={() => setCanvasStyle((p) => ({ ...p, backdropId: bg.id }))}
                    className={`h-7 rounded-md border transition-transform cursor-pointer ${
                      canvasStyle.backdropId === bg.id
                        ? 'border-white scale-105 ring-2 ring-blue-500/60'
                        : 'border-white/15 hover:scale-105'
                    }`}
                    style={{ background: bg.swatch }}
                  />
                ))}
              </div>

              <div className="space-y-2.5 pt-1">
                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Padding</span>
                    <span className="font-mono tabular-nums">{canvasStyle.padding}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={110}
                    step={4}
                    value={canvasStyle.padding}
                    onChange={(e) =>
                      setCanvasStyle((p) => ({ ...p, padding: parseInt(e.target.value, 10) }))
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Corner Radius</span>
                    <span className="font-mono tabular-nums">{canvasStyle.borderRadius}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={36}
                    step={2}
                    value={canvasStyle.borderRadius}
                    onChange={(e) =>
                      setCanvasStyle((p) => ({
                        ...p,
                        borderRadius: parseInt(e.target.value, 10),
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>

              {webcamActive && (
                <div className="pt-3 border-t border-white/[0.06] space-y-3">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Webcam Corner</span>
                    <button
                      type="button"
                      onClick={() =>
                        setCanvasStyle((p) => ({
                          ...p,
                          webcamShape: p.webcamShape === 'circle' ? 'rounded' : 'circle',
                        }))
                      }
                      className="text-blue-400 hover:text-blue-300 cursor-pointer"
                    >
                      {canvasStyle.webcamShape === 'circle' ? 'Circle' : 'Rounded'}
                    </button>
                  </div>

                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        { id: 'bottom-right', label: 'BR' },
                        { id: 'bottom-left', label: 'BL' },
                        { id: 'top-right', label: 'TR' },
                        { id: 'top-left', label: 'TL' },
                      ] as const
                    ).map((pos) => (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() => setCanvasStyle((p) => ({ ...p, webcamPosition: pos.id }))}
                        className={`py-1 rounded text-[11px] font-mono border cursor-pointer ${
                          canvasStyle.webcamPosition === pos.id
                            ? 'bg-slate-800 border-white/20 text-white'
                            : 'bg-white/[0.02] border-white/[0.06] text-slate-400'
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                      <span>Webcam Size</span>
                      <span className="font-mono tabular-nums">{canvasStyle.webcamSize}%</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={34}
                      step={1}
                      value={canvasStyle.webcamSize}
                      onChange={(e) =>
                        setCanvasStyle((p) => ({
                          ...p,
                          webcamSize: parseInt(e.target.value, 10),
                        }))
                      }
                      className="studio-slider w-full"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[11px] text-slate-400 block">Filter Effect</span>
                    <div className="grid grid-cols-3 gap-1">
                      {WEBCAM_FILTERS.map((filter) => (
                        <button
                          key={filter.id}
                          type="button"
                          onClick={() =>
                            setCanvasStyle((p) => ({ ...p, webcamFilter: filter.id }))
                          }
                          className={`py-1.5 px-2 rounded text-[11px] border transition-colors cursor-pointer ${
                            canvasStyle.webcamFilter === filter.id
                              ? 'bg-blue-600/20 border-blue-500 text-blue-200'
                              : 'bg-white/[0.02] border-white/[0.06] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {filter.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </section>
          </aside>
        </main>
      )}

      {reviewItem && (
        <RecordingReviewModal
          recording={reviewItem}
          onClose={() => setReviewItem(null)}
          onDelete={handleDeleteRecording}
          onSaveReExport={(newItem) => {
            setRecordings((prev) => [newItem, ...prev]);
          }}
        />
      )}
    </div>
  );
}
