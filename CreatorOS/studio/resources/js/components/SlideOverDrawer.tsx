import { X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';

interface SlideOverDrawerProps {
    open: boolean;
    title: string;
    subtitle?: string;
    onClose: () => void;
    children: ReactNode;
    widthClass?: string;
}

export function SlideOverDrawer({
    open,
    title,
    subtitle,
    onClose,
    children,
    widthClass = 'max-w-lg',
}: SlideOverDrawerProps) {
    const titleId = useId();
    const closeRef = useRef<HTMLButtonElement | null>(null);

    useEffect(() => {
        if (!open) return;
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const frame = window.requestAnimationFrame(() => closeRef.current?.focus());

        function onKeyDown(e: KeyboardEvent) {
            if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
            }
        }
        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.cancelAnimationFrame(frame);
            document.body.style.overflow = prevOverflow;
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [open, onClose]);

    if (!open) return null;

    return (
        <div
            className="fixed inset-0 z-50 flex justify-end bg-ink/40 backdrop-blur-[1px]"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className={`flex h-full w-full ${widthClass} flex-col bg-surface shadow-2xl ring-1 ring-line`}
            >
                <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
                    <div className="min-w-0">
                        <h2 id={titleId} className="text-[16px] font-bold tracking-tight text-ink">
                            {title}
                        </h2>
                        {subtitle && <p className="mt-0.5 text-[12px] text-muted">{subtitle}</p>}
                    </div>
                    <button
                        ref={closeRef}
                        type="button"
                        onClick={onClose}
                        aria-label={`Close ${title}`}
                        className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-ink"
                    >
                        <X className="size-4" />
                    </button>
                </div>
                <div className="slim-scroll min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
            </div>
        </div>
    );
}
