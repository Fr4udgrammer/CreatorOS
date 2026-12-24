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
import { formatJobType, formatRoleLabel } from '../lib/labels';
import type { SharedPageProps } from '../types/creatoros';

export type LocalToastValue = string | { message: string; isError?: boolean } | null;

interface StudioLayoutProps {
    children: ReactNode;
    activeNav?: 'studio' | 'providers' | 'channels' | 'plugins' | 'ops' | 'account';
    toastAction?: { label: string; onClick: () => void } | null;
    localToast?: LocalToastValue;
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
    const activeJobs = page.props.active_jobs ?? [];
    const currentActiveJob = activeJobs[0] ?? null;
    const extraQueuedCount = Math.max(0, activeJobs.length - 1);
    const watchedJobId = flashJobId ?? currentActiveJob?.id ?? null;

    const jobStream = useSyncExternalStore(subscribeJobStream, getJobStreamSnapshot, getJobStreamSnapshot);
    const streamedJob = jobStream.job;
    const elapsedSec = jobStream.elapsedSec;

    const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);
    const [jobToast, setJobToast] = useState<{
        message: string;
        isError: boolean;
        openProviders: boolean;
        topicHref: string | null;
    } | null>(null);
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
        const topicHref =
            activeNav !== 'studio'
                ? notice.entityType === 'topic' && notice.entityId
                    ? `/?topic=${encodeURIComponent(notice.entityId)}`
                    : '/'
                : null;
        setJobToast({
            message: notice.message,
            isError: notice.status === 'failed',
            openProviders: notice.openProviders,
            topicHref,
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

    const normalizedLocalToast =
        typeof localToast === 'string' ? { message: localToast, isError: false } : (localToast ?? null);

    const activeFlash = flashError ?? flashStatus;
    const isErrorToast = normalizedLocalToast
        ? Boolean(normalizedLocalToast.isError)
        : jobToast
          ? jobToast.isError
          : Boolean(flashError && flashError !== dismissedFlash);
    const visibleMessage =
        normalizedLocalToast?.message ??
        jobToast?.message ??
        (activeFlash && activeFlash !== dismissedFlash ? activeFlash : null);

    const effectiveAction =
        toastAction ??
        (jobToast?.openProviders && activeNav !== 'providers'
            ? {
                  label: 'Open AI Keys',
                  onClick: () => {
                      setJobToast(null);
                      router.visit('/providers');
                  },
              }
            : jobToast?.topicHref && !jobToast.isError
              ? {
                    label: 'Open Workbench',
                    onClick: () => {
                        const target = jobToast.topicHref!;
                        setJobToast(null);
                        router.visit(target);
                    },
                }
              : activeNav !== 'providers' &&
                  isErrorToast &&
                  visibleMessage &&
                  /ai keys|provider|api key|model|web research/i.test(visibleMessage)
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
        if (!visibleMessage || isErrorToast) return;
        const duration = effectiveAction ? 10000 : 5500;
        const timer = window.setTimeout(() => {
            if (normalizedLocalToast && onClearLocalToast) {
                onClearLocalToast();
            } else if (jobToast) {
                setJobToast(null);
            } else if (activeFlash) {
                setDismissedFlash(activeFlash);
            }
        }, duration);
        return () => window.clearTimeout(timer);
    }, [visibleMessage, effectiveAction, isErrorToast, normalizedLocalToast, jobToast, activeFlash, onClearLocalToast]);

    const navLink = (href: string, key: StudioLayoutProps['activeNav'], label: string, icon: ReactNode) => {
        const isActive = activeNav === key;
        return (
            <Link
                href={href}
                prefetch
                aria-current={isActive ? 'page' : undefined}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-[13px] font-medium transition-colors sm:px-3 max-sm:min-h-10 ${
                    isActive
                        ? 'border-forest/25 bg-soft-forest font-semibold text-forest-dark'
                        : 'border-transparent text-ink-secondary hover:bg-surface-subtle hover:text-ink'
                }`}
            >
                {icon}
                <span>{label}</span>
            </Link>
        );
    };

    return (
        <div className="min-h-screen bg-canvas text-ink">
            <a
                href="#main-content"
                className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-forest focus:px-3.5 focus:py-2 focus:text-[13px] focus:font-semibold focus:text-white focus:shadow-lg"
            >
                Skip to main content
            </a>

            <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur-xs">
                <div className="mx-auto flex max-w-[1720px] flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-5 lg:flex-nowrap lg:gap-4 lg:px-6">
                    <Link
                        href="/"
                        className="inline-flex shrink-0 items-center gap-2 text-[15px] font-bold tracking-tight text-ink sm:text-[16px]"
                    >
                        <img src="/logo.png" alt="" aria-hidden="true" className="size-7 object-contain sm:size-8" />
                        <span>
                            Creator<span className="font-normal text-muted">OS</span>
                        </span>
                    </Link>

                    {user && (
                        <nav
                            aria-label="Workspace navigation"
                            className="slim-scroll order-3 flex w-full items-center gap-1 overflow-x-auto border-t border-line pt-2 lg:order-2 lg:w-auto lg:flex-1 lg:border-t-0 lg:pt-0"
                        >
                            <div className="flex items-center gap-1">
                                {navLink('/', 'studio', 'Workbench', <Sparkles className="size-3.5" />)}
                                {navLink('/channels', 'channels', 'Channels', <Layers className="size-3.5" />)}
                            </div>

                            <span aria-hidden="true" className="mx-1.5 h-5 w-px shrink-0 bg-line" />

                            <div className="flex items-center gap-1">
                                <span className="hidden pr-1 text-[11px] font-medium text-muted xl:inline">
                                    Settings:
                                </span>
                                {navLink('/providers', 'providers', 'AI Keys', <KeyRound className="size-3.5" />)}
                                {navLink('/plugins', 'plugins', 'Plugins', <Puzzle className="size-3.5" />)}
                                {navLink('/ops', 'ops', 'Ops & Admin', <Activity className="size-3.5" />)}
                            </div>
                        </nav>
                    )}

                    {user && (
                        <div className="order-2 flex shrink-0 items-center gap-1.5 sm:gap-2 lg:order-3">
                            <Link
                                href="/account"
                                aria-current={activeNav === 'account' ? 'page' : undefined}
                                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[12px] transition-colors sm:gap-2 sm:px-2.5 max-sm:min-h-10 ${
                                    activeNav === 'account'
                                        ? 'border-forest/30 bg-soft-forest text-forest-dark'
                                        : 'border-line bg-surface-subtle text-ink-secondary hover:border-line-strong hover:text-ink'
                                }`}
                                title="Account & password settings"
                            >
                                <UserCog className="size-3.5 shrink-0 text-forest" />
                                <span className="hidden max-w-[160px] truncate font-medium text-ink sm:inline md:max-w-[200px]">
                                    {user.email}
                                </span>
                                <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-secondary">
                                    {formatRoleLabel(user.role)}
                                </span>
                            </Link>

                            <Link
                                href="/logout"
                                method="post"
                                as="button"
                                aria-label="Sign out"
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-transparent px-2 py-1.5 text-[13px] font-medium text-muted transition-colors hover:border-line hover:bg-surface-subtle hover:text-ink sm:px-2.5 max-sm:min-h-10 max-sm:min-w-10 max-sm:justify-center"
                            >
                                <LogOut className="size-3.5" />
                                <span className="hidden sm:inline">Sign out</span>
                            </Link>
                        </div>
                    )}
                </div>
            </header>

            <main id="main-content" className="mx-auto max-w-[1720px] px-3 py-4 sm:px-5 lg:px-6 lg:py-5">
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
                                    : streamedJob.status === 'queued'
                                      ? 'Queued:'
                                      : 'Running:'}{' '}
                                <strong className="font-semibold">{formatJobType(streamedJob.job_type)}</strong>
                                {streamedJob.provider_name ? ` (${streamedJob.provider_name})` : ''}
                                {streamedJob.attempts > 0 && streamedJob.max_attempts > 1 && (
                                    <span className="ml-1.5 font-mono text-[11px] text-indigo/85">
                                        attempt {streamedJob.attempts}/{streamedJob.max_attempts}
                                    </span>
                                )}
                            </span>
                            {typeof streamedJob.payload?._progress === 'string' &&
                                streamedJob.payload._progress.trim() !== '' && (
                                    <span className="rounded bg-white/80 px-2 py-0.5 text-[12px] font-medium">
                                        {streamedJob.payload._progress}
                                    </span>
                                )}
                            <span className="rounded bg-white/80 px-2 py-0.5 font-mono text-[11px] tabular-nums">
                                {formatElapsedDuration(elapsedSec)}
                            </span>
                            {extraQueuedCount > 0 && (
                                <Link
                                    href="/ops"
                                    className="rounded-full border border-indigo/25 bg-white/80 px-2.5 py-0.5 text-[11px] font-semibold text-indigo hover:bg-white"
                                >
                                    +{extraQueuedCount} more in queue
                                </Link>
                            )}
                            {streamedJob.status === 'queued' &&
                                streamedJob.attempts > 0 &&
                                streamedJob.error_message && (
                                    <span className="max-w-md truncate text-[12px]" title={streamedJob.error_message}>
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
                                className="min-h-9 rounded-lg border border-indigo/30 bg-white px-3 py-1.5 text-[12px] font-semibold text-indigo hover:bg-indigo hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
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
                    aria-live={isErrorToast ? 'assertive' : 'polite'}
                    className={`fixed inset-x-4 bottom-4 z-50 flex items-center gap-3 rounded-xl border px-4 py-3 text-[13px] text-white shadow-lg sm:inset-x-auto sm:right-5 sm:bottom-5 sm:max-w-md ${
                        isErrorToast ? 'border-crimson/50 bg-crimson' : 'border-ink/15 bg-ink'
                    }`}
                >
                    <span className="min-w-0 flex-1 break-words">{visibleMessage}</span>
                    {effectiveAction && (
                        <button
                            type="button"
                            onClick={effectiveAction.onClick}
                            className="shrink-0 rounded-md bg-white/15 px-2.5 py-1.5 text-[12px] font-semibold text-white hover:bg-white/25"
                        >
                            {effectiveAction.label}
                        </button>
                    )}
                    <button
                        type="button"
                        aria-label="Dismiss notification"
                        onClick={() => {
                            if (normalizedLocalToast && onClearLocalToast) {
                                onClearLocalToast();
                            } else if (jobToast) {
                                setJobToast(null);
                            } else if (activeFlash) {
                                setDismissedFlash(activeFlash);
                            }
                        }}
                        className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-white/80 hover:bg-white/10 hover:text-white"
                    >
                        <X className="size-4" />
                    </button>
                </div>
            )}
        </div>
    );
}
