import { MoreHorizontal } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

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

    useEffect(() => {
        if (!open) return;
        function handlePointer(e: MouseEvent) {
            if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        }
        function handleKey(e: KeyboardEvent) {
            if (e.key === 'Escape') {
                setOpen(false);
            }
        }
        document.addEventListener('mousedown', handlePointer);
        document.addEventListener('keydown', handleKey);
        return () => {
            document.removeEventListener('mousedown', handlePointer);
            document.removeEventListener('keydown', handleKey);
        };
    }, [open]);

    if (items.length === 0) return null;

    return (
        <div ref={wrapRef} className="relative inline-block">
            <button
                type="button"
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen((prev) => !prev)}
                className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-line bg-surface px-2 text-ink-secondary hover:bg-surface-subtle hover:text-ink max-sm:min-h-11 max-sm:min-w-11"
            >
                <MoreHorizontal className="size-4" />
            </button>
            {open && (
                <div
                    role="menu"
                    className="absolute right-0 z-30 mt-1.5 w-48 rounded-xl bg-surface p-1.5 shadow-lg ring-1 ring-line"
                >
                    {items.map((item) => (
                        <button
                            key={item.label}
                            type="button"
                            role="menuitem"
                            disabled={item.disabled}
                            onClick={() => {
                                setOpen(false);
                                item.onClick();
                            }}
                            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                                item.tone === 'danger'
                                    ? 'text-crimson hover:bg-soft-crimson'
                                    : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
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
