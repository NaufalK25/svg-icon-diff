'use client';

import { Grid3x3, Ruler } from 'lucide-react';

import type { Background, CompareMode, RenderSize } from '@/types/diff';

import Dropdown, { type DropdownOption } from './Dropdown';
import { BACKGROUNDS, type GuideKind } from './GridPreview';
import { SEGMENT_GROUP, segmentClass, toggleButtonClass } from './ui';

export interface ViewSettings {
  size: RenderSize;
  background: Background;
  grid: boolean;
  guides: boolean;
  kind: GuideKind;
  /** Stage width in CSS px */
  zoom: number;
}

export const DEFAULT_VIEW_SETTINGS: Omit<ViewSettings, 'kind'> = {
  size: 'fit',
  background: 'dark',
  grid: true,
  guides: false,
  zoom: 384,
};

/** Toolbar order, which is also the 1–6 hotkey order; the first is the default */
export const MODES: { value: CompareMode; label: string }[] = [
  { value: 'side', label: 'Side by side' },
  { value: 'swipe', label: 'Swipe' },
  { value: 'difference', label: 'Difference' },
  { value: 'onion', label: 'Onion skin' },
  { value: 'blink', label: 'Blink' },
  { value: 'overprint', label: 'Overprint' },
];

const SIZES: DropdownOption<string>[] = ([16, 24, 32, 64, 'fit'] as RenderSize[]).map(s => ({
  value: String(s),
  label: s === 'fit' ? 'Fit (vector)' : `${s}px`,
}));
const ZOOMS: DropdownOption<number>[] = [128, 256, 384, 512, 768].map(z => ({ value: z, label: `${z}px` }));

/** Item of a segmented control; kept under this name for the views that import it */
export const toggleClass = segmentClass;

const CLUSTER = 'flex items-center gap-1.5';

interface CompareToolbarProps {
  mode: CompareMode;
  onModeChange: (mode: CompareMode) => void;
  settings: ViewSettings;
  onChange: (patch: Partial<ViewSettings>) => void;
}

export default function CompareToolbar({ mode, onModeChange, settings, onChange }: CompareToolbarProps) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
      <div
        className={`${SEGMENT_GROUP} max-w-full overflow-x-auto scrollbar-hide`}
        role="tablist"
        aria-label="Compare mode"
      >
        {MODES.map((m, i) => (
          <button
            key={m.value}
            role="tab"
            aria-selected={mode === m.value}
            onClick={() => onModeChange(m.value)}
            className={`${segmentClass(mode === m.value)} shrink-0`}
            title={`${m.label} (${i + 1})`}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 lg:ml-auto">
        <div className={CLUSTER}>
          <Dropdown
            value={String(settings.size)}
            onChange={v => onChange({ size: v === 'fit' ? 'fit' : (Number(v) as RenderSize) })}
            items={SIZES}
            label="Render size"
            icon={Ruler}
          />
          <Dropdown
            value={settings.zoom}
            onChange={zoom => onChange({ zoom })}
            items={ZOOMS}
            label="Zoom"
            prefix="Zoom"
          />
        </div>
        <div className={SEGMENT_GROUP} role="group" aria-label="Stage background">
          {(Object.keys(BACKGROUNDS) as Background[]).map(b => (
            <button
              key={b}
              onClick={() => onChange({ background: b })}
              aria-pressed={settings.background === b}
              className={segmentClass(settings.background === b)}
            >
              {BACKGROUNDS[b].label}
            </button>
          ))}
        </div>
        <div className={CLUSTER} role="group" aria-label="Overlays">
          <button
            onClick={() => onChange({ grid: !settings.grid })}
            aria-pressed={settings.grid}
            className={toggleButtonClass(settings.grid)}
          >
            <Grid3x3 className="h-3.5 w-3.5" />
            Grid
          </button>
          <button
            onClick={() => onChange({ guides: !settings.guides })}
            aria-pressed={settings.guides}
            className={toggleButtonClass(settings.guides)}
          >
            Guides
          </button>
          <div className={SEGMENT_GROUP} title="Guide set" role="group" aria-label="Guide set">
            <button
              onClick={() => onChange({ kind: 'file' })}
              aria-pressed={settings.kind === 'file'}
              className={segmentClass(settings.kind === 'file')}
            >
              File
            </button>
            <button
              onClick={() => onChange({ kind: 'folder' })}
              aria-pressed={settings.kind === 'folder'}
              className={segmentClass(settings.kind === 'folder')}
            >
              Folder
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
