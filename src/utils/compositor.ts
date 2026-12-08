import {
  AspectRatioPreset,
  BACKDROP_PRESETS,
  CanvasStyleSettings,
  ClickRipple,
  MouseTrackingSettings,
  TypingOverlaySettings,
  TypingState,
  WEBCAM_FILTERS,
} from '../types/recorder';
import { CameraRig } from './motionTracker';

export interface RenderFrameParams {
  ctx: CanvasRenderingContext2D;
  preset: AspectRatioPreset;
  sourceVideo: HTMLVideoElement | null;
  sourceActive: boolean;
  webcamVideo: HTMLVideoElement | null;
  webcamActive: boolean;
  demoCanvas: HTMLCanvasElement | null;
  demoActive: boolean;
  canvasStyle: CanvasStyleSettings;
  mouseSettings: MouseTrackingSettings;
  typingSettings: TypingOverlaySettings;
  camera: CameraRig;
  pointer: { x: number; y: number; visible: boolean; lastMovedAt: number };
  ripples: ClickRipple[];
  typingState: TypingState;
  now: number;
  lowPerfMode?: boolean;
  cache?: CompositorCache;
}

/**
 * Caches static per-frame layers (studio backdrop gradients, ambient vignette,
 * expensive shadowBlur drop shadows, and idle guide screen) so recording frames
 * only perform fast GPU blits.
 */
export class CompositorCache {
  private backdropCanvas: HTMLCanvasElement;
  private backdropCtx: CanvasRenderingContext2D | null;
  private backdropKey = '';

  private idleCanvas: HTMLCanvasElement;
  private idleCtx: CanvasRenderingContext2D | null;
  private idleKey = '';

  constructor() {
    this.backdropCanvas = document.createElement('canvas');
    this.backdropCtx = this.backdropCanvas.getContext('2d', { alpha: false });

    this.idleCanvas = document.createElement('canvas');
    this.idleCtx = this.idleCanvas.getContext('2d', { alpha: false });
  }

  getBackdropLayer(
    W: number,
    H: number,
    backdropId: string,
    frameX: number,
    frameY: number,
    frameW: number,
    frameH: number,
    cornerRadius: number,
    shadow: boolean,
    pad: number,
    lowPerfMode: boolean
  ): HTMLCanvasElement {
    const key = `${W}x${H}|${backdropId}|${Math.round(frameX)},${Math.round(frameY)},${Math.round(frameW)},${Math.round(frameH)}|${cornerRadius}|${shadow}|${pad}|${lowPerfMode}`;
    if (this.backdropKey === key && this.backdropCtx) {
      return this.backdropCanvas;
    }

    this.backdropKey = key;
    if (this.backdropCanvas.width !== W || this.backdropCanvas.height !== H) {
      this.backdropCanvas.width = W;
      this.backdropCanvas.height = H;
    }
    const bctx = this.backdropCtx;
    if (!bctx) return this.backdropCanvas;

    const backdrop = BACKDROP_PRESETS.find((b) => b.id === backdropId) ?? BACKDROP_PRESETS[0];
    if (lowPerfMode) {
      bctx.fillStyle = backdrop.colors[0];
      bctx.fillRect(0, 0, W, H);
    } else {
      const rad = (backdrop.angle * Math.PI) / 180;
      const dx = Math.cos(rad) * (W * 0.5);
      const dy = Math.sin(rad) * (H * 0.5);
      const grad = bctx.createLinearGradient(W / 2 - dx, H / 2 - dy, W / 2 + dx, H / 2 + dy);
      grad.addColorStop(0, backdrop.colors[0]);
      grad.addColorStop(1, backdrop.colors[1]);
      bctx.fillStyle = grad;
      bctx.fillRect(0, 0, W, H);

      const vignette = bctx.createRadialGradient(
        W / 2,
        H / 2,
        Math.min(W, H) * 0.25,
        W / 2,
        H / 2,
        Math.max(W, H) * 0.78
      );
      vignette.addColorStop(0, 'rgba(255,255,255,0.02)');
      vignette.addColorStop(1, 'rgba(0,0,0,0.22)');
      bctx.fillStyle = vignette;
      bctx.fillRect(0, 0, W, H);
    }

    if (shadow && pad > 0) {
      bctx.save();
      if (!lowPerfMode) {
        bctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        bctx.shadowBlur = Math.min(64, pad * 1.1 + 16);
        bctx.shadowOffsetX = 0;
        bctx.shadowOffsetY = Math.min(28, pad * 0.45 + 6);
      }
      bctx.fillStyle = '#090D14';
      drawRoundedRectPath(bctx, frameX, frameY, frameW, frameH, cornerRadius);
      bctx.fill();
      bctx.restore();
    }

    return this.backdropCanvas;
  }

  getIdleLayer(W: number, H: number, presetId: string, frameW: number, frameH: number): HTMLCanvasElement {
    const iw = Math.max(120, Math.round(frameW));
    const ih = Math.max(120, Math.round(frameH));
    const key = `${presetId}|${W}x${H}|${iw}x${ih}`;
    if (this.idleKey === key && this.idleCtx) {
      return this.idleCanvas;
    }

    this.idleKey = key;
    if (this.idleCanvas.width !== iw || this.idleCanvas.height !== ih) {
      this.idleCanvas.width = iw;
      this.idleCanvas.height = ih;
    }
    const ictx = this.idleCtx;
    if (!ictx) return this.idleCanvas;

    ictx.fillStyle = '#0F172A';
    ictx.fillRect(0, 0, iw, ih);

    ictx.fillStyle = 'rgba(148, 163, 184, 0.12)';
    const step = 48;
    for (let gx = 24; gx < iw; gx += step) {
      for (let gy = 24; gy < ih; gy += step) {
        ictx.fillRect(gx - 1, gy - 1, 2, 2);
      }
    }

    ictx.fillStyle = '#E2E8F0';
    ictx.font = '600 32px "Plus Jakarta Sans", sans-serif';
    ictx.textAlign = 'center';
    ictx.textBaseline = 'middle';
    ictx.fillText(`${presetId} · ${W}×${H} Ready`, iw / 2, ih / 2 - 18);

    ictx.fillStyle = '#94A3B8';
    ictx.font = '400 20px "DM Sans", sans-serif';
    ictx.fillText(
      'Select a screen to share or activate the Demo Stage to test auto-tracking',
      iw / 2,
      ih / 2 + 24
    );

    return this.idleCanvas;
  }
}

const defaultCache = new CompositorCache();

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function renderCompositorFrame(params: RenderFrameParams): {
  frameRect: { x: number; y: number; w: number; h: number };
  drawRect: { x: number; y: number; w: number; h: number };
} {
  const {
    ctx,
    preset,
    sourceVideo,
    sourceActive,
    webcamVideo,
    webcamActive,
    demoCanvas,
    demoActive,
    canvasStyle,
    mouseSettings,
    typingSettings,
    camera,
    pointer,
    ripples,
    typingState,
    now,
    lowPerfMode = false,
    cache = defaultCache,
  } = params;

  const W = preset.width;
  const H = preset.height;

  // 1. Compute Source Dimensions & Frame Rect
  const hasVideoSource =
    sourceActive &&
    sourceVideo &&
    sourceVideo.readyState >= 2 &&
    sourceVideo.videoWidth > 0 &&
    sourceVideo.videoHeight > 0;
  const hasDemoSource = !hasVideoSource && demoActive && demoCanvas && demoCanvas.width > 0;

  const srcW = hasVideoSource
    ? sourceVideo.videoWidth
    : hasDemoSource
      ? demoCanvas.width
      : 1920;
  const srcH = hasVideoSource
    ? sourceVideo.videoHeight
    : hasDemoSource
      ? demoCanvas.height
      : 1080;

  const pad = canvasStyle.padding;
  const availW = Math.max(120, W - pad * 2);
  const availH = Math.max(120, H - pad * 2);

  let frameW = availW;
  let frameH = availH;

  if (canvasStyle.fitMode === 'contain') {
    const srcAspect = srcW / srcH;
    const availAspect = availW / availH;
    if (srcAspect > availAspect) {
      frameW = availW;
      frameH = availW / srcAspect;
    } else {
      frameH = availH;
      frameW = availH * srcAspect;
    }
  }

  const frameX = (W - frameW) / 2;
  const frameY = (H - frameH) / 2;
  const cornerRadius = canvasStyle.borderRadius;

  // 2. Blit cached studio backdrop + vignette + drop shadow in 1 drawImage call
  if (pad > 0 || frameW < W || frameH < H || cornerRadius > 0) {
    const backdropLayer = cache.getBackdropLayer(
      W,
      H,
      canvasStyle.backdropId,
      frameX,
      frameY,
      frameW,
      frameH,
      cornerRadius,
      canvasStyle.shadow,
      pad,
      lowPerfMode
    );
    ctx.drawImage(backdropLayer, 0, 0);
  }

  // 3. Clip & Render Screen Content with Auto-Zoom Camera Rig
  const needsClip = pad > 0 || cornerRadius > 0 || frameW < W || frameH < H;
  if (needsClip) {
    ctx.save();
    drawRoundedRectPath(ctx, frameX, frameY, frameW, frameH, cornerRadius);
    ctx.clip();
  }

  const srcAspect = srcW / srcH;
  const frameAspect = frameW / frameH;
  let drawW = frameW;
  let drawH = frameH;
  if (canvasStyle.fitMode === 'cover') {
    if (srcAspect > frameAspect) {
      drawH = frameH;
      drawW = frameH * srcAspect;
    } else {
      drawW = frameW;
      drawH = frameW / srcAspect;
    }
  }

  const zoom = camera.currentZoom;
  const zoomedW = drawW * zoom;
  const zoomedH = drawH * zoom;

  const desiredCenterX = frameX + frameW / 2;
  const desiredCenterY = frameY + frameH / 2;
  let drawX = desiredCenterX - camera.currentX * zoomedW;
  let drawY = desiredCenterY - camera.currentY * zoomedH;

  const minX = frameX + frameW - zoomedW;
  const maxX = frameX;
  const minY = frameY + frameH - zoomedH;
  const maxY = frameY;

  drawX = Math.min(maxX, Math.max(minX, drawX));
  drawY = Math.min(maxY, Math.max(minY, drawY));

  if (hasVideoSource && sourceVideo) {
    ctx.drawImage(sourceVideo, drawX, drawY, zoomedW, zoomedH);
  } else if (hasDemoSource && demoCanvas) {
    ctx.drawImage(demoCanvas, drawX, drawY, zoomedW, zoomedH);
  } else {
    const idleLayer = cache.getIdleLayer(W, H, preset.id, frameW, frameH);
    ctx.drawImage(idleLayer, drawX, drawY, zoomedW, zoomedH);
  }

  // 4. Click Ripples
  if (mouseSettings.showClickRipples && ripples.length > 0) {
    for (const ripple of ripples) {
      const age = now - ripple.createdAt;
      if (age < 0 || age > 650) continue;
      const progress = age / 650;
      const rx = drawX + ripple.x * zoomedW;
      const ry = drawY + ripple.y * zoomedH;
      const radius = 10 + progress * 46;
      const alpha = (1 - progress) * 0.85;

      ctx.save();
      ctx.strokeStyle = ripple.color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 3.5 * (1 - progress * 0.5);
      ctx.beginPath();
      ctx.arc(rx, ry, radius, 0, Math.PI * 2);
      ctx.stroke();

      if (!lowPerfMode) {
        ctx.fillStyle = ripple.color;
        ctx.globalAlpha = alpha * 0.18;
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // 5. Cursor Spotlight & Vector Pointer
  const pointerRecent = pointer.visible && now - pointer.lastMovedAt < 6000;
  if (mouseSettings.showCursorSpotlight && pointerRecent) {
    const px = drawX + pointer.x * zoomedW;
    const py = drawY + pointer.y * zoomedH;

    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, 24, 0, Math.PI * 2);
    if (!lowPerfMode) {
      ctx.fillStyle = mouseSettings.cursorColor;
      ctx.globalAlpha = 0.18;
      ctx.fill();
    }
    ctx.strokeStyle = mouseSettings.cursorColor;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    if (hasDemoSource || !hasVideoSource) {
      ctx.globalAlpha = 1;
      ctx.translate(px, py);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 22);
      ctx.lineTo(6, 17);
      ctx.lineTo(11, 26);
      ctx.lineTo(14, 24);
      ctx.lineTo(9, 15);
      ctx.lineTo(16, 15);
      ctx.closePath();
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 1.75;
      ctx.strokeStyle = '#0F172A';
      ctx.stroke();
    }
    ctx.restore();
  }

  if (pad > 0) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 2;
    drawRoundedRectPath(ctx, frameX + 1, frameY + 1, frameW - 2, frameH - 2, Math.max(0, cornerRadius - 1));
    ctx.stroke();
  }

  if (needsClip) {
    ctx.restore();
  }

  // 6. Webcam Picture-in-Picture Bubble
  if (
    canvasStyle.webcamEnabled &&
    webcamActive &&
    webcamVideo &&
    webcamVideo.readyState >= 2 &&
    webcamVideo.videoWidth > 0
  ) {
    const camSize = Math.round((Math.min(W, H) * canvasStyle.webcamSize) / 100);
    const margin = Math.max(28, pad + 20);
    let cx = W - camSize - margin;
    let cy = H - camSize - margin;

    if (canvasStyle.webcamPosition === 'bottom-left') {
      cx = margin;
      cy = H - camSize - margin;
    } else if (canvasStyle.webcamPosition === 'top-right') {
      cx = W - camSize - margin;
      cy = margin;
    } else if (canvasStyle.webcamPosition === 'top-left') {
      cx = margin;
      cy = margin;
    }

    const r = canvasStyle.webcamShape === 'circle' ? camSize / 2 : Math.round(camSize * 0.16);

    if (!lowPerfMode) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.48)';
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = '#0F172A';
      drawRoundedRectPath(ctx, cx, cy, camSize, camSize, r);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    drawRoundedRectPath(ctx, cx, cy, camSize, camSize, r);
    ctx.clip();

    const wAspect = webcamVideo.videoWidth / webcamVideo.videoHeight;
    let sx = 0;
    let sy = 0;
    let sw = webcamVideo.videoWidth;
    let sh = webcamVideo.videoHeight;
    if (wAspect > 1) {
      sw = webcamVideo.videoHeight;
      sx = (webcamVideo.videoWidth - sw) / 2;
    } else {
      sh = webcamVideo.videoWidth;
      sy = (webcamVideo.videoHeight - sh) / 2;
    }

    const activeFilter =
      WEBCAM_FILTERS.find((f) => f.id === canvasStyle.webcamFilter)?.cssFilter ?? 'none';

    ctx.translate(cx + camSize, cy);
    ctx.scale(-1, 1);
    if (activeFilter !== 'none') {
      ctx.filter = activeFilter;
    }
    ctx.drawImage(webcamVideo, sx, sy, sw, sh, 0, 0, camSize, camSize);
    if (activeFilter !== 'none') {
      ctx.filter = 'none';
    }
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 3;
    drawRoundedRectPath(ctx, cx, cy, camSize, camSize, r);
    ctx.stroke();
    ctx.restore();
  }

  // 7. Live Typing & Keystroke Overlay HUD
  if (typingSettings.enabled) {
    renderTypingOverlay(ctx, W, H, typingSettings, typingState, now, lowPerfMode);
  }

  return {
    frameRect: { x: frameX, y: frameY, w: frameW, h: frameH },
    drawRect: { x: drawX, y: drawY, w: zoomedW, h: zoomedH },
  };
}

function renderTypingOverlay(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  settings: TypingOverlaySettings,
  state: TypingState,
  now: number,
  lowPerfMode: boolean
): void {
  const showTypedText =
    settings.displayMode === 'all' &&
    state.typedBuffer.length > 0 &&
    now - state.lastTypedAt < 2800;

  const activeShortcuts = state.recentShortcuts.filter((k) => now - k.timestamp < 2400);

  if (!showTypedText && activeShortcuts.length === 0) {
    return;
  }

  const fontSize = settings.fontSize;
  ctx.save();
  ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;

  const displayText = showTypedText
    ? settings.maskCharacters
      ? '•'.repeat(state.typedBuffer.length)
      : state.typedBuffer
    : '';

  const shortcutLabels = activeShortcuts.map((s) => s.label);
  const items: { text: string; isShortcut: boolean }[] = [];

  if (displayText) {
    items.push({ text: displayText, isShortcut: false });
  }
  for (const sc of shortcutLabels) {
    items.push({ text: sc, isShortcut: true });
  }

  const padX = Math.round(fontSize * 0.75);
  const padY = Math.round(fontSize * 0.45);
  const gap = 12;

  let totalW = 0;
  const widths = items.map((item) => {
    const w = ctx.measureText(item.text).width + padX * 2;
    totalW += w;
    return w;
  });
  totalW += Math.max(0, items.length - 1) * gap;

  const boxH = fontSize + padY * 2;
  const maxAllowedW = W - 80;
  const clampedTotalW = Math.min(totalW, maxAllowedW);

  let startX = (W - clampedTotalW) / 2;
  if (settings.position === 'bottom-left') {
    startX = 48;
  }

  let startY = H - boxH - 44;
  if (settings.position === 'top-center') {
    startY = 44;
  }

  const mostRecent = Math.max(
    showTypedText ? state.lastTypedAt : 0,
    activeShortcuts.length > 0 ? activeShortcuts[activeShortcuts.length - 1].timestamp : 0
  );
  const elapsed = now - mostRecent;
  const alpha = elapsed > 2000 ? Math.max(0, 1 - (elapsed - 2000) / 800) : 1;
  ctx.globalAlpha = alpha;

  let cursorX = startX;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const itemW = Math.min(widths[i], maxAllowedW);
    const radius = 10;

    if (!lowPerfMode) {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 20;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = item.isShortcut ? 'rgba(30, 41, 59, 0.94)' : 'rgba(15, 23, 42, 0.92)';
      drawRoundedRectPath(ctx, cursorX, startY, itemW, boxH, radius);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = item.isShortcut ? 'rgba(30, 41, 59, 0.96)' : 'rgba(15, 23, 42, 0.94)';
      drawRoundedRectPath(ctx, cursorX, startY, itemW, boxH, radius);
      ctx.fill();
    }

    ctx.strokeStyle = item.isShortcut ? 'rgba(96, 165, 250, 0.55)' : 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1.5;
    drawRoundedRectPath(ctx, cursorX, startY, itemW, boxH, radius);
    ctx.stroke();

    ctx.fillStyle = item.isShortcut ? '#93C5FD' : '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.text, cursorX + itemW / 2, startY + boxH / 2 + 1, itemW - padX);

    cursorX += itemW + gap;
  }

  ctx.restore();
}
