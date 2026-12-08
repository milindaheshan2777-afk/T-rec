export interface MotionResult {
  hasMotion: boolean;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  intensity: number; // 0..1
}

/**
 * Lightweight optical change detector running on a 48x27 luminance grid.
 * Reuses internal typed arrays to avoid per-sample garbage collection pauses.
 */
export class FrameMotionTracker {
  private readonly gridW = 48;
  private readonly gridH = 27;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private prevLuma: Float32Array;
  private currLuma: Float32Array;
  private hasBaseline = false;
  private lastSampleTime = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.gridW;
    this.canvas.height = this.gridH;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    const size = this.gridW * this.gridH;
    this.prevLuma = new Float32Array(size);
    this.currLuma = new Float32Array(size);
  }

  reset(): void {
    this.hasBaseline = false;
    this.lastSampleTime = 0;
  }

  sample(
    source: HTMLVideoElement | HTMLCanvasElement,
    now: number,
    sampleIntervalMs = 110
  ): MotionResult | null {
    if (now - this.lastSampleTime < sampleIntervalMs || !this.ctx) {
      return null;
    }
    this.lastSampleTime = now;

    if (source instanceof HTMLVideoElement) {
      if (source.readyState < 2 || source.videoWidth === 0 || source.videoHeight === 0) {
        return null;
      }
    }

    this.ctx.drawImage(source, 0, 0, this.gridW, this.gridH);
    const data = this.ctx.getImageData(0, 0, this.gridW, this.gridH).data;
    const totalPixels = this.gridW * this.gridH;

    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      this.currLuma[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    }

    if (!this.hasBaseline) {
      this.prevLuma.set(this.currLuma);
      this.hasBaseline = true;
      return { hasMotion: false, x: 0.5, y: 0.5, intensity: 0 };
    }

    let changedCount = 0;
    let sumWeight = 0;
    let weightedX = 0;
    let weightedY = 0;

    for (let y = 0; y < this.gridH; y++) {
      for (let x = 0; x < this.gridW; x++) {
        const i = y * this.gridW + x;
        const diff = Math.abs(this.currLuma[i] - this.prevLuma[i]);
        if (diff > 18) {
          changedCount++;
          const weight = diff * diff;
          sumWeight += weight;
          weightedX += ((x + 0.5) / this.gridW) * weight;
          weightedY += ((y + 0.5) / this.gridH) * weight;
        }
      }
    }

    // Swap buffers without allocating
    const tmp = this.prevLuma;
    this.prevLuma = this.currLuma;
    this.currLuma = tmp;

    const changeRatio = changedCount / totalPixels;
    if (changedCount >= 1 && changeRatio < 0.52 && sumWeight > 0) {
      return {
        hasMotion: true,
        x: Math.min(0.95, Math.max(0.05, weightedX / sumWeight)),
        y: Math.min(0.95, Math.max(0.05, weightedY / sumWeight)),
        intensity: Math.min(1, changedCount / 40),
      };
    }

    return { hasMotion: false, x: 0.5, y: 0.5, intensity: 0 };
  }
}

/**
 * Frame-rate-independent smooth camera pan & zoom rig.
 * Uses exponential damping with dt so motion feels identically smooth
 * at 20fps, 30fps, or 60fps on any hardware.
 */
export class CameraRig {
  currentX = 0.5;
  currentY = 0.5;
  currentZoom = 1;

  targetX = 0.5;
  targetY = 0.5;
  targetZoom = 1;

  private filteredTargetX = 0.5;
  private filteredTargetY = 0.5;
  private lastStepAt = 0;

  lastActivityAt = 0;
  manualLockUntil = 0;

  setFocus(x: number, y: number, zoom: number, now: number, isManual = false): void {
    const nx = Math.min(1, Math.max(0, x));
    const ny = Math.min(1, Math.max(0, y));

    // Tiny deadzone reduces micro-jitter when resting cursor or typing
    const dx = nx - this.targetX;
    const dy = ny - this.targetY;
    if (isManual || dx * dx + dy * dy > 0.00015 || Math.abs(zoom - this.targetZoom) > 0.03) {
      this.targetX = nx;
      this.targetY = ny;
      this.targetZoom = Math.min(2.6, Math.max(1, zoom));
    }

    this.lastActivityAt = now;
    if (isManual) {
      this.manualLockUntil = now + 2000;
    }
  }

  resetZoom(): void {
    this.targetX = 0.5;
    this.targetY = 0.5;
    this.targetZoom = 1;
  }

  isSettled(): boolean {
    return (
      Math.abs(this.targetX - this.currentX) < 0.0008 &&
      Math.abs(this.targetY - this.currentY) < 0.0008 &&
      Math.abs(this.targetZoom - this.currentZoom) < 0.001
    );
  }

  step(now: number, smoothness: number, autoResetDelayMs: number): void {
    if (
      this.targetZoom > 1.01 &&
      now - this.lastActivityAt > autoResetDelayMs &&
      now > this.manualLockUntil
    ) {
      this.resetZoom();
    }

    const dt =
      this.lastStepAt > 0
        ? Math.min(0.08, Math.max(0.001, (now - this.lastStepAt) / 1000))
        : 1 / 60;
    this.lastStepAt = now;

    // Convert 0.04..0.28 slider to frame-rate-independent decay speed (2.5..18 rad/s)
    const speed = 1.5 + Math.min(0.45, Math.max(0.02, smoothness)) * 55;
    const alpha = 1 - Math.exp(-speed * dt);
    const zoomAlpha = 1 - Math.exp(-speed * 0.78 * dt);

    // Dual-stage target filter produces fluid S-curve deceleration without jitter
    const preFilterAlpha = 1 - Math.exp(-speed * 1.45 * dt);
    this.filteredTargetX += (this.targetX - this.filteredTargetX) * preFilterAlpha;
    this.filteredTargetY += (this.targetY - this.filteredTargetY) * preFilterAlpha;

    this.currentX += (this.filteredTargetX - this.currentX) * alpha;
    this.currentY += (this.filteredTargetY - this.currentY) * alpha;
    this.currentZoom += (this.targetZoom - this.currentZoom) * zoomAlpha;
  }
}
