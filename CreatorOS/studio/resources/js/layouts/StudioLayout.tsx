import { Link, router, usePage } from '@inertiajs/react';
import { Activity, KeyRound, Layers, Loader2, LogOut, Puzzle, Sparkles, UserCog, X } from 'lucide-react';
import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import {
    clearJobCompletion,
    getJobStreamSnapshot,
    resetJobStream,
    subscribeJobStream,
    syncWatchedJob,
} from '../lib/jobStream';
import type { SharedPageProps } from '../types/creatoros';

interface StudioLayoutProps {
    children: ReactNode;
    activeNav?: 'studio' | 'providers' | 'channels' | 'plugins' | 'ops' | 'account';
    toastAction?: { label: string; onClick: () => void } | null;
    localToast?: string | null;
    onClearLocalToast?: () => void;
}

function formatElapsedDuration(totalSeconds: number): string {
    const sec = Math.max(0, Math.floor(totalSeconds));
    if (sec < 60) return `${sec}s`;
    const hours = Math.floor(sec / 3600);
    const minutes = Math.floor((sec % 3600) / 60);
    const seconds = sec % 60;
    if (hours > 0) {
        return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
    }
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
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
    const canEdit = user?.role === 'admin' || user?.role === 'editor';
    const flashStatus = typeof page.flash?.status === 'string' ? page.flash.status : null;
    const flashError = typeof page.flash?.error === 'string' ? page.flash.error : null;
    const flashJobId = typeof page.flash?.active_job_id === 'string' ? page.flash.active_job_id : null;
    const currentActiveJob = page.props.active_jobs?.[0] ?? null;
    const watchedJobId = flashJobId ?? currentActiveJob?.id ?? null;

    const jobStream = useSyncExternalStore(subscribeJobStream, getJobStreamSnapshot, getJobStreamSnapshot);
    const streamedJob = jobStream.job;
    const elapsedSec = jobStream.elapsedSec;

    const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);
    const [jobToast, setJobToast] = useState<{ message: string; isError: boolean; openProviders: boolean } | null>(
        null,
    );
    const [dismissedFlash, setDismissedFlash] = useState<string | null>(null);

    useEffect(() => {
        if (!user) {
            resetJobStream();
            return;
        }
        syncWatchedJob(watchedJobId, currentActiveJob);
    }, [user, watchedJobId, currentActiveJob?.id]);

    useEffect(() => {
        const notice = jobStream.completion;
        if (!notice) return;
        setJobToast({
            message: notice.message,
            isError: notice.status === 'failed',
            openProviders: notice.openProviders,
        });
        clearJobCompletion(notice.id);
        if (activeNav === 'studio') {
            router.reload({
                only: ['topics', 'total_topics', 'selected_detail', 'active_jobs'],
            });
        } else {
            router.reload();
        }
    }, [jobStream.completion, activeNav]);

    const activeFlash = flashError ?? flashStatus;
    const isErrorToast =
        !localToast && (jobToast ? jobToast.isError : Boolean(flashError && flashError !== dismissedFlash));
    const visibleMessage =
        localToast ?? jobToast?.message ?? (activeFlash && activeFlash !== dismissedFlash ? activeFlash : null);
    const effectiveAction =
        toastAction ??
        (jobToast?.openProviders
            ? {
                  label: 'Open AI Keys',
                  onClick: () => {
                      setJobToast(null);
                      router.visit('/providers');
                  },
              }
            : isErrorToast && visibleMessage && /ai keys|provider|api key|model|web research/i.test(visibleMessage)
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
            } else if (jobToast) {
                setJobToast(null);
            } else if (activeFlash) {
                setDismissedFlash(activeFlash);
            }
        }, duration);
        return () => window.clearTimeout(timer);
    }, [visibleMessage, effectiveAction, isErrorToast, localToast, jobToast, activeFlash, onClearLocalToast]);

    const navLink = (href: string, key: StudioLayoutProps['activeNav'], label: string, icon: ReactNode) => {
        const isActive = activeNav === key;
        return (
            <Link
                href={href}
                prefetch
                className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors sm:px-3 ${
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
                <div className="mx-auto flex min-h-[56px] max-w-[1720px] items-center justify-between gap-2 px-3 py-1.5 sm:gap-3 sm:px-5 lg:px-6">
                    <div className="flex min-w-0 items-center gap-3 lg:gap-4">
                        <Link
                            href="/"
                            className="inline-flex shrink-0 items-center gap-2 text-[15px] font-bold tracking-tight text-ink sm:text-[16px]"
                        >
                            <img
                                src="/logo.png"
                                alt=""
                                aria-hidden="true"
                                className="size-7 object-contain sm:size-8"
                            />
                            <span>
                                Creator<span className="font-normal text-muted">OS</span>
                            </span>
                        </Link>

                        {user && (
                            <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary">
                                {navLink('/', 'studio', 'Workbench', <Sparkles className="size-3.5" />)}
                                {navLink('/providers', 'providers', 'AI Keys', <KeyRound className="size-3.5" />)}
                                {navLink('/channels', 'channels', 'Channels', <Layers className="size-3.5" />)}
                                {navLink('/plugins', 'plugins', 'Plugins', <Puzzle className="size-3.5" />)}
                                {navLink('/ops', 'ops', 'Ops & Admin', <Activity className="size-3.5" />)}
                            </nav>
                        )}
                    </div>

                    {user && (
                        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                            <Link
                                href="/account"
                                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[12px] transition-colors sm:gap-2 sm:px-2.5 ${
                                    activeNav === 'account'
                                        ? 'border-forest bg-soft-forest text-forest-dark'
                                        : 'border-line bg-surface-subtle text-ink-secondary hover:border-line-strong hover:text-ink'
                                }`}
                                title="Account & password settings"
                            >
                                <UserCog className="size-3.5 shrink-0 text-forest" />
                                <span className="hidden max-w-[160px] truncate font-medium text-ink sm:inline md:max-w-[200px]">
                                    {user.email}
                                </span>
                                <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted">
                                    {user.role}
                                </span>
                            </Link>

                            <Link
                                href="/logout"
                                method="post"
                                as="button"
                                aria-label="Sign out"
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-transparent px-2 py-1.5 text-[13px] font-medium text-muted transition-colors hover:border-line hover:bg-surface-subtle hover:text-ink sm:px-2.5"
                            >
                                <LogOut className="size-3.5" />
                                <span className="hidden sm:inline">Sign out</span>
                            </Link>
                        </div>
                    )}
                </div>

                {user && (
                    <nav
                        className="slim-scroll flex items-center gap-1 overflow-x-auto border-t border-line px-3 py-1.5 sm:px-5 lg:hidden"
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

            <main className="mx-auto max-w-[1720px] px-3 py-4 sm:px-5 lg:px-6 lg:py-5">
                {streamedJob && (
                    <div
                        role="status"
                        aria-live="polite"
                        className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo/30 bg-soft-indigo px-4 py-3 text-indigo"
                    >
                        <div className="flex min-w-0 flex-wrap items-center gap-2.5 text-[13px] font-medium">
                            <Loader2 className="size-4 shrink-0 animate-spin" />
                            <span>
                                {streamedJob.cancel_requested || cancellingJobId === streamedJob.id
                                    ? 'Cancelling'
                                    : 'Running'}{' '}
                                <code className="font-mono font-semibold">{streamedJob.job_type}</code>
                                {streamedJob.provider_name ? ` via ${streamedJob.provider_name}` : ''} ·{' '}
                                <span className="font-mono">
                                    {streamedJob.cancel_requested || cancellingJobId === streamedJob.id
                                        ? 'cancelling'
                                        : streamedJob.status}
                                </span>
                                {streamedJob.attempts > 0 && streamedJob.max_attempts > 1 && (
                                    <span className="ml-1.5 font-mono text-[11px] opacity-80">
                                        attempt {streamedJob.attempts}/{streamedJob.max_attempts}
                                    </span>
                                )}
                            </span>
                            {typeof streamedJob.payload?._progress === 'string' &&
                                streamedJob.payload._progress.trim() !== '' && (
                                    <span className="rounded bg-white/70 px-2 py-0.5 text-[12px] font-medium">
                                        {streamedJob.payload._progress}
                                    </span>
                                )}
                            <span className="rounded bg-white/70 px-2 py-0.5 font-mono text-[11px] tabular-nums">
                                {formatElapsedDuration(elapsedSec)}
                            </span>
                            {streamedJob.status === 'queued' &&
                                streamedJob.attempts > 0 &&
                                streamedJob.error_message && (
                                    <span
                                        className="max-w-md truncate text-[11px] opacity-85"
                                        title={streamedJob.error_message}
                                    >
                                        Retrying after: {streamedJob.error_message}
                                    </span>
                                )}
                        </div>
                        {canEdit && (
                            <button
                                type="button"
                                disabled={streamedJob.cancel_requested || cancellingJobId === streamedJob.id}
                                onClick={() => {
                                    setCancellingJobId(streamedJob.id);
                                    router.post(
                                        `/jobs/${streamedJob.id}/cancel`,
                                        {},
                                        {
                                            preserveScroll: true,
                                            onFinish: () => setCancellingJobId(null),
                                        },
                                    );
                                }}
                                className="rounded-lg border border-indigo/30 bg-white px-3 py-1.5 text-[12px] font-semibold text-indigo hover:bg-indigo hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {streamedJob.cancel_requested || cancellingJobId === streamedJob.id
                                    ? 'Cancelling…'
                                    : 'Cancel job'}
                            </button>
                        )}
                    </div>
                )}

                {children}
            </main>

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
                            } else if (jobToast) {
                                setJobToast(null);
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
