import { Head, Link, router, useForm, usePage } from '@inertiajs/react';
import {
    Archive,
    ArrowLeft,
    BookOpen,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    ExternalLink,
    FileText,
    Flag,
    Loader2,
    RotateCcw,
    Search,
    Sparkles,
    XCircle,
} from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ProductionPanel } from '../../components/ProductionPanel';
import { ScriptPanel } from '../../components/ScriptPanel';
import { StatusChip } from '../../components/StatusChip';
import { TrendingIdeasPicker } from '../../components/TrendingIdeasPicker';
import StudioLayout from '../../layouts/StudioLayout';
import { csrfHeaders } from '../../lib/csrf';
import type {
    Channel,
    CreatorJob,
    PublicAIProvider,
    PublicPlugin,
    PublicYouTubeBinding,
    SharedPageProps,
    Topic,
    TopicDetail,
} from '../../types/creatoros';

interface Props {
    channels: Channel[];
    providers: PublicAIProvider[];
    plugins?: PublicPlugin[];
    youtube_binding?: PublicYouTubeBinding | null;
    env_fallback_configured: boolean;
    topics: Topic[];
    total_topics: number;
    selected_channel_id: string;
    selected_detail: TopicDetail | null;
    active_jobs: CreatorJob[];
    filters: {
        view: 'active' | 'archived' | 'all';
        stage: string;
        q: string;
        sort: 'newest' | 'score_desc';
        page: number;
    };
}

const STEP_NAMES = ['Ideas', 'Research', 'Script', 'Review', 'Production'];

export default function StudioIndex({
    channels,
    providers,
    plugins = [],
    youtube_binding = null,
    env_fallback_configured,
    topics,
    total_topics,
    selected_channel_id,
    selected_detail,
    active_jobs,
    filters,
}: Props) {
    const page = usePage<SharedPageProps>();
    const user = page.props.auth.user;
    const canEdit = user?.role === 'admin' || user?.role === 'editor';
    const canReview = user?.role === 'admin' || user?.role === 'editor' || user?.role === 'reviewer';

    const activeChannel = channels.find((c) => c.id === selected_channel_id) ?? channels[0];
    const [selectedProviderId, setSelectedProviderId] = useState<string>('');
    const selectedProvider = providers.find((p) => p.id === selectedProviderId) ?? null;
    const [providerPing, setProviderPing] = useState<{
        id: string;
        ok: boolean;
        text: string;
    } | null>(null);
    const [testingProvider, setTestingProvider] = useState(false);

    const [searchText, setSearchText] = useState(filters.q);
    const [batchMode, setBatchMode] = useState(false);
    const [selectedBatch, setSelectedBatch] = useState<Set<string>>(new Set());
    const [localToast, setLocalToast] = useState<string | null>(null);
    const [toastAction, setToastAction] = useState<{ label: string; onClick: () => void } | null>(null);

    const flashJobId = typeof page.flash?.active_job_id === 'string' ? page.flash.active_job_id : null;
    const currentActiveJob = active_jobs[0] ?? null;
    const watchedJobId = flashJobId ?? currentActiveJob?.id ?? null;

    const [streamedJob, setStreamedJob] = useState<CreatorJob | null>(currentActiveJob);
    const [elapsedSec, setElapsedSec] = useState(0);
    const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);
    const [ytIngestUrl, setYtIngestUrl] = useState('');
    const [workbenchTab, setWorkbenchTab] = useState<'all' | 'research' | 'script' | 'production'>('all');
    const [showGenerator, setShowGenerator] = useState(false);
    const [showFullResearch, setShowFullResearch] = useState(false);
    const searchTimerRef = useRef<number | null>(null);

    const genForm = useForm({
        channel_id: selected_channel_id,
        niche: activeChannel?.niche ?? '',
        audience: activeChannel?.audience ?? 'Curious English-speaking adults',
        count: 5,
        provider_config_id: selectedProviderId || null,
    });

    useEffect(() => {
        if (activeChannel) {
            genForm.setData((prev) => ({
                ...prev,
                channel_id: activeChannel.id,
                niche: prev.channel_id === activeChannel.id && prev.niche ? prev.niche : activeChannel.niche,
                audience:
                    prev.channel_id === activeChannel.id && prev.audience ? prev.audience : activeChannel.audience,
            }));
        }
    }, [activeChannel?.id]);

    useEffect(() => {
        genForm.setData('provider_config_id', selectedProviderId || null);
    }, [selectedProviderId]);

    useEffect(() => {
        setSelectedBatch(new Set());
    }, [selected_channel_id, filters.view]);

    useEffect(() => {
        setShowFullResearch(false);
        setWorkbenchTab('all');
    }, [selected_detail?.topic?.id]);

    // Real-time Server-Sent Events stream for active AI jobs
    useEffect(() => {
        if (!watchedJobId) {
            setStreamedJob(null);
            return;
        }
        const es = new EventSource(`/jobs/${watchedJobId}/stream`);
        setElapsedSec(0);
        const timer = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);

        es.addEventListener('job', (event) => {
            try {
                const job: CreatorJob = JSON.parse((event as MessageEvent).data);
                setStreamedJob(job);
                if (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') {
                    es.close();
                    window.clearInterval(timer);
                    if (job.status === 'succeeded') {
                        setLocalToast('AI job completed.');
                        setToastAction(null);
                    } else if (job.status === 'failed') {
                        const errMsg = job.error_message || 'AI job failed.';
                        setLocalToast(errMsg);
                        if (/quota|rate limit|api key|provider|ai keys/i.test(errMsg)) {
                            setToastAction({
                                label: 'Open AI Keys',
                                onClick: () => {
                                    setLocalToast(null);
                                    setToastAction(null);
                                    router.visit('/providers');
                                },
                            });
                        } else {
                            setToastAction(null);
                        }
                    } else {
                        setLocalToast('AI job cancelled.');
                        setToastAction(null);
                    }
                    setStreamedJob(null);
                    router.reload({
                        only: ['topics', 'total_topics', 'selected_detail', 'active_jobs'],
                    });
                }
            } catch {
                // Ignore malformed keepalive frames
            }
        });

        es.onerror = () => {
            es.close();
            window.clearInterval(timer);
        };

        return () => {
            es.close();
            window.clearInterval(timer);
        };
    }, [watchedJobId]);

    function visitFilters(patch: Record<string, string | number | undefined>) {
        const next: Record<string, string> = {
            channel: selected_channel_id,
            view: filters.view,
            stage: filters.stage,
            q: searchText,
            sort: filters.sort,
            page: String(filters.page),
        };
        if (selected_detail?.topic?.id) {
            next.topic = selected_detail.topic.id;
        }
        for (const [k, v] of Object.entries(patch)) {
            if (v === undefined || v === '') {
                delete next[k];
            } else {
                next[k] = String(v);
            }
        }
        if (next.view === 'archived') {
            next.stage = 'all';
        }
        router.get('/', next, { preserveState: true, preserveScroll: true });
    }

    function handleSearchChange(val: string) {
        setSearchText(val);
        if (searchTimerRef.current) {
            window.clearTimeout(searchTimerRef.current);
        }
        searchTimerRef.current = window.setTimeout(() => {
            visitFilters({ q: val.trim(), page: 1 });
        }, 280);
    }

    function handleGenerate(e: FormEvent) {
        e.preventDefault();
        genForm.post('/topics/generate', { preserveScroll: true });
    }

    function handleArchiveWithUndo(topic: Topic) {
        const isArchived = topic.status === 'archived';
        router.post(
            `/topics/${topic.id}/${isArchived ? 'restore' : 'archive'}`,
            {},
            {
                preserveScroll: true,
                onSuccess: () => {
                    if (!isArchived) {
                        setLocalToast(`Archived "${topic.title}".`);
                        setToastAction({
                            label: 'Undo',
                            onClick: () => {
                                router.post(`/topics/${topic.id}/restore`, {}, { preserveScroll: true });
                                setLocalToast(null);
                                setToastAction(null);
                            },
                        });
                    }
                },
            },
        );
    }

    function handleBatch(action: 'archive' | 'restore') {
        if (selectedBatch.size === 0) return;
        router.post(
            '/topics/batch',
            { action, topic_ids: Array.from(selectedBatch) },
            {
                preserveScroll: true,
                onSuccess: () => {
                    setSelectedBatch(new Set());
                    setBatchMode(false);
                },
            },
        );
    }

    const activeStep = useMemo(() => {
        if (!selected_detail) return 1;
        const latestScript = selected_detail.scripts[0];
        const hasProject = selected_detail.production_projects.length > 0;
        if (hasProject || latestScript?.status === 'approved') return 5;
        if (latestScript) return 4;
        if (selected_detail.research_brief) return 3;
        return 2;
    }, [selected_detail]);

    const hasAnyProvider = providers.some((p) => p.is_active) || env_fallback_configured;
    const approvedScript = selected_detail?.scripts.find((s) => s.status === 'approved');
    const currentProject = selected_detail?.production_projects[0];
    const isProductionActive = Boolean(currentProject || approvedScript);

    return (
        <StudioLayout
            activeNav="studio"
            localToast={localToast}
            toastAction={toastAction}
            onClearLocalToast={() => {
                setLocalToast(null);
                setToastAction(null);
            }}
        >
            <Head title="Workbench — CreatorOS Studio" />

            {/* Pipeline Stepper */}
            <section className="mb-4 flex flex-col gap-3 rounded-2xl border border-line bg-surface px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                    <h1 className="text-[16px] font-bold tracking-tight text-ink sm:text-[17px]">
                        Idea to production plan
                    </h1>
                    <p className="text-[12px] text-muted">
                        Human-gated editorial pipeline · Web citations &amp; asset licenses verified before render
                    </p>
                </div>

                <ol className="slim-scroll flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:pb-0" aria-label="Workflow stages">
                    {STEP_NAMES.map((name, idx) => {
                        const stepNum = idx + 1;
                        const active = stepNum === activeStep;
                        const done = stepNum < activeStep;
                        const targetTab =
                            stepNum === 2
                                ? 'research'
                                : stepNum === 3 || stepNum === 4
                                  ? 'script'
                                  : stepNum === 5
                                    ? 'production'
                                    : null;
                        const clickable = Boolean(selected_detail && targetTab);
                        return (
                            <li key={name} className="shrink-0">
                                <button
                                    type="button"
                                    disabled={!clickable}
                                    onClick={() => {
                                        if (targetTab) {
                                            setWorkbenchTab(targetTab);
                                            document
                                                .getElementById('detailPanel')
                                                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                                        }
                                    }}
                                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors disabled:cursor-default ${
                                        active
                                            ? 'border-forest bg-soft-forest font-semibold text-forest-dark'
                                            : done
                                              ? 'border-line bg-surface-subtle text-ink hover:border-line-strong'
                                              : 'border-transparent bg-surface-muted/60 text-muted hover:text-ink'
                                    }`}
                                >
                                    <span className="font-mono text-[10px]">0{stepNum}</span>
                                    <span>{name}</span>
                                </button>
                            </li>
                        );
                    })}
                </ol>
            </section>

            {/* Live AI Progress Banner (SSE) */}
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
                            {elapsedSec}s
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

            <div className="grid items-start gap-4 lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[264px_310px_minmax(0,1fr)] xl:gap-5 2xl:grid-cols-[280px_348px_minmax(0,1fr)]">
                {/* Left Sidebar: Channel + Provider + Topic Generator (grouped cleanly with Topics on lg) */}
                <div
                    className={`min-w-0 space-y-4 lg:sticky lg:top-[72px] lg:max-h-[calc(100vh-88px)] lg:overflow-y-auto lg:pr-1 xl:contents slim-scroll ${
                        selected_detail ? 'hidden lg:block' : 'block'
                    }`}
                >
                <aside className="min-w-0 space-y-4 xl:sticky xl:top-[72px] xl:max-h-[calc(100vh-88px)] xl:overflow-y-auto xl:pr-1 slim-scroll">
                    <section className="space-y-3 rounded-2xl border border-line bg-surface p-4">
                        <div>
                            <div className="mb-1.5 flex items-center justify-between">
                                <label
                                    htmlFor="studio-channel"
                                    className="text-[12px] font-semibold text-ink-secondary"
                                >
                                    Channel
                                </label>
                                <Link
                                    href="/channels"
                                    className="text-[11px] font-semibold text-forest hover:underline"
                                >
                                    Manage
                                </Link>
                            </div>
                            <select
                                id="studio-channel"
                                title={activeChannel?.name}
                                value={selected_channel_id}
                                onChange={(e) => visitFilters({ channel: e.target.value, topic: undefined, page: 1 })}
                                className="w-full truncate rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px] font-medium text-ink focus:border-forest focus:outline-none"
                            >
                                {channels.map((ch) => (
                                    <option key={ch.id} value={ch.id}>
                                        {ch.name}
                                    </option>
                                ))}
                            </select>
                            {activeChannel && (
                                <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted">
                                    <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono uppercase text-ink-secondary">
                                        {activeChannel.language}
                                    </span>
                                    <span className="truncate" title={activeChannel.niche}>
                                        {activeChannel.niche}
                                    </span>
                                </div>
                            )}
                        </div>

                        <div className="border-t border-line pt-3">
                            <div className="mb-1.5 flex items-center justify-between">
                                <label
                                    htmlFor="studio-provider"
                                    className="text-[12px] font-semibold text-ink-secondary"
                                >
                                    AI model selection
                                </label>
                                <div className="flex items-center gap-2.5">
                                    {selectedProvider && (
                                        <button
                                            type="button"
                                            disabled={testingProvider}
                                            onClick={async () => {
                                                setTestingProvider(true);
                                                setProviderPing(null);
                                                try {
                                                    const res = await fetch(`/providers/${selectedProvider.id}/test`, {
                                                        method: 'POST',
                                                        headers: csrfHeaders(),
                                                    });
                                                    const body = await res.json();
                                                    const r = body.result;
                                                    if (!res.ok || !r?.ok) {
                                                        setProviderPing({
                                                            id: selectedProvider.id,
                                                            ok: false,
                                                            text: body.message || body.detail || 'Test failed',
                                                        });
                                                    } else {
                                                        setProviderPing({
                                                            id: selectedProvider.id,
                                                            ok: true,
                                                            text: `Connected (${r.latency_ms ?? 0}ms)`,
                                                        });
                                                    }
                                                } catch (err) {
                                                    setProviderPing({
                                                        id: selectedProvider.id,
                                                        ok: false,
                                                        text: err instanceof Error ? err.message : 'Network error',
                                                    });
                                                } finally {
                                                    setTestingProvider(false);
                                                }
                                            }}
                                            className="text-[11px] font-semibold text-ink-secondary hover:text-forest disabled:opacity-50"
                                        >
                                            {testingProvider ? 'Testing…' : 'Test'}
                                        </button>
                                    )}
                                    <Link
                                        href="/providers"
                                        className="text-[11px] font-semibold text-forest hover:underline"
                                    >
                                        Keys
                                    </Link>
                                </div>
                            </div>
                            <select
                                id="studio-provider"
                                value={selectedProviderId}
                                onChange={(e) => {
                                    setSelectedProviderId(e.target.value);
                                    setProviderPing(null);
                                }}
                                className="w-full truncate rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px] text-ink focus:border-forest focus:outline-none"
                            >
                                <option value="">
                                    {hasAnyProvider
                                        ? 'Auto-select for each task (recommended)'
                                        : 'No AI provider configured'}
                                </option>
                                {providers
                                    .filter((p) => p.is_active)
                                    .map((p) => (
                                        <option key={p.id} value={p.id}>
                                            {p.display_name} · {p.model_name}
                                            {!p.supports_web_search ? ' (no web search)' : ''}
                                        </option>
                                    ))}
                            </select>
                            <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                                Auto chooses a model that fits the task. Research needs web search; temporary provider
                                failures can move the job to another eligible model.
                            </p>
                            {selectedProvider && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                                    <span
                                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                                            selectedProvider.is_active
                                                ? 'bg-soft-forest text-forest-dark'
                                                : 'bg-soft-amber text-amber'
                                        }`}
                                    >
                                        <span
                                            className={`size-1.5 rounded-full ${
                                                selectedProvider.is_active ? 'bg-forest' : 'bg-amber'
                                            }`}
                                        />
                                        {selectedProvider.is_active ? 'Active' : 'Disabled'}
                                    </span>
                                    {selectedProvider.is_default && (
                                        <span className="rounded-full bg-soft-rose px-2 py-0.5 font-medium text-rose">
                                            Default
                                        </span>
                                    )}
                                    <span className="font-mono text-muted">{selectedProvider.key_hint}</span>
                                    <span className="text-muted">
                                        {selectedProvider.supports_web_search
                                            ? 'Supports web research'
                                            : 'Research will select another capable model in this provider if available'}
                                    </span>
                                </div>
                            )}
                            {providerPing && providerPing.id === selectedProvider?.id && (
                                <p
                                    className={`mt-1.5 text-[11px] font-medium ${
                                        providerPing.ok ? 'text-forest-dark' : 'text-crimson'
                                    }`}
                                >
                                    {providerPing.text}
                                </p>
                            )}
                            {!hasAnyProvider && (
                                <p className="mt-1.5 text-[12px] text-amber">
                                    Add an API key or Ollama endpoint in{' '}
                                    <Link href="/providers" className="underline">
                                        AI Keys
                                    </Link>{' '}
                                    first.
                                </p>
                            )}
                        </div>
                    </section>

                    {canEdit && (
                        <section className="rounded-2xl border border-line bg-surface p-4">
                            <button
                                type="button"
                                onClick={() => setShowGenerator((prev) => !prev)}
                                className="flex w-full items-center justify-between text-left xl:cursor-default"
                                aria-expanded={showGenerator}
                            >
                                <h2 className="text-[14px] font-bold text-ink">Generate topic ideas</h2>
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-forest xl:hidden">
                                    {showGenerator ? (
                                        <>
                                            Hide <ChevronUp className="size-3.5" />
                                        </>
                                    ) : (
                                        <>
                                            Open <ChevronDown className="size-3.5" />
                                        </>
                                    )}
                                </span>
                            </button>
                            <form
                                onSubmit={handleGenerate}
                                className={`mt-3 space-y-3 ${showGenerator ? 'block' : 'hidden xl:block'}`}
                            >
                                <TrendingIdeasPicker
                                    currentNiche={genForm.data.niche}
                                    onApply={({ niche, audience }) =>
                                        genForm.setData((prev) => ({
                                            ...prev,
                                            niche,
                                            audience,
                                        }))
                                    }
                                />

                                <div>
                                    <div className="mb-1 flex items-center justify-between">
                                        <label
                                            htmlFor="gen-niche"
                                            className="text-[12px] font-semibold text-ink-secondary"
                                        >
                                            Niche / theme
                                        </label>
                                        {activeChannel && genForm.data.niche !== activeChannel.niche && (
                                            <button
                                                type="button"
                                                onClick={() => genForm.setData('niche', activeChannel.niche)}
                                                className="text-[11px] font-semibold text-forest hover:underline"
                                            >
                                                Reset
                                            </button>
                                        )}
                                    </div>
                                    <textarea
                                        id="gen-niche"
                                        rows={2}
                                        required
                                        value={genForm.data.niche}
                                        onChange={(e) => genForm.setData('niche', e.target.value)}
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px] focus:border-forest focus:outline-none"
                                    />
                                    {genForm.errors.niche && (
                                        <p role="alert" className="mt-1 text-[12px] text-crimson">
                                            {genForm.errors.niche}
                                        </p>
                                    )}
                                </div>

                                <div>
                                    <label
                                        htmlFor="gen-audience"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Audience
                                    </label>
                                    <input
                                        id="gen-audience"
                                        value={genForm.data.audience}
                                        onChange={(e) => genForm.setData('audience', e.target.value)}
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px] focus:border-forest focus:outline-none"
                                    />
                                    {genForm.errors.audience && (
                                        <p role="alert" className="mt-1 text-[12px] text-crimson">
                                            {genForm.errors.audience}
                                        </p>
                                    )}
                                </div>

                                <div>
                                    <span className="mb-1.5 block text-[12px] font-semibold text-ink-secondary">
                                        Ideas count
                                    </span>
                                    <div
                                        role="group"
                                        aria-label="Ideas count"
                                        className="grid grid-cols-5 gap-1 rounded-lg bg-surface-muted p-1"
                                    >
                                        {[1, 3, 5, 8, 10].map((n) => {
                                            const active = genForm.data.count === n;
                                            return (
                                                <button
                                                    key={n}
                                                    type="button"
                                                    onClick={() => genForm.setData('count', n)}
                                                    className={`rounded-md py-1.5 font-mono text-[12px] font-semibold transition-colors ${
                                                        active
                                                            ? 'bg-surface text-forest-dark shadow-2xs ring-1 ring-forest/25'
                                                            : 'text-ink-secondary hover:text-ink'
                                                    }`}
                                                >
                                                    {n}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <button
                                    type="submit"
                                    disabled={genForm.processing || !hasAnyProvider || !selected_channel_id}
                                    className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-50"
                                >
                                    {genForm.processing ? (
                                        <Loader2 className="size-4 animate-spin" />
                                    ) : (
                                        <Sparkles className="size-4" />
                                    )}
                                    <span>{genForm.processing ? 'Queueing…' : 'Generate ideas'}</span>
                                </button>
                            </form>
                        </section>
                    )}
                </aside>

                {/* Middle Column: Topic Board */}
                <section className="flex min-w-0 flex-col rounded-2xl border border-line bg-surface p-4 xl:sticky xl:top-[72px] xl:max-h-[calc(100vh-88px)]">
                    <div className="mb-3 flex items-center justify-between gap-2">
                        <h2 className="text-[14px] font-bold text-ink">
                            Topics{' '}
                            <span className="font-mono text-[12px] font-normal text-muted">({total_topics})</span>
                        </h2>
                        <div className="flex items-center gap-1.5">
                            {canEdit && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setBatchMode((prev) => !prev);
                                        setSelectedBatch(new Set());
                                    }}
                                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                                        batchMode ? 'border-ink bg-ink text-white' : 'border-line text-ink-secondary'
                                    }`}
                                >
                                    {batchMode ? 'Done' : 'Bulk'}
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Segmented View Switcher */}
                    <div className="mb-3 grid grid-cols-3 gap-1 rounded-lg bg-surface-muted p-1">
                        {(['active', 'archived', 'all'] as const).map((v) => (
                            <button
                                key={v}
                                type="button"
                                onClick={() =>
                                    visitFilters({ view: v, stage: v === 'archived' ? 'all' : filters.stage, page: 1 })
                                }
                                className={`rounded-md py-1 text-[12px] font-semibold capitalize transition ${
                                    filters.view === v ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink'
                                }`}
                            >
                                {v}
                            </button>
                        ))}
                    </div>

                    <div className="mb-3 space-y-2">
                        <div className="relative flex items-center">
                            <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted" />
                            <input
                                type="search"
                                aria-label="Search topics"
                                value={searchText}
                                onChange={(e) => handleSearchChange(e.target.value)}
                                placeholder="Search title or angle…"
                                className="w-full rounded-lg border border-line-strong py-1.5 pr-3 pl-8 text-[13px]"
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <select
                                aria-label="Filter by stage"
                                disabled={filters.view === 'archived'}
                                value={filters.stage}
                                onChange={(e) => visitFilters({ stage: e.target.value, page: 1 })}
                                className="rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px] disabled:opacity-50"
                            >
                                <option value="all">All stages</option>
                                <option value="idea">Idea</option>
                                <option value="researching">Researching</option>
                                <option value="researched">Researched</option>
                                <option value="scripted">Scripted</option>
                            </select>

                            <select
                                aria-label="Sort topics"
                                value={filters.sort}
                                onChange={(e) => visitFilters({ sort: e.target.value, page: 1 })}
                                className="rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px]"
                            >
                                <option value="newest">Newest</option>
                                <option value="score_desc">Highest score</option>
                            </select>
                        </div>
                    </div>

                    {batchMode && (
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-subtle px-3 py-2 text-[12px]">
                            <button
                                type="button"
                                onClick={() => {
                                    if (selectedBatch.size === topics.length) {
                                        setSelectedBatch(new Set());
                                    } else {
                                        setSelectedBatch(new Set(topics.map((t) => t.id)));
                                    }
                                }}
                                className="font-semibold text-forest hover:underline"
                            >
                                {selectedBatch.size === topics.length ? 'Clear all' : 'Select all'}
                            </button>
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    disabled={selectedBatch.size === 0}
                                    onClick={() => handleBatch('archive')}
                                    className="rounded border border-line bg-surface px-2 py-1 font-medium disabled:opacity-50"
                                >
                                    Archive ({selectedBatch.size})
                                </button>
                                <button
                                    type="button"
                                    disabled={selectedBatch.size === 0}
                                    onClick={() => handleBatch('restore')}
                                    className="rounded border border-line bg-surface px-2 py-1 font-medium disabled:opacity-50"
                                >
                                    Restore
                                </button>
                            </div>
                        </div>
                    )}

                    <div className="slim-scroll max-h-[60vh] space-y-2 overflow-y-auto pt-0.5 pr-1 pb-1 xl:min-h-0 xl:flex-1 xl:max-h-none">
                        {topics.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-line-strong p-6 text-center text-[13px] text-muted">
                                No topics match these filters.
                                {(filters.q || filters.stage !== 'all' || filters.view !== 'active') && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSearchText('');
                                            visitFilters({ view: 'active', stage: 'all', q: '', page: 1 });
                                        }}
                                        className="mt-2 block w-full font-semibold text-forest hover:underline"
                                    >
                                        Clear filters
                                    </button>
                                )}
                            </div>
                        ) : (
                            topics.map((topic) => {
                                const selected = selected_detail?.topic.id === topic.id;
                                const checked = selectedBatch.has(topic.id);
                                return (
                                    <div
                                        key={topic.id}
                                        className={`flex items-start gap-2 rounded-xl border p-3 transition ${
                                            selected
                                                ? 'border-forest bg-soft-forest/50'
                                                : 'border-line bg-surface hover:border-line-strong'
                                        }`}
                                    >
                                        {batchMode && (
                                            <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                                                <input
                                                    type="checkbox"
                                                    checked={checked}
                                                    onChange={() => {
                                                        setSelectedBatch((prev) => {
                                                            const next = new Set(prev);
                                                            if (next.has(topic.id)) next.delete(topic.id);
                                                            else next.add(topic.id);
                                                            return next;
                                                        });
                                                    }}
                                                    className="size-4 rounded accent-forest"
                                                />
                                            </label>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => visitFilters({ topic: topic.id })}
                                            className="min-w-0 flex-1 text-left"
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <StatusChip status={topic.status} />
                                                {topic.priority_score && (
                                                    <span className="font-mono text-[11px] font-medium tabular-nums text-muted">
                                                        {topic.priority_score}/10
                                                    </span>
                                                )}
                                            </div>
                                            <h3 className="mt-1.5 line-clamp-2 text-[13px] font-bold text-ink">
                                                {topic.title}
                                            </h3>
                                            <p className="mt-0.5 line-clamp-2 text-[12px] text-muted">{topic.angle}</p>
                                        </button>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </section>
                </div>

                {/* Right Column: Detail Workbench */}
                <section
                    id="detailPanel"
                    className={`min-w-0 space-y-4 ${selected_detail ? 'block' : 'hidden lg:block'}`}
                >
                    {!selected_detail ? (
                        <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-10 text-center">
                            <Sparkles className="mx-auto mb-3 size-7 text-forest" />
                            <h2 className="text-[16px] font-bold text-ink">Select a topic to open the workbench</h2>
                            <p className="mx-auto mt-1 max-w-md text-[13px] text-muted">
                                Run live web-researched briefs, verify claims, draft &amp; diff scripts, approve
                                revisions, and manage Phase 2 production asset licenses.
                            </p>
                        </div>
                    ) : (
                        <>
                            {/* Topic Summary Header */}
                            <article className="rounded-2xl border border-line bg-surface p-5">
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => visitFilters({ topic: undefined })}
                                            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2.5 py-1 text-[12px] font-semibold text-ink-secondary hover:text-ink lg:hidden"
                                        >
                                            <ArrowLeft className="size-3.5" />
                                            Topics
                                        </button>
                                        <StatusChip status={selected_detail.topic.status} />
                                        {selected_detail.topic.priority_score && (
                                            <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums">
                                                Score {selected_detail.topic.priority_score}
                                            </span>
                                        )}
                                    </div>

                                    {canEdit && (
                                        <div className="flex flex-wrap items-center gap-2">
                                            {selected_detail.topic.status !== 'archived' && (
                                                <>
                                                    <button
                                                        type="button"
                                                        disabled={!hasAnyProvider}
                                                        onClick={() =>
                                                            router.post(
                                                                `/topics/${selected_detail.topic.id}/research`,
                                                                { provider_config_id: selectedProviderId || null },
                                                                { preserveScroll: true },
                                                            )
                                                        }
                                                        className="inline-flex items-center gap-1.5 rounded-lg border border-ocean/30 bg-soft-ocean px-3 py-1.5 text-[12px] font-semibold text-ocean hover:bg-ocean hover:text-white disabled:opacity-50"
                                                    >
                                                        <BookOpen className="size-3.5" />
                                                        {selected_detail.research_brief
                                                            ? 'Refresh research'
                                                            : 'Run web research'}
                                                    </button>

                                                    {selected_detail.research_brief && (
                                                        <button
                                                            type="button"
                                                            disabled={!hasAnyProvider}
                                                            onClick={() =>
                                                                router.post(
                                                                    `/topics/${selected_detail.topic.id}/script`,
                                                                    { provider_config_id: selectedProviderId || null },
                                                                    { preserveScroll: true },
                                                                )
                                                            }
                                                            className="inline-flex items-center gap-1.5 rounded-lg bg-forest px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:opacity-50"
                                                        >
                                                            <FileText className="size-3.5" />
                                                            {selected_detail.scripts.length > 0
                                                                ? 'Draft new script'
                                                                : 'Draft script'}
                                                        </button>
                                                    )}
                                                </>
                                            )}

                                            <button
                                                type="button"
                                                onClick={() => handleArchiveWithUndo(selected_detail.topic)}
                                                className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-muted hover:text-ink"
                                            >
                                                {selected_detail.topic.status === 'archived' ? (
                                                    <>
                                                        <RotateCcw className="size-3.5" />
                                                        Restore
                                                    </>
                                                ) : (
                                                    <>
                                                        <Archive className="size-3.5" />
                                                        Archive
                                                    </>
                                                )}
                                            </button>
                                        </div>
                                    )}
                                </div>

                                <h2 className="text-[19px] font-bold tracking-tight text-ink">
                                    {selected_detail.topic.title}
                                </h2>
                                <p className="mt-1 text-[14px] text-ink-secondary">{selected_detail.topic.angle}</p>

                                {(selected_detail.topic.audience_promise || selected_detail.topic.rationale) && (
                                    <div className="mt-3 grid gap-3 border-t border-line pt-3 text-[13px] sm:grid-cols-2">
                                        {selected_detail.topic.audience_promise && (
                                            <div>
                                                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted">
                                                    Viewer promise
                                                </span>
                                                <p className="mt-0.5 text-ink-secondary">
                                                    {selected_detail.topic.audience_promise}
                                                </p>
                                            </div>
                                        )}
                                        {selected_detail.topic.rationale && (
                                            <div>
                                                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted">
                                                    Editorial rationale
                                                </span>
                                                <p className="mt-0.5 text-ink-secondary">
                                                    {selected_detail.topic.rationale}
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {canEdit && (
                                    <form
                                        onSubmit={(e) => {
                                            e.preventDefault();
                                            if (!ytIngestUrl.trim()) return;
                                            router.post(
                                                `/topics/${selected_detail.topic.id}/ingest-youtube`,
                                                { url: ytIngestUrl.trim() },
                                                {
                                                    preserveScroll: true,
                                                    onSuccess: () => setYtIngestUrl(''),
                                                },
                                            );
                                        }}
                                        className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3"
                                    >
                                        <input
                                            type="url"
                                            value={ytIngestUrl}
                                            onChange={(e) => setYtIngestUrl(e.target.value)}
                                            placeholder="Import YouTube URL transcript & stats into Research (yt-dlp)…"
                                            className="min-w-0 flex-1 rounded-lg border border-line-strong px-3 py-1.5 text-[12px]"
                                        />
                                        <button
                                            type="submit"
                                            className="shrink-0 rounded-lg border border-forest/30 bg-soft-forest px-3 py-1.5 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white"
                                        >
                                            Ingest YouTube
                                        </button>
                                    </form>
                                )}

                                {/* Workbench Section Switcher */}
                                <div
                                    role="tablist"
                                    aria-label="Workbench sections"
                                    className="slim-scroll mt-3 flex items-center gap-1 overflow-x-auto border-t border-line pt-3"
                                >
                                    {[
                                        { id: 'all' as const, label: 'All sections', show: true },
                                        {
                                            id: 'research' as const,
                                            label: 'Research',
                                            show: Boolean(selected_detail.research_brief),
                                        },
                                        {
                                            id: 'script' as const,
                                            label: `Script (${selected_detail.scripts.length})`,
                                            show: selected_detail.scripts.length > 0,
                                        },
                                        {
                                            id: 'production' as const,
                                            label: 'Production & Render',
                                            show: Boolean(approvedScript || currentProject),
                                        },
                                    ]
                                        .filter((t) => t.show)
                                        .map((tab) => {
                                            const active = workbenchTab === tab.id;
                                            return (
                                                <button
                                                    key={tab.id}
                                                    type="button"
                                                    role="tab"
                                                    aria-selected={active}
                                                    onClick={() => setWorkbenchTab(tab.id)}
                                                    className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                                                        active
                                                            ? 'bg-ink text-white'
                                                            : 'bg-surface-muted/70 text-ink-secondary hover:bg-surface-muted hover:text-ink'
                                                    }`}
                                                >
                                                    {tab.label}
                                                </button>
                                            );
                                        })}
                                </div>
                            </article>

                            {/* Research Brief */}
                            {selected_detail.research_brief &&
                                (workbenchTab === 'all' || workbenchTab === 'research') && (
                                <section className="space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h3 className="text-[15px] font-bold text-ink">
                                                Research &amp; Fact Check
                                            </h3>
                                            <StatusChip status={selected_detail.research_brief.fact_check_status} />
                                            {selected_detail.research_brief.model_name && (
                                                <span className="font-mono text-[11px] text-muted">
                                                    {selected_detail.research_brief.model_name}
                                                </span>
                                            )}
                                        </div>

                                        {canReview && (
                                            <div className="flex flex-wrap gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        router.patch(
                                                            `/research-briefs/${selected_detail.research_brief!.id}/verify`,
                                                            { fact_check_status: 'verified' },
                                                            { preserveScroll: true },
                                                        )
                                                    }
                                                    className="inline-flex items-center gap-1 rounded-lg border border-forest/30 bg-soft-forest px-2.5 py-1 text-[11px] font-semibold text-forest-dark"
                                                >
                                                    <CheckCircle2 className="size-3" />
                                                    Mark verified
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        router.patch(
                                                            `/research-briefs/${selected_detail.research_brief!.id}/verify`,
                                                            { fact_check_status: 'flagged' },
                                                            { preserveScroll: true },
                                                        )
                                                    }
                                                    className="inline-flex items-center gap-1 rounded-lg border border-crimson/30 bg-soft-crimson px-2.5 py-1 text-[11px] font-semibold text-crimson"
                                                >
                                                    <Flag className="size-3" />
                                                    Flag
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        router.patch(
                                                            `/research-briefs/${selected_detail.research_brief!.id}/verify`,
                                                            { fact_check_status: 'needs_human_verification' },
                                                            { preserveScroll: true },
                                                        )
                                                    }
                                                    className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-[11px] font-medium text-muted hover:text-ink"
                                                >
                                                    <XCircle className="size-3" />
                                                    Reset
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    <div className="rounded-xl border border-line bg-surface-subtle p-3.5 sm:p-4">
                                        <p
                                            className={`text-[14px] leading-relaxed text-ink-secondary ${
                                                !showFullResearch &&
                                                workbenchTab === 'all' &&
                                                selected_detail.scripts.length > 0
                                                    ? 'line-clamp-4'
                                                    : ''
                                            }`}
                                        >
                                            {selected_detail.research_brief.summary}
                                        </p>
                                        {workbenchTab === 'all' && selected_detail.scripts.length > 0 && (
                                            <button
                                                type="button"
                                                onClick={() => setShowFullResearch((prev) => !prev)}
                                                className="mt-2 inline-flex items-center gap-1 text-[12px] font-semibold text-forest hover:underline"
                                            >
                                                {showFullResearch ? (
                                                    <>
                                                        Show less <ChevronUp className="size-3.5" />
                                                    </>
                                                ) : (
                                                    <>
                                                        Read full brief <ChevronDown className="size-3.5" />
                                                    </>
                                                )}
                                            </button>
                                        )}
                                    </div>

                                    {selected_detail.research_brief.key_facts?.length > 0 && (
                                        <div>
                                            <h4 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-muted">
                                                Key claims (verify primary sources before publishing)
                                            </h4>
                                            <ul className="space-y-2">
                                                {selected_detail.research_brief.key_facts.map((fact, idx) => (
                                                    <li
                                                        key={idx}
                                                        className="rounded-xl border border-line bg-surface-subtle p-3 text-[13px]"
                                                    >
                                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                                            <span className="font-medium text-ink">{fact.claim}</span>
                                                            <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-[10px] uppercase text-ink-secondary">
                                                                {fact.confidence} confidence
                                                            </span>
                                                        </div>
                                                        {fact.suggested_primary_source && (
                                                            <p className="mt-1 text-[12px] text-muted">
                                                                Suggested primary source:{' '}
                                                                {fact.suggested_primary_source}
                                                            </p>
                                                        )}
                                                    </li>
                                                ))}
                                            </ul>
                                        </div>
                                    )}

                                    <div className="grid gap-4 sm:grid-cols-2">
                                        <div>
                                            <h4 className="mb-1.5 text-[12px] font-bold uppercase tracking-wider text-muted">
                                                Cited web pages ({selected_detail.research_brief.citations?.length ?? 0}
                                                )
                                            </h4>
                                            {selected_detail.research_brief.citations?.length > 0 ? (
                                                <ul className="space-y-1.5 text-[12px]">
                                                    {selected_detail.research_brief.citations.map((c, idx) => (
                                                        <li key={idx}>
                                                            <a
                                                                href={c.url}
                                                                target="_blank"
                                                                rel="noreferrer"
                                                                className="inline-flex items-center gap-1 text-forest hover:underline"
                                                            >
                                                                <ExternalLink className="size-3 shrink-0" />
                                                                <span className="truncate">{c.title || c.url}</span>
                                                            </a>
                                                        </li>
                                                    ))}
                                                </ul>
                                            ) : (
                                                <p className="text-[12px] text-muted">
                                                    No web citations returned by model.
                                                </p>
                                            )}
                                        </div>

                                        <div>
                                            <h4 className="mb-1.5 text-[12px] font-bold uppercase tracking-wider text-muted">
                                                Unverified follow-up source leads
                                            </h4>
                                            {selected_detail.research_brief.source_leads?.length > 0 ? (
                                                <ul className="space-y-1.5 text-[12px]">
                                                    {selected_detail.research_brief.source_leads.map((lead, idx) => (
                                                        <li key={idx} className="rounded-lg bg-surface-subtle p-2">
                                                            <span className="font-semibold text-ink">
                                                                {lead.publisher_or_institution}
                                                            </span>
                                                            <span className="block font-mono text-[11px] text-muted">
                                                                Query: {lead.search_query}
                                                            </span>
                                                        </li>
                                                    ))}
                                                </ul>
                                            ) : (
                                                <p className="text-[12px] text-muted">None listed.</p>
                                            )}
                                        </div>
                                    </div>
                                </section>
                            )}

                            {/* Script Studio */}
                            {selected_detail.scripts.length > 0 &&
                                (workbenchTab === 'all' || workbenchTab === 'script') && (
                                <ScriptPanel
                                    scripts={selected_detail.scripts}
                                    selectedProviderId={selectedProviderId}
                                    canEdit={canEdit}
                                    canReview={canReview}
                                    isProductionActive={isProductionActive}
                                />
                            )}

                            {/* Phase 2 Production */}
                            {(workbenchTab === 'all' || workbenchTab === 'production') && (
                                <ProductionPanel
                                    approvedScript={approvedScript}
                                    project={currentProject}
                                    selectedProviderId={selectedProviderId}
                                    plugins={plugins}
                                    youtubeBinding={youtube_binding}
                                    youtubeVideos={selected_detail.youtube_videos ?? []}
                                    canEdit={canEdit}
                                    canReview={canReview}
                                />
                            )}
                        </>
                    )}
                </section>
            </div>
        </StudioLayout>
    );
}
