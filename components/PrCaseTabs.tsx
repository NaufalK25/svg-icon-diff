'use client';

import { ArrowDownAZ, ArrowDownWideNarrow, ArrowUpDown, Diff, FolderTree } from 'lucide-react';

import Dropdown, { type DropdownOption } from './Dropdown';
import SearchBar from './SearchBar';
import { tabClass } from './ui';

export type PrCase = 'all' | 'added' | 'updated';
export type PrSort = 'path' | 'name' | 'change' | 'size';

export const THUMB_SIZES = [16, 24, 32, 64];

const SORTS: DropdownOption<PrSort>[] = [
  { value: 'path', label: 'File path', icon: FolderTree },
  { value: 'name', label: 'Name', icon: ArrowDownAZ },
  { value: 'change', label: 'Pixel change', icon: Diff },
  { value: 'size', label: 'Size change', icon: ArrowDownWideNarrow },
];

const THUMB_OPTIONS: DropdownOption<number>[] = THUMB_SIZES.map(s => ({ value: s, label: `${s}px` }));

interface PrCaseTabsProps {
  active: PrCase;
  counts: Record<PrCase, number>;
  onChange: (value: PrCase) => void;
  query: string;
  onQueryChange: (value: string) => void;
  searchShortcut: boolean;
  sort: PrSort;
  onSortChange: (value: PrSort) => void;
  thumbSize: number;
  onThumbSizeChange: (value: number) => void;
}

export default function PrCaseTabs({
  active,
  counts,
  onChange,
  query,
  onQueryChange,
  searchShortcut,
  sort,
  onSortChange,
  thumbSize,
  onThumbSizeChange,
}: PrCaseTabsProps) {
  const tabs: { label: string; value: PrCase }[] = [
    { label: 'All', value: 'all' },
    { label: 'Added', value: 'added' },
    { label: 'Updated', value: 'updated' },
  ];

  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-border">
      <div className="-mb-px flex overflow-x-auto overflow-y-hidden scrollbar-hide" role="tablist" aria-label="Files">
        {tabs.map(tab => (
          <button
            key={tab.value}
            role="tab"
            aria-selected={active === tab.value}
            onClick={() => onChange(tab.value)}
            className={`${tabClass(active === tab.value)} first:pl-0 first:after:left-0`}
          >
            {tab.label}
            <span className="font-mono text-xs font-normal tabular-nums text-muted-foreground">
              ({counts[tab.value]})
            </span>
          </button>
        ))}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-x-2 gap-y-2 pb-2">
        <SearchBar
          value={query}
          onChange={onQueryChange}
          placeholder='Search by path or name… (press "/")'
          label="Search files by path or name"
          shortcut={searchShortcut}
          className="w-full sm:w-72"
        />
        <Dropdown value={sort} onChange={onSortChange} items={SORTS} label="Sort" icon={ArrowUpDown} align="right" />
        <Dropdown
          value={thumbSize}
          onChange={onThumbSizeChange}
          items={THUMB_OPTIONS}
          label="Thumbnail size"
          prefix="Size"
          align="right"
        />
      </div>
    </div>
  );
}
