import { AlertTriangle, Loader2, ShieldAlert, X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';

export interface ConfirmDialogProps {
    open: boolean;
    title: string;
    description: string;
    details?: ReactNode;
    confirmLabel: string;
    cancelLabel?: string;
    tone?: 'danger' | 'warning' | 'primary';
    loading?: boolean;
    confirmDisabled?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
}

export function ConfirmDialog({
    open,
    title,
    description,
    details,
    confirmLabel,
    cancelLabel = 'Cancel',
    tone = 'danger',
    loading = false,
    confirmDisabled = false,
    onConfirm,
    onCancel,
}: ConfirmDialogProps) {
    const titleId = useId();
    const descId = useId();
    const dialogRef = useRef<HTMLDivElement | null>(null);
    const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (!open) return;
        previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const frame = window.requestAnimationFrame(() => cancelBtnRef.current?.focus());

        function getFocusable(): HTMLElement[] {
            if (!dialogRef.current) return [];
            const nodes = dialogRef.current.querySelectorAll<HTMLElement>(
                'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            );
            return Array.from(nodes).filter((el) => el.offsetParent !== null);
        }

        function onKeyDown(e: KeyboardEvent) {
            if (e.key === 'Escape' && !loading) {
                e.preventDefault();
                e.stopPropagation();
                onCancel();
                return;
            }
            if (e.key === 'Tab') {
                const focusable = getFocusable();
                if (focusable.length === 0) return;
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                const active = document.activeElement;
                if (e.shiftKey) {
                    if (active === first || !dialogRef.current?.contains(active)) {
                        e.preventDefault();
                        last.focus();
                    }
                } else if (active === last || !dialogRef.current?.contains(active)) {
                    e.preventDefault();
                    first.focus();
                }
            }
        }
        window.addEventListener('keydown', onKeyDown, true);
        return () => {
            window.cancelAnimationFrame(frame);
            document.body.style.overflow = previousOverflow;
            window.removeEventListener('keydown', onKeyDown, true);
            const prev = previousFocusRef.current;
            if (prev && prev.isConnected) {
                prev.focus();
            }
        };
    }, [open, loading, onCancel]);

    if (!open) return null;

    const iconWrapClass =
        tone === 'danger'
            ? 'bg-soft-crimson text-crimson'
            : tone === 'warning'
              ? 'bg-soft-amber text-amber'
              : 'bg-soft-forest text-forest-dark';

    const confirmBtnClass =
        tone === 'danger'
            ? 'bg-crimson text-white hover:opacity-90'
            : tone === 'warning'
              ? 'bg-amber text-white hover:opacity-90'
              : 'bg-forest text-white hover:bg-forest-dark';

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[1px]"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget && !loading) {
                    onCancel();
                }
            }}
        >
            <div
                ref={dialogRef}
                role="alertdialog"
                aria-modal="true"
                aria-labelledby={titleId}
                aria-describedby={descId}
                className="w-full max-w-md rounded-2xl bg-surface p-5 shadow-xl ring-1 ring-line"
            >
                <div className="flex items-start gap-3">
                    <div
                        className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl ${iconWrapClass}`}
                    >
                        {tone === 'danger' ? (
                            <ShieldAlert className="size-4.5" />
                        ) : (
                            <AlertTriangle className="size-4.5" />
                        )}
                    </div>
                    <div className="min-w-0 flex-1">
                        <h2 id={titleId} className="text-[16px] font-bold tracking-tight text-ink">
                            {title}
                        </h2>
                        <p id={descId} className="mt-1 text-[13px] leading-relaxed text-ink-secondary">
                            {description}
                        </p>
                    </div>
                    <button
                        type="button"
                        disabled={loading}
                        onClick={onCancel}
                        aria-label="Close confirmation dialog"
                        className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-ink disabled:opacity-50"
                    >
                        <X className="size-4" />
                    </button>
                </div>

                {details && <div className="mt-3.5">{details}</div>}

                <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
                    <button
                        ref={cancelBtnRef}
                        type="button"
                        disabled={loading}
                        onClick={onCancel}
                        className="inline-flex min-h-10 items-center justify-center rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-[13px] font-semibold text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
                    >
                        {cancelLabel}
                    </button>
                    <button
                        type="button"
                        disabled={loading || confirmDisabled}
                        onClick={onConfirm}
                        className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${confirmBtnClass}`}
                    >
                        {loading && <Loader2 className="size-3.5 animate-spin" />}
                        <span>{confirmLabel}</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
