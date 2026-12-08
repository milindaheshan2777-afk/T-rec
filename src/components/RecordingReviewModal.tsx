import React, { useEffect, useRef, useState } from 'react';
import { Download, Film, RefreshCw, Scissors, Trash2, X } from 'lucide-react';
import { ASPECT_RATIOS, AspectRatioId, RecordingItem } from '../types/recorder';

interface RecordingReviewModalProps {
  recording: RecordingItem;
  onClose: () => void;
  onDelete: (id: string) => void;
  onSaveReExport: (item: RecordingItem) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function pickSupportedMimeType(
  pref: 'auto' | 'smooth' | 'webm' | 'mp4' = 'auto'
): {
  mimeType: string;
  extension: string;
} {
  const mp4Candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
  ];
  const fastWebmCandidates = [
    'video/webm;codecs=h264,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
  ];
  const webmCandidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];

  const candidates =
    pref === 'smooth'
      ? [...mp4Candidates, ...fastWebmCandidates]
      : pref === 'mp4'
        ? [...mp4Candidates, ...webmCandidates]
        : pref === 'webm'
          ? [...webmCandidates, ...mp4Candidates]
          : [...webmCandidates, ...mp4Candidates];

  for (const type of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) {
      return {
        mimeType: type,
        extension: type.startsWith('video/mp4') ? 'mp4' : 'webm',
      };
    }
  }
  return { mimeType: 'video/webm', extension: 'webm' };
}

export const RecordingReviewModal: React.FC<RecordingReviewModalProps> = ({
  recording,
  onClose,
  onDelete,
  onSaveReExport,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [targetRatio, setTargetRatio] = useState<AspectRatioId>(recording.aspectRatio);
  const [scaleMode, setScaleMode] = useState<'contain' | 'cover'>('contain');
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(Math.max(1, recording.durationSec));
  const [videoDuration, setVideoDuration] = useState<number>(Math.max(1, recording.durationSec));
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    setTargetRatio(recording.aspectRatio);
    setTrimStart(0);
    setTrimEnd(Math.max(1, recording.durationSec));
    setVideoDuration(Math.max(1, recording.durationSec));
  }, [recording]);

  const handleLoadedMetadata = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (Number.isFinite(vid.duration) && vid.duration > 0) {
      setVideoDuration(vid.duration);
      setTrimEnd(vid.duration);
    }
  };

  const triggerDownload = (url: string, filename: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDirectDownload = () => {
    triggerDownload(recording.url, `${recording.name}.${recording.extension}`);
  };

  const handleReExport1080p = async () => {
    const preset = ASPECT_RATIOS.find((r) => r.id === targetRatio) ?? ASPECT_RATIOS[0];
    setIsExporting(true);
    setExportProgress(0);
    setExportError(null);

    try {
      const hiddenVideo = document.createElement('video');
      hiddenVideo.src = recording.url;
      hiddenVideo.playsInline = true;
      hiddenVideo.crossOrigin = 'anonymous';
      hiddenVideo.muted = false;

      await new Promise<void>((resolve, reject) => {
        hiddenVideo.onloadedmetadata = () => resolve();
        hiddenVideo.onerror = () => reject(new Error('Failed to load recorded video for re-export.'));
      });

      const dur = Number.isFinite(hiddenVideo.duration) && hiddenVideo.duration > 0
        ? hiddenVideo.duration
        : videoDuration;
      const startSec = Math.max(0, Math.min(trimStart, dur - 0.5));
      const endSec = Math.max(startSec + 0.5, Math.min(trimEnd, dur));
      const clipDuration = endSec - startSec;

      hiddenVideo.currentTime = startSec;
      await new Promise<void>((resolve) => {
        hiddenVideo.onseeked = () => resolve();
      });

      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = preset.width;
      exportCanvas.height = preset.height;
      const ctx = exportCanvas.getContext('2d');
      if (!ctx) throw new Error('Could not initialize 1080p export canvas.');

      const canvasStream = exportCanvas.captureStream(recording.fps || 30);

      // Preserve audio track if present
      let audioCtx: AudioContext | null = null;
      const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

      try {
        audioCtx = new AudioContext();
        const mediaSource = audioCtx.createMediaElementSource(hiddenVideo);
        const dest = audioCtx.createMediaStreamDestination();
        mediaSource.connect(dest);
        if (dest.stream.getAudioTracks().length > 0 && recording.hasAudio) {
          combinedTracks.push(...dest.stream.getAudioTracks());
        }
      } catch {
        // Fallback silently to video-only if audio graph fails
      }

      const finalStream = new MediaStream(combinedTracks);
      const { mimeType, extension } = pickSupportedMimeType('auto');
      const recorder = new MediaRecorder(finalStream, {
        mimeType,
        videoBitsPerSecond: 10_000_000,
      });

      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      const stoppedPromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: mimeType }));
        };
      });

      recorder.start(250);
      await hiddenVideo.play();

      let rafOrTimer = 0;
      const renderTick = () => {
        const W = preset.width;
        const H = preset.height;

        ctx.fillStyle = '#0B0F14';
        ctx.fillRect(0, 0, W, H);

        const vw = hiddenVideo.videoWidth || 1920;
        const vh = hiddenVideo.videoHeight || 1080;
        const vAspect = vw / vh;
        const cAspect = W / H;

        let dw = W;
        let dh = H;
        if (scaleMode === 'contain') {
          if (vAspect > cAspect) {
            dw = W;
            dh = W / vAspect;
          } else {
            dh = H;
            dw = H * vAspect;
          }
        } else {
          if (vAspect > cAspect) {
            dh = H;
            dw = H * vAspect;
          } else {
            dw = W;
            dh = W / vAspect;
          }
        }

        const dx = (W - dw) / 2;
        const dy = (H - dh) / 2;
        ctx.drawImage(hiddenVideo, dx, dy, dw, dh);

        const pct = Math.min(100, Math.max(0, ((hiddenVideo.currentTime - startSec) / clipDuration) * 100));
        setExportProgress(Math.round(pct));

        if (hiddenVideo.currentTime >= endSec || hiddenVideo.ended) {
          window.clearInterval(rafOrTimer);
          hiddenVideo.pause();
          if (recorder.state !== 'inactive') recorder.stop();
        }
      };

      rafOrTimer = window.setInterval(renderTick, Math.round(1000 / (recording.fps || 30)));

      const outBlob = await stoppedPromise;
      if (audioCtx) {
        await audioCtx.close().catch(() => {});
      }

      const outUrl = URL.createObjectURL(outBlob);
      const safeRatio = preset.id.replace(':', 'x');
      const newName = `${recording.name}-${safeRatio}-1080p`;

      const newItem: RecordingItem = {
        id: crypto.randomUUID(),
        name: newName,
        blob: outBlob,
        url: outUrl,
        mimeType,
        extension,
        durationSec: Math.round(clipDuration),
        sizeBytes: outBlob.size,
        aspectRatio: preset.id,
        width: preset.width,
        height: preset.height,
        fps: recording.fps,
        hasAudio: recording.hasAudio,
        createdAt: Date.now(),
      };

      onSaveReExport(newItem);
      triggerDownload(outUrl, `${newName}.${extension}`);
      setExportProgress(100);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Re-export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  const selectedPreset = ASPECT_RATIOS.find((r) => r.id === targetRatio) ?? ASPECT_RATIOS[0];

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 md:p-8">
      <div className="w-full max-w-5xl bg-[#111622] border border-white/10 rounded-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-display font-semibold text-slate-100 truncate">
              {recording.name}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
              {recording.aspectRatio} · {recording.width}×{recording.height} · {recording.fps}fps ·{' '}
              {formatDuration(recording.durationSec)} · {formatBytes(recording.sizeBytes)}
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleDirectDownload}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download 1080p ({recording.extension.toUpperCase()})
            </button>
            <button
              type="button"
              onClick={() => {
                onDelete(recording.id);
                onClose();
              }}
              title="Delete recording"
              className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Close"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="grid grid-cols-1 lg:grid-cols-12 flex-1 min-h-0 overflow-y-auto">
          {/* Video Preview */}
          <div className="lg:col-span-8 bg-[#080B10] p-6 flex items-center justify-center border-b lg:border-b-0 lg:border-r border-white/[0.08]">
            <video
              ref={videoRef}
              src={recording.url}
              controls
              playsInline
              onLoadedMetadata={handleLoadedMetadata}
              className="max-h-[58vh] w-full rounded-xl bg-black border border-white/10"
            />
          </div>

          {/* Re-Frame & Trim 1080p Export Panel */}
          <div className="lg:col-span-4 p-6 flex flex-col gap-6">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Film className="w-4 h-4 text-blue-400" />
                <span>Re-Frame & Export 1080p</span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Convert this recording into any social or desktop aspect ratio with audio.
              </p>
            </div>

            {/* Aspect Ratio Selector */}
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-300 block">
                Target Aspect Ratio
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {ASPECT_RATIOS.map((ratio) => (
                  <button
                    key={ratio.id}
                    type="button"
                    disabled={isExporting}
                    onClick={() => setTargetRatio(ratio.id)}
                    className={`py-2 px-2 rounded-lg text-xs font-mono transition-colors border cursor-pointer ${
                      targetRatio === ratio.id
                        ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                        : 'bg-white/[0.03] border-white/[0.08] text-slate-300 hover:bg-white/[0.07]'
                    }`}
                  >
                    {ratio.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                Output: {selectedPreset.width}×{selectedPreset.height} · {selectedPreset.useCase}
              </p>
            </div>

            {/* Scaling Mode */}
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-300 block">Framing Mode</label>
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-black/30 rounded-lg border border-white/[0.06]">
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => setScaleMode('contain')}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    scaleMode === 'contain'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Fit Inside
                </button>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => setScaleMode('cover')}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    scaleMode === 'cover'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Fill Frame
                </button>
              </div>
            </div>

            {/* Trim Range */}
            <div className="space-y-3 pt-2 border-t border-white/[0.08]">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300 flex items-center gap-1.5">
                  <Scissors className="w-3.5 h-3.5 text-slate-400" />
                  Trim Range
                </span>
                <span className="font-mono text-slate-400 tabular-nums">
                  {trimStart.toFixed(1)}s – {trimEnd.toFixed(1)}s
                </span>
              </div>
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <span className="text-[11px] text-slate-400 w-9">Start</span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.5, trimEnd - 0.5)}
                    step={0.1}
                    value={trimStart}
                    disabled={isExporting}
                    onChange={(e) => setTrimStart(parseFloat(e.target.value))}
                    className="studio-slider flex-1"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-[11px] text-slate-400 w-9">End</span>
                  <input
                    type="range"
                    min={Math.min(videoDuration, trimStart + 0.5)}
                    max={videoDuration}
                    step={0.1}
                    value={trimEnd}
                    disabled={isExporting}
                    onChange={(e) => setTrimEnd(parseFloat(e.target.value))}
                    className="studio-slider flex-1"
                  />
                </div>
              </div>
            </div>

            {exportError && (
              <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">
                {exportError}
              </p>
            )}

            <div className="mt-auto pt-3">
              <button
                type="button"
                disabled={isExporting}
                onClick={handleReExport1080p}
                className="w-full py-2.5 px-4 rounded-lg bg-slate-100 hover:bg-white text-slate-900 text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isExporting ? 'animate-spin' : ''}`} />
                {isExporting
                  ? `Rendering 1080p · ${exportProgress}%`
                  : `Export ${targetRatio} (1080p)`}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
