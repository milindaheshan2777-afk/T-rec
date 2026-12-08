import React from 'react';

export type StudioView = 'studio' | 'exports' | 'hotkeys';

interface TopBarProps {
  activeView: StudioView;
  onSelectView: (view: StudioView) => void;
  demoActive: boolean;
  onToggleDemo: () => void;
  isRecording: boolean;
  onPrimaryAction: () => void;
  exportsCount: number;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeView,
  onSelectView,
  demoActive,
  onToggleDemo,
  isRecording,
  onPrimaryAction,
  exportsCount,
}) => {
  return (
    <header className="h-14 border-b border-white/[0.08] bg-[#0B0F14] px-6 flex items-center justify-between gap-8 shrink-0">
      {/* Zone 1: Single-element brand wordmark */}
      <button
        type="button"
        onClick={() => onSelectView('studio')}
        className="text-lg font-display font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
      >
        FrameCast
      </button>

      {/* Zone 2: 4 concise single-line navigation links */}
      <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-400">
        <button
          type="button"
          onClick={() => onSelectView('studio')}
          className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer py-1 border-b ${
            activeView === 'studio'
              ? 'text-slate-100 border-blue-500'
              : 'border-transparent hover:text-slate-200'
          }`}
        >
          Studio
        </button>
        <button
          type="button"
          onClick={() => {
            onSelectView('studio');
            onToggleDemo();
          }}
          className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer py-1 border-b ${
            demoActive && activeView === 'studio'
              ? 'text-blue-400 border-blue-500'
              : 'border-transparent hover:text-slate-200'
          }`}
        >
          Demo Stage
        </button>
        <button
          type="button"
          onClick={() => onSelectView('exports')}
          className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer py-1 border-b ${
            activeView === 'exports'
              ? 'text-slate-100 border-blue-500'
              : 'border-transparent hover:text-slate-200'
          }`}
        >
          {exportsCount > 0 ? `Exports (${exportsCount})` : 'Exports'}
        </button>
        <button
          type="button"
          onClick={() => onSelectView('hotkeys')}
          className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer py-1 border-b ${
            activeView === 'hotkeys'
              ? 'text-slate-100 border-blue-500'
              : 'border-transparent hover:text-slate-200'
          }`}
        >
          Hotkeys
        </button>
      </nav>

      {/* Zone 3: Single primary action button */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onPrimaryAction}
          className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0F14] ${
            isRecording
              ? 'bg-rose-600 hover:bg-rose-500 text-white focus-visible:ring-rose-500'
              : 'bg-blue-600 hover:bg-blue-500 text-white focus-visible:ring-blue-500'
          }`}
        >
          {isRecording ? 'Stop Recording' : 'Start Recording'}
        </button>
      </div>
    </header>
  );
};
