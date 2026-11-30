'use client';

import { useRef } from 'react';

import { Search, X } from 'lucide-react';

import { useHotkeys } from '@/hooks/useHotkeys';

import { INPUT_CLASS } from './ui';

interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  /** Off while something covers the page, so "/" doesn't focus a field behind it */
  shortcut?: boolean;
  className?: string;
}

export default function SearchBar({
  value,
  onChange,
  placeholder,
  label,
  shortcut = true,
  className = '',
}: SearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useHotkeys({ '/': () => inputRef.current?.focus() }, shortcut);

  const handleClear = () => {
    onChange('');
    inputRef.current?.focus();
  };

  return (
    <div className={`relative ${className}`}>
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape' && value) {
            e.stopPropagation();
            onChange('');
          }
        }}
        placeholder={placeholder}
        aria-label={label}
        spellCheck={false}
        className={`${INPUT_CLASS} h-8 w-full pl-9 pr-8 text-xs`}
      />
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      {value && (
        <button
          onClick={handleClear}
          className="absolute right-1.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          title="Clear search"
          aria-label="Clear search"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
