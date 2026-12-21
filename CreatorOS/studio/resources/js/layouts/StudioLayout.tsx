import { Link, router, usePage } from '@inertiajs/react';
import { Activity, KeyRound, Layers, LogOut, Puzzle, Sparkles, UserCog, X } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import type { SharedPageProps } from '../types/creatoros';

interface StudioLayoutProps {
    children: ReactNode;
    activeNav?: 'studio' | 'providers' | 'channels' | 'plugins' | 'ops' | 'account';
    toastAction?: { label: string; onClick: () => void } | null;
    localToast?: string | null;
    onClearLocalToast?: () => void;
}

export default function StudioLayout({
    children,
    activeNav = 'studio',
    toastAction,
    localToast,
    onClearLocalToast,
}: StudioLayoutProps) {
    const page = usePage<SharedPageProps>();
    const user = page.props.auth?.user;
    const flashStatus = typeof page.flash?.status === 'string' ? page.flash.status : null;
    const flashError = typeof page.flash?.error === 'string' ? page.flash.error : null;
    const [dismissedFlash, setDismissedFlash] = useState<string | null>(null);

    const activeFlash = flashError ?? flashStatus;
    const isErrorToast = !localToast && Boolean(flashError && flashError !== dismissedFlash);
    const visibleMessage = localToast ?? (activeFlash && activeFlash !== dismissedFlash ? activeFlash : null);
    const effectiveAction =
        toastAction ??
        (isErrorToast && visibleMessage && /ai keys|provider|api key|model|web research/i.test(visibleMessage)
            ? {
                  label: 'Open AI Keys',
                  onClick: () => {
                      setDismissedFlash(activeFlash);
                      router.visit('/providers');
                  },
              }
            : null);

    useEffect(() => {
        if (activeFlash && activeFlash !== dismissedFlash) {
            setDismissedFlash(null);
        }
    }, [activeFlash]);

    useEffect(() => {
        if (!visibleMessage) return;
        const duration = effectiveAction || isErrorToast ? 12000 : 5500;
        const timer = window.setTimeout(() => {
            if (localToast && onClearLocalToast) {
                onClearLocalToast();
            } else if (activeFlash) {
                setDismissedFlash(activeFlash);
            }
        }, duration);
        return () => window.clearTimeout(timer);
    }, [visibleMessage, effectiveAction, isErrorToast, localToast, activeFlash, onClearLocalToast]);

    const navLink = (href: string, key: StudioLayoutProps['activeNav'], label: string, icon: ReactNode) => {
        const isActive = activeNav === key;
        return (
            <Link
                href={href}
                prefetch
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors ${
                    isActive
                        ? 'bg-surface-muted text-ink ring-1 ring-line-strong'
                        : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
                }`}
            >
                {icon}
                <span>{label}</span>
            </Link>
        );
    };

    return (
        <div className="min-h-screen bg-canvas text-ink">
            <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur-xs">
                <div className="mx-auto flex min-h-[58px] max-w-[1480px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
                    <div className="flex items-center gap-4">
                        <Link
                            href="/"
                            className="inline-flex items-center gap-2.5 text-[16px] font-bold tracking-tight text-ink"
                        >
                            <img src="/logo.png" alt="" aria-hidden="true" className="size-8 object-contain" />
                            <span>
                                Creator<span className="font-normal text-muted">OS</span>
                            </span>
                            <span className="rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-medium text-ink-secondary">
                                Studio · Go
                            </span>
                        </Link>

                        {user && (
                            <nav className="hidden items-center gap-1 md:flex" aria-label="Primary">
                                {navLink('/', 'studio', 'Workbench', <Sparkles className="size-3.5" />)}
                                {navLink('/providers', 'providers', 'AI Keys', <KeyRound className="size-3.5" />)}
                                {navLink('/channels', 'channels', 'Channels', <Layers className="size-3.5" />)}
                                {navLink('/plugins', 'plugins', 'Plugins', <Puzzle className="size-3.5" />)}
                                {navLink('/ops', 'ops', 'Ops & Admin', <Activity className="size-3.5" />)}
                            </nav>
                        )}
                    </div>

                    {user && (
                        <div className="flex items-center gap-2">
                            <Link
                                href="/account"
                                className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] transition-colors ${
                                    activeNav === 'account'
                                        ? 'border-forest bg-soft-forest text-forest-dark'
                                        : 'border-line bg-surface-subtle text-ink-secondary hover:border-line-strong hover:text-ink'
                                }`}
                                title="Account & password settings"
                            >
                                <UserCog className="size-3.5 text-forest" />
                                <span className="max-w-[180px] truncate font-medium text-ink">{user.email}</span>
                                <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted">
                                    {user.role}
                                </span>
                            </Link>

                            <Link
                                href="/logout"
                                method="post"
                                as="button"
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-transparent px-2.5 py-1.5 text-[13px] font-medium text-muted transition-colors hover:border-line hover:bg-surface-subtle hover:text-ink"
                            >
                                <LogOut className="size-3.5" />
                                <span className="hidden sm:inline">Sign out</span>
                            </Link>
                        </div>
                    )}
                </div>

                {user && (
                    <nav
                        className="flex items-center gap-1 overflow-x-auto border-t border-line px-4 py-1.5 md:hidden"
                        aria-label="Mobile"
                    >
                        {navLink('/', 'studio', 'Workbench', <Sparkles className="size-3.5" />)}
                        {navLink('/providers', 'providers', 'AI Keys', <KeyRound className="size-3.5" />)}
                        {navLink('/channels', 'channels', 'Channels', <Layers className="size-3.5" />)}
                        {navLink('/plugins', 'plugins', 'Plugins', <Puzzle className="size-3.5" />)}
                        {navLink('/ops', 'ops', 'Ops & Admin', <Activity className="size-3.5" />)}
                    </nav>
                )}
            </header>

            <main className="mx-auto max-w-[1480px] px-4 py-5 sm:px-6">{children}</main>

            {visibleMessage && (
                <div
                    role={isErrorToast ? 'alert' : 'status'}
                    aria-live="polite"
                    className={`fixed right-5 bottom-5 z-50 flex max-w-md items-center gap-3 rounded-xl border px-4 py-3 text-[13px] text-white shadow-lg ${
                        isErrorToast ? 'border-crimson/50 bg-crimson' : 'border-ink/15 bg-ink'
                    }`}
                >
                    <span className="min-w-0 flex-1 break-words">{visibleMessage}</span>
                    {effectiveAction && (
                        <button
                            type="button"
                            onClick={effectiveAction.onClick}
                            className="rounded-md bg-white/15 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-white/25"
                        >
                            {effectiveAction.label}
                        </button>
                    )}
                    <button
                        type="button"
                        aria-label="Dismiss notification"
                        onClick={() => {
                            if (localToast && onClearLocalToast) {
                                onClearLocalToast();
                            } else if (activeFlash) {
                                setDismissedFlash(activeFlash);
                            }
                        }}
                        className="rounded p-0.5 text-white/70 hover:text-white"
                    >
                        <X className="size-4" />
                    </button>
                </div>
            )}
        </div>
    );
}
