/**
 * Creates a Web Worker timer that continues ticking steadily even when
 * the browser tab is in the background, with an in-flight guard so slow
 * frames on low-end CPUs never pile up.
 */
export class BackgroundFrameTimer {
  private worker: Worker | null = null;
  private fallbackTimer: number | null = null;
  private isTickRunning = false;

  start(fps: number, onTick: () => void): void {
    this.stop();
    const intervalMs = Math.max(12, Math.round(1000 / fps));

    const safeInvoke = () => {
      if (this.isTickRunning) return;
      this.isTickRunning = true;
      try {
        onTick();
      } finally {
        this.isTickRunning = false;
      }
    };

    try {
      const workerCode = `
        let timerId = null;
        self.onmessage = function(e) {
          if (e.data.type === 'start') {
            if (timerId !== null) clearInterval(timerId);
            timerId = setInterval(() => {
              self.postMessage('tick');
            }, e.data.interval);
          } else if (e.data.type === 'stop') {
            if (timerId !== null) {
              clearInterval(timerId);
              timerId = null;
            }
          }
        };
      `;
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      this.worker = new Worker(url);
      URL.revokeObjectURL(url);

      this.worker.onmessage = safeInvoke;
      this.worker.postMessage({ type: 'start', interval: intervalMs });
    } catch {
      this.fallbackTimer = window.setInterval(safeInvoke, intervalMs);
    }
  }

  stop(): void {
    this.isTickRunning = false;
    if (this.worker) {
      this.worker.postMessage({ type: 'stop' });
      this.worker.terminate();
      this.worker = null;
    }
    if (this.fallbackTimer !== null) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
  }
}
