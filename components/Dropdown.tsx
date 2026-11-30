'use client';

import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';

import { ChevronDown, type LucideIcon } from 'lucide-react';

import { BUTTON_SECONDARY } from './ui';

export interface DropdownOption<T extends string | number> {
  value: T;
  label: string;
  icon?: LucideIcon;
  disabled?: boolean;
}

export interface DropdownGroup<T extends string | number> {
  group: string;
  options: DropdownOption<T>[];
}

export type DropdownItem<T extends string | number> = DropdownOption<T> | DropdownGroup<T>;

interface DropdownProps<T extends string | number> {
  /** null shows the placeholder, for menus that pick an action rather than hold a value */
  value: T | null;
  onChange: (value: T) => void;
  items: DropdownItem<T>[];
  /** Accessible name, also the tooltip */
  label: string;
  icon?: LucideIcon;
  /** Muted text before the current value, e.g. "Size" */
  prefix?: string;
  placeholder?: string;
  /** Unselectable line at the end of the menu, e.g. "Loading commits…" */
  note?: string;
  align?: 'left' | 'right';
  className?: string;
}

const isGroup = <T extends string | number>(item: DropdownItem<T>): item is DropdownGroup<T> => 'group' in item;

export default function Dropdown<T extends string | number>({
  value,
  onChange,
  items,
  label,
  icon: Icon,
  prefix,
  placeholder = 'Pick…',
  note,
  align = 'left',
  className = '',
}: DropdownProps<T>) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const options = items.flatMap(item => (isGroup(item) ? item.options : [item]));
  const current = options.find(o => o.value === value);

  useEffect(() => {
    if (!isOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setIsOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    const enabled = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:enabled') ?? [])];
    (enabled.find(b => b.getAttribute('aria-selected') === 'true') ?? enabled[0])?.focus();
    return () => document.removeEventListener('mousedown', onPointer);
  }, [isOpen]);

  const close = () => {
    setIsOpen(false);
    buttonRef.current?.focus();
  };

  const pick = (next: T) => {
    onChange(next);
    close();
  };

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const enabled = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:enabled') ?? [])];
    const at = enabled.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (i: number) => enabled[(i + enabled.length) % enabled.length]?.focus();
    if (e.key === 'ArrowDown') focus(at + 1);
    else if (e.key === 'ArrowUp') focus(at - 1);
    else if (e.key === 'Home') focus(0);
    else if (e.key === 'End') focus(enabled.length - 1);
    else if (e.key === 'Escape') close();
    else if (e.key === 'Tab') setIsOpen(false);
    else return;
    if (e.key !== 'Tab') {
      e.preventDefault();
      // Keep Escape from also closing the panel the menu sits in
      e.stopPropagation();
    }
  };

  const renderOption = (option: DropdownOption<T>, i: number) => {
    const selected = option.value === value;
    return (
      <button
        key={`${String(option.value)}-${i}`}
        type="button"
        role="option"
        aria-selected={selected}
        disabled={option.disabled}
        onClick={() => pick(option.value)}
        className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent ${
          selected ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground'
        }`}
      >
        {option.icon && <option.icon className="h-4 w-4 shrink-0" />}
        <span className="min-w-0 truncate">{option.label}</span>
      </button>
    );
  };

  return (
    <div ref={rootRef} className={`relative min-w-0 ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setIsOpen(o => !o)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setIsOpen(true);
          }
        }}
        className={`${BUTTON_SECONDARY} w-full max-w-full justify-start px-2.5 text-xs`}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        aria-label={`${label}: ${current?.label ?? placeholder}`}
        title={label}
      >
        {Icon && <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />}
        {prefix && <span className="shrink-0 font-normal text-muted-foreground">{prefix}</span>}
        <span className="min-w-0 truncate">{current?.label ?? placeholder}</span>
        <ChevronDown className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </button>

      {isOpen && (
        <div
          ref={menuRef}
          id={menuId}
          role="listbox"
          aria-label={label}
          onKeyDown={onMenuKey}
          className={`absolute top-full z-50 mt-1 max-h-80 min-w-56 max-w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-md border border-border bg-card py-1 shadow-overlay ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {items.map((item, i) =>
            isGroup(item) ? (
              <div key={`group-${i}`} role="group" aria-label={item.group}>
                <div className="mt-1 border-t border-border px-3 pb-1 pt-2 text-xs font-semibold text-muted-foreground">
                  {item.group}
                </div>
                {item.options.map(renderOption)}
              </div>
            ) : (
              renderOption(item, i)
            ),
          )}
          {note && <div className="px-3 py-1.5 text-sm text-muted-foreground">{note}</div>}
        </div>
      )}
    </div>
  );
}
