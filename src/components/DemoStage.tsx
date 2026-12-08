export interface DemoInteractiveState {
  pointerX: number;
  pointerY: number;
  typedText: string;
  activeButton: number;
  lastClickAt: number;
}

const BUTTON_RECTS = [
  { id: 0, label: 'Build', x: 140, y: 210, w: 180, h: 52 },
  { id: 1, label: 'Preview', x: 344, y: 210, w: 180, h: 52 },
  { id: 2, label: 'Export 1080p', x: 548, y: 210, w: 220, h: 52 },
];

export function handleDemoStageClick(
  normX: number,
  normY: number,
  state: DemoInteractiveState
): void {
  const px = normX * 1920;
  const py = normY * 1080;
  state.lastClickAt = performance.now();

  for (const btn of BUTTON_RECTS) {
    if (px >= btn.x && px <= btn.x + btn.w && py >= btn.y && py <= btn.y + btn.h) {
      state.activeButton = btn.id;
      break;
    }
  }
}

let lastDemoRenderKey = '';

export function renderDemoStageCanvas(
  canvas: HTMLCanvasElement,
  state: DemoInteractiveState,
  now: number
): void {
  if (canvas.width !== 1920 || canvas.height !== 1080) {
    canvas.width = 1920;
    canvas.height = 1080;
    lastDemoRenderKey = '';
  }

  const caretPhase = Math.floor(now / 520) % 2;
  const renderKey = `${Math.round(state.pointerX * 400)},${Math.round(state.pointerY * 400)}|${state.activeButton}|${state.typedText.length}|${state.typedText.slice(-12)}|${caretPhase}`;
  if (renderKey === lastDemoRenderKey) {
    return;
  }
  lastDemoRenderKey = renderKey;

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;

  // Clean workspace desktop backdrop
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, 1920, 1080);

  // Mock desktop window frame
  ctx.fillStyle = '#141B2D';
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(84, 72, 1752, 936, 20);
  ctx.fill();
  ctx.stroke();

  // Title bar
  ctx.fillStyle = '#1B2438';
  ctx.beginPath();
  ctx.roundRect(84, 72, 1752, 64, [20, 20, 0, 0]);
  ctx.fill();

  // Window traffic dots (standard macOS window controls inside mock app)
  const dotColors = ['#EF4444', '#F59E0B', '#22C55E'];
  dotColors.forEach((c, idx) => {
    ctx.beginPath();
    ctx.arc(128 + idx * 26, 104, 8, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
  });

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 20px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Interactive Stage · Move cursor, click buttons, and type', 960, 104);

  // Interactive Action Buttons
  const px = state.pointerX * 1920;
  const py = state.pointerY * 1080;

  for (const btn of BUTTON_RECTS) {
    const hovered = px >= btn.x && px <= btn.x + btn.w && py >= btn.y && py <= btn.y + btn.h;
    const active = state.activeButton === btn.id;

    ctx.fillStyle = active ? '#2563EB' : hovered ? '#27354F' : '#1E293B';
    ctx.strokeStyle = active ? '#60A5FA' : 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(btn.x, btn.y, btn.w, btn.h, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = active ? '#FFFFFF' : '#E2E8F0';
    ctx.font = '600 22px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(btn.label, btn.x + btn.w / 2, btn.y + btn.h / 2);
  }

  // Left Editor Pane (live typing mirror)
  ctx.fillStyle = '#0B111E';
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(140, 300, 960, 640, 16);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText('Live Typing Pad (type anywhere on your keyboard)', 176, 344);

  // Render typed lines inside editor
  const rawText =
    state.typedText.length > 0
      ? state.typedText
      : 'Start typing on your keyboard to test live keystroke tracking.\nTry shortcuts like Ctrl + S or Shift + Enter.\nMove your pointer around to watch auto-zoom follow smoothly.';
  const lines = rawText.split('\n').slice(-10);

  ctx.font = '400 26px "JetBrains Mono", monospace';
  lines.forEach((line, i) => {
    const yPos = 408 + i * 44;
    ctx.fillStyle = '#475569';
    ctx.fillText(String(i + 1).padStart(2, '0'), 176, yPos);

    ctx.fillStyle = state.typedText.length > 0 ? '#F1F5F9' : '#94A3B8';
    ctx.fillText(line.slice(-46), 236, yPos);
  });

  // Blinking caret at end of last line
  if (Math.floor(now / 520) % 2 === 0) {
    const lastLine = lines[lines.length - 1] ?? '';
    const textW = ctx.measureText(lastLine.slice(-46)).width;
    const caretY = 408 + (lines.length - 1) * 44;
    ctx.fillStyle = '#3B82F6';
    ctx.fillRect(240 + textW, caretY - 16, 3, 30);
  }

  // Right Inspector Cards (interactive hover targets to test cursor tracking)
  const cards = [
    { title: 'Auto-Zoom Camera', desc: 'Follows pointer & screen motion', y: 300 },
    { title: '1080p Frame Engine', desc: 'Renders 16:9, 9:16, 1:1, 4:5, 4:3, 21:9', y: 520 },
    { title: 'Audio Bus Mixer', desc: 'Combines system sound & microphone', y: 740 },
  ];

  cards.forEach((card, idx) => {
    const cx = 1140;
    const cy = card.y;
    const cw = 636;
    const ch = 196;
    const hovered = px >= cx && px <= cx + cw && py >= cy && py <= cy + ch;

    ctx.fillStyle = hovered ? '#1C2841' : '#111827';
    ctx.strokeStyle = hovered ? '#3B82F6' : 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(cx, cy, cw, ch, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#60A5FA';
    ctx.font = '600 18px "JetBrains Mono", monospace';
    ctx.fillText(`0${idx + 1}`, cx + 32, cy + 52);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(card.title, cx + 32, cy + 98);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '400 22px "DM Sans", sans-serif';
    ctx.fillText(card.desc, cx + 32, cy + 142);
  });
}
