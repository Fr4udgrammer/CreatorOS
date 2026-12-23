import { HelpCircle } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

interface HelpTipProps {
    label: string;
    title: string;
    body: string;
    align?: 'left' | 'right';
}

export function HelpTip({ label, title, body, align = 'left' }: HelpTipProps) {
    const [open, setOpen] = useState(false);
    const id = useId();
    const wrapRef = useRef<HTMLSpanElement | null>(null);

    useEffect(() => {
        if (!open) return;
        function handleClickOutside(e: MouseEvent) {
            if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        }
        function handleKey(e: KeyboardEvent) {
            if (e.key === 'Escape') setOpen(false);
        }
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKey);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKey);
        };
    }, [open]);

    return (
        <span ref={wrapRef} className="relative inline-flex items-center">
            <button
                type="button"
                aria-label={label}
                aria-expanded={open}
                aria-controls={open ? id : undefined}
                onClick={() => setOpen((prev) => !prev)}
                className="inline-flex size-5 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-ink"
            >
                <HelpCircle className="size-3.5" />
            </button>
            {open && (
                <div
                    id={id}
                    role="note"
                    className={`absolute top-full z-40 mt-1.5 w-64 rounded-xl bg-surface p-3 text-left text-[12px] leading-relaxed text-ink-secondary shadow-lg ring-1 ring-line ${
                        align === 'right' ? 'right-0' : 'left-0'
                    }`}
                >
                    <p className="font-semibold text-ink">{title}</p>
                    <p className="mt-1">{body}</p>
                </div>
            )}
        </span>
    );
}
