import { MoreHorizontal } from 'lucide-react';
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';

export interface OverflowMenuItem {
    label: string;
    icon?: ReactNode;
    onClick: () => void;
    tone?: 'default' | 'danger';
    disabled?: boolean;
}

interface OverflowMenuProps {
    label: string;
    items: OverflowMenuItem[];
}

export function OverflowMenu({ label, items }: OverflowMenuProps) {
    const [open, setOpen] = useState(false);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

    function getEnabledIndices(): number[] {
        const indices: number[] = [];
        for (let i = 0; i < items.length; i++) {
            if (!items[i].disabled) indices.push(i);
        }
        return indices;
    }

    function focusItemAt(idx: number) {
        itemRefs.current[idx]?.focus();
    }

    useEffect(() => {
        if (!open) return;

        const frame = window.requestAnimationFrame(() => {
            const firstIdx = items.findIndex((item) => !item.disabled);
            if (firstIdx >= 0) {
                itemRefs.current[firstIdx]?.focus();
            }
        });

        function handlePointer(e: MouseEvent) {
            if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        }
        function handleKey(e: KeyboardEvent) {
            if (e.key === 'Escape') {
                e.preventDefault();
                setOpen(false);
                triggerRef.current?.focus();
            }
        }
        document.addEventListener('mousedown', handlePointer);
        document.addEventListener('keydown', handleKey);
        return () => {
            window.cancelAnimationFrame(frame);
            document.removeEventListener('mousedown', handlePointer);
            document.removeEventListener('keydown', handleKey);
        };
    }, [open, items]);

    if (items.length === 0) return null;

    function handleTriggerKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
        }
    }

    function handleMenuKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
        const enabled = getEnabledIndices();
        if (enabled.length === 0) return;

        const currentIdx = itemRefs.current.findIndex((el) => el === document.activeElement);
        const pos = enabled.indexOf(currentIdx);

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            const next = enabled[(pos + 1) % enabled.length];
            focusItemAt(next);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            const prev = enabled[(pos - 1 + enabled.length) % enabled.length];
            focusItemAt(prev);
        } else if (e.key === 'Home') {
            e.preventDefault();
            focusItemAt(enabled[0]);
        } else if (e.key === 'End') {
            e.preventDefault();
            focusItemAt(enabled[enabled.length - 1]);
        } else if (e.key === 'Tab') {
            setOpen(false);
        }
    }

    return (
        <div ref={wrapRef} className="relative inline-block">
            <button
                ref={triggerRef}
                type="button"
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen((prev) => !prev)}
                onKeyDown={handleTriggerKeyDown}
                className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-line bg-surface px-2 text-ink-secondary hover:bg-surface-subtle hover:text-ink max-sm:min-h-11 max-sm:min-w-11"
            >
                <MoreHorizontal className="size-4" />
            </button>
            {open && (
                <div
                    role="menu"
                    aria-label={label}
                    onKeyDown={handleMenuKeyDown}
                    className="absolute right-0 z-30 mt-1.5 w-48 rounded-xl bg-surface p-1.5 shadow-lg ring-1 ring-line"
                >
                    {items.map((item, idx) => (
                        <button
                            key={item.label}
                            ref={(el) => {
                                itemRefs.current[idx] = el;
                            }}
                            type="button"
                            role="menuitem"
                            tabIndex={-1}
                            disabled={item.disabled}
                            onClick={() => {
                                setOpen(false);
                                item.onClick();
                            }}
                            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] font-medium transition-colors focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
                                item.tone === 'danger'
                                    ? 'text-crimson hover:bg-soft-crimson focus-visible:bg-soft-crimson'
                                    : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink focus-visible:bg-surface-subtle focus-visible:text-ink'
                            }`}
                        >
                            {item.icon && <span className="shrink-0">{item.icon}</span>}
                            <span>{item.label}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
