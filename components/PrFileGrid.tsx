'use client';

import { useEffect, useRef, useState } from 'react';

import type { PrSvgChange } from '@/types/diff';

import AddedCard from './AddedCard';
import { BUTTON_SECONDARY, SECTION_COUNT, SECTION_TITLE } from './ui';
import UpdatedCard from './UpdatedCard';

// Thousands of cards at once make the page slow to scroll
const PAGE_SIZE = 300;

interface PrFileGridProps {
  title: string;
  changes: PrSvgChange[];
  thumbSize: number;
  fileErrors: Record<string, string>;
  loadFile: (path: string, retry?: boolean) => void;
  onOpen: (path: string) => void;
}

export default function PrFileGrid({ title, changes, thumbSize, fileErrors, loadFile, onOpen }: PrFileGridProps) {
  const [shown, setShown] = useState(PAGE_SIZE);
  const gridRef = useRef<HTMLDivElement>(null);

  // Keyboard users continue at the first new card, not after the last one
  useEffect(() => {
    if (shown === PAGE_SIZE) return;
    const firstNew = gridRef.current?.children[shown - PAGE_SIZE];
    if (firstNew instanceof HTMLElement) firstNew.focus({ preventScroll: true });
  }, [shown]);

  if (changes.length === 0) return null;
  const hidden = changes.length - shown;
  const minWidth = 2 * (Math.max(thumbSize, 32) + 24) + 48;

  return (
    <section className="space-y-3 pt-2">
      <h2 className={SECTION_TITLE}>
        {title}
        <span className={SECTION_COUNT}>({changes.length})</span>
      </h2>
      <div
        ref={gridRef}
        className="grid gap-3"
        style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${minWidth}px, 1fr))` }}
      >
        {changes.slice(0, shown).map(change => {
          const common = {
            thumbSize,
            error: fileErrors[change.path],
            loadFile,
            onOpen,
          };
          return change.kind === 'added' ? (
            <AddedCard key={change.path} change={change} {...common} />
          ) : (
            <UpdatedCard key={change.path} change={change} {...common} />
          );
        })}
      </div>
      {hidden > 0 && (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button onClick={() => setShown(n => n + PAGE_SIZE)} className={BUTTON_SECONDARY}>
            Show {Math.min(hidden, PAGE_SIZE)} more
          </button>
          <span className="text-xs tabular-nums text-muted-foreground">
            Showing {shown} of {changes.length}
          </span>
        </div>
      )}
    </section>
  );
}
