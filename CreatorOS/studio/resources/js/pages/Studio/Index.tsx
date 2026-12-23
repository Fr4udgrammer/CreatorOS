import { Head, Link, router, useForm, usePage } from '@inertiajs/react';
import {
    AlertCircle,
    Archive,
    ArrowLeft,
    BookOpen,
    Check,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    ExternalLink,
    FileText,
    Flag,
    KeyRound,
    Layers,
    Loader2,
    Pencil,
    Plus,
    Puzzle,
    RotateCcw,
    Search,
    Sparkles,
    Video,
    XCircle,
} from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ProductionPanel } from '../../components/ProductionPanel';
import { ScriptPanel } from '../../components/ScriptPanel';
import { SlideOverDrawer } from '../../components/SlideOverDrawer';
import { StatusChip } from '../../components/StatusChip';
import { TrendingIdeasPicker } from '../../components/TrendingIdeasPicker';
import StudioLayout, { type LocalToastValue } from '../../layouts/StudioLayout';
import { csrfHeaders } from '../../lib/csrf';
import { useActionPending } from '../../lib/useActionPending';
import type {
    Channel,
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
    filters: {
        view: 'active' | 'archived' | 'all';
        stage: string;
        q: string;
        sort: 'newest' | 'score_desc';
        page: number;
        per_page?: number;
    };
}

type WorkbenchStage = 'research' | 'script' | 'production' | 'all';

function deriveDefaultStage(detail: TopicDetail | null): WorkbenchStage {
    if (!detail) return 'research';
    const hasApproved = detail.scripts.some((s) => s.status === 'approved');
    if (detail.production_projects.length > 0 || hasApproved) return 'production';
    if (detail.scripts.length > 0) return 'script';
    return 'research';
}

function confidenceBadgeStyle(confidence: string): string {
    const c = confidence.toLowerCase();
    if (c === 'low') return 'bg-soft-crimson text-crimson';
    if (c === 'medium') return 'bg-soft-amber text-amber';
    if (c === 'high') return 'bg-soft-forest text-forest-dark';
    return 'bg-surface-muted text-ink-secondary';
}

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
    filters,
}: Props) {
    const page = usePage<SharedPageProps>();
    const user = page.props.auth.user;
    const canEdit = user?.role === 'admin' || user?.role === 'editor';
    const canReview = user?.role === 'admin' || user?.role === 'editor' || user?.role === 'reviewer';
    const { isPending, track } = useActionPending();

    const activeChannel = channels.find((c) => c.id === selected_channel_id) ?? channels[0];
    const [selectedProviderId, setSelectedProviderId] = useState<string>('');
    const selectedProvider = providers.find((p) => p.id === selectedProviderId) ?? null;
    const [providerPing, setProviderPing] = useState<{ id: string; ok: boolean; text: string } | null>(null);
    const [testingProvider, setTestingProvider] = useState(false);

    const [searchText, setSearchText] = useState(filters.q);
    const [batchMode, setBatchMode] = useState(false);
    const [selectedBatch, setSelectedBatch] = useState<Set<string>>(new Set());
    const [localToast, setLocalToast] = useState<LocalToastValue>(null);
    const [toastAction, setToastAction] = useState<{ label: string; onClick: () => void } | null>(null);

    // Drawer for AI idea generation & manual topic creation
    const [ideaDrawerOpen, setIdeaDrawerOpen] = useState(false);
    const [ideaDrawerMode, setIdeaDrawerMode] = useState<'ai' | 'manual'>('ai');

    // Inline topic edit & progressive disclosure for YouTube reference ingest
    const [editingTopic, setEditingTopic] = useState(false);
    const [showYtIngest, setShowYtIngest] = useState(false);
    const [ytIngestUrl, setYtIngestUrl] = useState('');

    // Stage-focused workbench tab (defaults to active stage, never 'all')
    const [workbenchTab, setWorkbenchTab] = useState<WorkbenchStage>(() => deriveDefaultStage(selected_detail));

    const searchTimerRef = useRef<number | null>(null);
    const searchInputRef = useRef<HTMLInputElement | null>(null);

    const genForm = useForm({
        channel_id: selected_channel_id,
        niche: activeChannel?.niche ?? '',
        audience: activeChannel?.audience ?? 'Curious English-speaking adults',
        count: 5,
        provider_config_id: selectedProviderId || null,
    });

    const manualForm = useForm({
        channel_id: selected_channel_id,
        title: '',
        angle: '',
        audience_promise: '',
        rationale: '',
    });

    const editTopicForm = useForm({
        title: selected_detail?.topic.title ?? '',
        angle: selected_detail?.topic.angle ?? '',
        audience_promise: selected_detail?.topic.audience_promise ?? '',
        rationale: selected_detail?.topic.rationale ?? '',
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
            manualForm.setData('channel_id', activeChannel.id);
        }
    }, [activeChannel?.id]);

    useEffect(() => {
        genForm.setData('provider_config_id', selectedProviderId || null);
    }, [selectedProviderId]);

    useEffect(() => {
        setSelectedBatch(new Set());
    }, [selected_channel_id, filters.view]);

    useEffect(() => {
        setWorkbenchTab(deriveDefaultStage(selected_detail));
        setEditingTopic(false);
        setShowYtIngest(false);
        if (selected_detail?.topic) {
            editTopicForm.setData({
                title: selected_detail.topic.title,
                angle: selected_detail.topic.angle,
                audience_promise: selected_detail.topic.audience_promise ?? '',
                rationale: selected_detail.topic.rationale ?? '',
            });
        }
    }, [selected_detail?.topic?.id]);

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

    // Keyboard accelerators: '/' focuses topic search, 'j'/'k' steps through topics
    useEffect(() => {
        function onKeyDown(e: KeyboardEvent) {
            if (ideaDrawerOpen || editingTopic) return;
            const target = e.target as HTMLElement | null;
            const isInput =
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.isContentEditable);
            if (isInput) return;

            if (e.key === '/') {
                e.preventDefault();
                searchInputRef.current?.focus();
                return;
            }
            if ((e.key === 'j' || e.key === 'k') && topics.length > 0) {
                e.preventDefault();
                const currentIdx = topics.findIndex((t) => t.id === selected_detail?.topic.id);
                const nextIdx =
                    e.key === 'j'
                        ? currentIdx < 0
                            ? 0
                            : Math.min(topics.length - 1, currentIdx + 1)
                        : currentIdx <= 0
                          ? 0
                          : currentIdx - 1;
                const nextTopic = topics[nextIdx];
                if (nextTopic && nextTopic.id !== selected_detail?.topic.id) {
                    visitFilters({ topic: nextTopic.id });
                }
            }
        }
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [ideaDrawerOpen, editingTopic, topics, selected_detail?.topic.id]);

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
        genForm.post('/topics/generate', {
            preserveScroll: true,
            onSuccess: () => setIdeaDrawerOpen(false),
        });
    }

    function handleManualCreate(e: FormEvent) {
        e.preventDefault();
        manualForm.post('/topics', {
            preserveScroll: true,
            onSuccess: () => {
                manualForm.reset('title', 'angle', 'audience_promise', 'rationale');
                setIdeaDrawerOpen(false);
            },
        });
    }

    function handleUpdateTopic(e: FormEvent) {
        e.preventDefault();
        if (!selected_detail) return;
        editTopicForm.patch(`/topics/${selected_detail.topic.id}`, {
            preserveScroll: true,
            onSuccess: () => setEditingTopic(false),
        });
    }

    function handleArchiveWithUndo(topic: Topic) {
        const isArchived = topic.status === 'archived';
        router.post(
            `/topics/${topic.id}/${isArchived ? 'restore' : 'archive'}`,
            {},
            {
                preserveScroll: true,
                ...track('archive-topic', {
                    onFinish: () => undefined,
                }),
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
                ...track(`batch-${action}`),
                onSuccess: () => {
                    setSelectedBatch(new Set());
                    setBatchMode(false);
                },
            },
        );
    }

    const hasAnyProvider = providers.some((p) => p.is_active) || env_fallback_configured;
    const hasRendererPlugin = plugins.some((p) => p.category === 'video_renderer' && p.is_enabled);
    const approvedScript = selected_detail?.scripts.find((s) => s.status === 'approved');
    const currentProject = selected_detail?.production_projects[0];
    const isProductionActive = Boolean(currentProject || approvedScript);
    const hasActiveFilters = Boolean(filters.q || filters.stage !== 'all' || filters.view !== 'active');

    const perPage = filters.per_page ?? 50;
    const totalPages = Math.max(1, Math.ceil(total_topics / perPage));
    const rangeStart = total_topics === 0 ? 0 : (filters.page - 1) * perPage + 1;
    const rangeEnd = Math.min(total_topics, rangeStart + topics.length - 1);

    const stageTabs = useMemo(() => {
        if (!selected_detail) return [];
        const hasBrief = Boolean(selected_detail.research_brief);
        const briefVerified = selected_detail.research_brief?.fact_check_status === 'verified';
        const scriptCount = selected_detail.scripts.length;
        const scriptApproved = Boolean(approvedScript);
        const prodDone = Boolean(currentProject?.qc_report?.passed || currentProject?.output_path);
        return [
            {
                id: 'research' as const,
                label: 'Research',
                done: briefVerified,
                available: true,
                badge: hasBrief ? (briefVerified ? 'Verified' : 'Brief ready') : 'Start here',
            },
            {
                id: 'script' as const,
                label: scriptCount > 0 ? `Script (${scriptCount})` : 'Script',
                done: scriptApproved,
                available: hasBrief || scriptCount > 0,
                badge: scriptApproved ? 'Approved' : scriptCount > 0 ? 'In review' : 'Needs brief',
            },
            {
                id: 'production' as const,
                label: 'Production',
                done: prodDone,
                available: Boolean(approvedScript || currentProject),
                badge: prodDone ? 'Ready' : currentProject ? 'In progress' : 'Needs approval',
            },
            {
                id: 'all' as const,
                label: 'Overview',
                done: false,
                available: hasBrief && (scriptCount > 0 || Boolean(currentProject)),
                badge: 'All stages',
            },
        ];
    }, [selected_detail, approvedScript, currentProject]);

    const onboardingSteps = [
        {
            done: hasAnyProvider,
            title: 'Connect an AI model key',
            description: 'Add OpenAI, Gemini, Anthropic, or local Ollama under AI Keys.',
            href: '/providers',
            cta: 'Open AI Keys',
            icon: KeyRound,
        },
        {
            done: channels.length > 0,
            title: 'Create your YouTube channel profile',
            description: 'Set your niche, target audience, and editorial style guide.',
            href: '/channels',
            cta: 'Manage Channels',
            icon: Layers,
        },
        {
            done: hasRendererPlugin,
            title: 'Enable a video render runner',
            description: 'Turn on HyperFrames Studio or stock media search in Plugins.',
            href: '/plugins',
            cta: 'Open Plugins',
            icon: Puzzle,
        },
        {
            done: total_topics > 0,
            title: 'Add or generate your first video topic',
            description: 'Brainstorm with AI trends or enter your own editorial angle directly.',
            action: () => {
                setIdeaDrawerMode(hasAnyProvider ? 'ai' : 'manual');
                setIdeaDrawerOpen(true);
            },
            cta: 'New topic / Ideas',
            icon: Sparkles,
        },
    ];
    const showOnboardingChecklist = onboardingSteps.some((s) => !s.done);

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

            {/* Compact Studio Workspace Bar (always visible on mobile & desktop) */}
            <section className="mb-4 flex flex-col gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                    <h1 className="text-[20px] font-bold tracking-tight text-ink">Editorial Workbench</h1>
                    <p className="text-[12px] text-muted">
                        Research citations, approve scripts, verify media licenses, and render draft videos in one
                        place.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {/* Channel selector */}
                    <div className="flex min-w-0 items-center gap-1.5">
                        <label htmlFor="studio-channel" className="sr-only">
                            Active channel
                        </label>
                        <select
                            id="studio-channel"
                            title={activeChannel?.name}
                            value={selected_channel_id}
                            onChange={(e) => visitFilters({ channel: e.target.value, topic: undefined, page: 1 })}
                            className="min-h-9 max-w-[200px] truncate rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px] font-semibold text-ink max-sm:min-h-11"
                        >
                            {channels.length === 0 ? (
                                <option value="">No channels yet</option>
                            ) : (
                                channels.map((ch) => (
                                    <option key={ch.id} value={ch.id}>
                                        {ch.name}
                                    </option>
                                ))
                            )}
                        </select>
                    </div>

                    {/* Active AI Model selector (always reachable on mobile & desktop) */}
                    <div className="flex min-w-0 items-center gap-1.5">
                        <label htmlFor="studio-provider" className="sr-only">
                            AI model selection
                        </label>
                        <select
                            id="studio-provider"
                            value={selectedProviderId}
                            onChange={(e) => {
                                setSelectedProviderId(e.target.value);
                                setProviderPing(null);
                            }}
                            className="min-h-9 max-w-[230px] truncate rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px] text-ink max-sm:min-h-11"
                        >
                            <option value="">
                                {hasAnyProvider ? 'Model: Auto (recommended)' : 'No AI key configured'}
                            </option>
                            {providers
                                .filter((p) => p.is_active)
                                .map((p) => (
                                    <option key={p.id} value={p.id}>
                                        {p.display_name} · {p.model_name}
                                        {!p.supports_web_search ? ' (no web)' : ''}
                                    </option>
                                ))}
                        </select>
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
                                className="min-h-9 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-50 max-sm:min-h-11"
                            >
                                {testingProvider ? 'Testing…' : 'Test'}
                            </button>
                        )}
                    </div>

                    {canEdit && (
                        <button
                            type="button"
                            disabled={!selected_channel_id}
                            onClick={() => {
                                setIdeaDrawerMode(hasAnyProvider ? 'ai' : 'manual');
                                setIdeaDrawerOpen(true);
                            }}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-forest px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:opacity-50 max-sm:min-h-11"
                        >
                            <Plus className="size-4" />
                            <span>New topic / Ideas</span>
                        </button>
                    )}
                </div>
            </section>

            {providerPing && providerPing.id === selectedProvider?.id && (
                <p
                    role={providerPing.ok ? 'status' : 'alert'}
                    className={`mb-3 rounded-xl border px-3.5 py-2 text-[12px] font-medium ${
                        providerPing.ok
                            ? 'border-forest/25 bg-soft-forest text-forest-dark'
                            : 'border-crimson/25 bg-soft-crimson text-crimson'
                    }`}
                >
                    {selectedProvider.display_name}: {providerPing.text}
                </p>
            )}

            {/* 2-Pane Master-Detail Studio */}
            <div className="grid items-start gap-4 lg:grid-cols-[330px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)] xl:gap-5">
                {/* Left Pane: Topic Board */}
                <section
                    className={`flex min-w-0 flex-col rounded-2xl border border-line bg-surface p-4 lg:sticky lg:top-[72px] lg:max-h-[calc(100vh-88px)] ${
                        selected_detail ? 'hidden lg:flex' : 'flex'
                    }`}
                >
                    <div className="mb-3 flex items-center justify-between gap-2">
                        <h2 className="text-[14px] font-bold text-ink">
                            Topics{' '}
                            <span className="font-mono text-[12px] font-normal tabular-nums text-muted">
                                ({total_topics})
                            </span>
                        </h2>
                        <div className="flex items-center gap-1.5">
                            {hasActiveFilters && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSearchText('');
                                        visitFilters({ view: 'active', stage: 'all', q: '', page: 1 });
                                    }}
                                    className="rounded-lg px-2 py-1 text-[11px] font-semibold text-forest hover:bg-soft-forest"
                                >
                                    Clear filters
                                </button>
                            )}
                            {canEdit && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setBatchMode((prev) => !prev);
                                        setSelectedBatch(new Set());
                                    }}
                                    className={`min-h-8 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                        batchMode
                                            ? 'border-forest bg-soft-forest text-forest-dark'
                                            : 'border-line text-ink-secondary hover:text-ink'
                                    }`}
                                >
                                    {batchMode ? 'Done' : 'Bulk'}
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Standardized Segmented View Switcher */}
                    <div
                        role="group"
                        aria-label="Topic archive filter"
                        className="mb-3 grid grid-cols-3 gap-1 rounded-lg bg-surface-muted p-1"
                    >
                        {(['active', 'archived', 'all'] as const).map((v) => (
                            <button
                                key={v}
                                type="button"
                                aria-pressed={filters.view === v}
                                onClick={() =>
                                    visitFilters({
                                        view: v,
                                        stage: v === 'archived' ? 'all' : filters.stage,
                                        page: 1,
                                    })
                                }
                                className={`rounded-md py-1 text-[12px] font-semibold capitalize transition max-sm:min-h-9 ${
                                    filters.view === v ? 'bg-surface text-ink shadow-2xs' : 'text-muted hover:text-ink'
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
                                ref={searchInputRef}
                                type="search"
                                aria-label="Search topics"
                                value={searchText}
                                onChange={(e) => handleSearchChange(e.target.value)}
                                placeholder="Search title or angle… (press /)"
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
                                    disabled={selectedBatch.size === 0 || isPending('batch-archive')}
                                    onClick={() => handleBatch('archive')}
                                    className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2 py-1 font-medium disabled:opacity-50"
                                >
                                    {isPending('batch-archive') && <Loader2 className="size-3 animate-spin" />}
                                    Archive ({selectedBatch.size})
                                </button>
                                <button
                                    type="button"
                                    disabled={selectedBatch.size === 0 || isPending('batch-restore')}
                                    onClick={() => handleBatch('restore')}
                                    className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2 py-1 font-medium disabled:opacity-50"
                                >
                                    {isPending('batch-restore') && <Loader2 className="size-3 animate-spin" />}
                                    Restore
                                </button>
                            </div>
                        </div>
                    )}

                    <div className="slim-scroll max-h-[60vh] space-y-2 overflow-y-auto pt-0.5 pr-1 pb-1 lg:min-h-0 lg:flex-1 lg:max-h-none">
                        {topics.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-line-strong p-6 text-center text-[13px] text-muted">
                                {hasActiveFilters ? 'No topics match these filters.' : 'No topics in this channel yet.'}
                                {hasActiveFilters ? (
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
                                ) : (
                                    canEdit &&
                                    selected_channel_id && (
                                        <button
                                            type="button"
                                            onClick={() => setIdeaDrawerOpen(true)}
                                            className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-forest px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark"
                                        >
                                            <Plus className="size-3.5" />
                                            Create first topic
                                        </button>
                                    )
                                )}
                            </div>
                        ) : (
                            topics.map((topic) => {
                                const selected = selected_detail?.topic.id === topic.id;
                                const checked = selectedBatch.has(topic.id);
                                return (
                                    <div
                                        key={topic.id}
                                        className={`flex items-start gap-2 rounded-xl border p-3 transition-colors ${
                                            selected
                                                ? 'border-forest bg-soft-forest/55'
                                                : 'border-line bg-surface-subtle/60 hover:border-line-strong hover:bg-surface'
                                        }`}
                                    >
                                        {batchMode && (
                                            <input
                                                type="checkbox"
                                                aria-label={`Select topic ${topic.title}`}
                                                checked={checked}
                                                onChange={(e) => {
                                                    setSelectedBatch((prev) => {
                                                        const next = new Set(prev);
                                                        if (e.target.checked) next.add(topic.id);
                                                        else next.delete(topic.id);
                                                        return next;
                                                    });
                                                }}
                                                className="mt-1 size-4 shrink-0 rounded accent-forest"
                                            />
                                        )}
                                        <button
                                            type="button"
                                            aria-current={selected ? 'true' : undefined}
                                            onClick={() => visitFilters({ topic: topic.id })}
                                            className="min-w-0 flex-1 text-left"
                                        >
                                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                                                <StatusChip status={topic.status} />
                                                {topic.priority_score && (
                                                    <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-ink-secondary">
                                                        {topic.priority_score}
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

                    {/* Topic Board Pagination Footer */}
                    {total_topics > topics.length && (
                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-3 text-[12px]">
                            <span className="font-mono text-[11px] tabular-nums text-muted">
                                {rangeStart}–{rangeEnd} of {total_topics}
                            </span>
                            <div className="flex items-center gap-1">
                                <button
                                    type="button"
                                    disabled={filters.page <= 1}
                                    onClick={() => visitFilters({ page: filters.page - 1 })}
                                    aria-label="Previous topic page"
                                    className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                    <ChevronLeft className="size-3.5" />
                                    Prev
                                </button>
                                <button
                                    type="button"
                                    disabled={filters.page >= totalPages}
                                    onClick={() => visitFilters({ page: filters.page + 1 })}
                                    aria-label="Next topic page"
                                    className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                    Next
                                    <ChevronRight className="size-3.5" />
                                </button>
                            </div>
                        </div>
                    )}
                </section>

                {/* Right Pane: Focused Stage Workbench */}
                <section
                    id="detailPanel"
                    className={`min-w-0 space-y-4 ${selected_detail ? 'block' : 'hidden lg:block'}`}
                >
                    {!selected_detail ? (
                        <div className="rounded-2xl border border-line bg-surface p-6 sm:p-8">
                            {showOnboardingChecklist ? (
                                <div className="mx-auto max-w-2xl">
                                    <h2 className="text-[18px] font-bold tracking-tight text-ink">
                                        Get your studio ready
                                    </h2>
                                    <p className="mt-1 text-[13px] text-muted">
                                        Complete these four quick steps to take a video from idea to rendered draft.
                                    </p>
                                    <ol className="mt-5 space-y-2.5">
                                        {onboardingSteps.map((step) => {
                                            const Icon = step.icon;
                                            return (
                                                <li
                                                    key={step.title}
                                                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 ${
                                                        step.done
                                                            ? 'border-forest/25 bg-soft-forest/40'
                                                            : 'border-line bg-surface-subtle'
                                                    }`}
                                                >
                                                    <div className="flex min-w-0 items-start gap-3">
                                                        <div
                                                            className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg ${
                                                                step.done
                                                                    ? 'bg-forest text-white'
                                                                    : 'bg-surface text-forest ring-1 ring-line'
                                                            }`}
                                                        >
                                                            {step.done ? (
                                                                <Check className="size-4" />
                                                            ) : (
                                                                <Icon className="size-4" />
                                                            )}
                                                        </div>
                                                        <div className="min-w-0">
                                                            <p className="text-[13px] font-semibold text-ink">
                                                                {step.title}
                                                            </p>
                                                            <p className="text-[12px] text-muted">{step.description}</p>
                                                        </div>
                                                    </div>
                                                    {!step.done &&
                                                        (step.href ? (
                                                            <Link
                                                                href={step.href}
                                                                className="inline-flex min-h-9 shrink-0 items-center rounded-lg bg-forest px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark"
                                                            >
                                                                {step.cta}
                                                            </Link>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                onClick={step.action}
                                                                className="inline-flex min-h-9 shrink-0 items-center rounded-lg bg-forest px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark"
                                                            >
                                                                {step.cta}
                                                            </button>
                                                        ))}
                                                </li>
                                            );
                                        })}
                                    </ol>
                                </div>
                            ) : (
                                <div className="py-8 text-center">
                                    <Sparkles className="mx-auto mb-3 size-7 text-forest" />
                                    <h2 className="text-[17px] font-bold text-ink">Select a topic from the board</h2>
                                    <p className="mx-auto mt-1 max-w-md text-[13px] text-muted">
                                        Pick any topic on the left (or press{' '}
                                        <kbd className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px]">
                                            j
                                        </kbd>{' '}
                                        /{' '}
                                        <kbd className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px]">
                                            k
                                        </kbd>
                                        ) to open its active editorial stage.
                                    </p>
                                </div>
                            )}
                        </div>
                    ) : (
                        <>
                            {/* Topic Header + Unified Stage Switcher */}
                            <article className="rounded-2xl border border-line bg-surface p-5">
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => visitFilters({ topic: undefined })}
                                            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2.5 py-1 text-[12px] font-semibold text-ink-secondary hover:text-ink max-sm:min-h-11 lg:hidden"
                                        >
                                            <ArrowLeft className="size-3.5" />
                                            Topics
                                        </button>
                                        <StatusChip status={selected_detail.topic.status} />
                                        {selected_detail.topic.priority_score && (
                                            <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-ink-secondary">
                                                Score {selected_detail.topic.priority_score}
                                            </span>
                                        )}
                                    </div>

                                    {canEdit && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            {selected_detail.topic.status !== 'archived' && (
                                                <>
                                                    <button
                                                        type="button"
                                                        disabled={!hasAnyProvider || isPending('run-research')}
                                                        onClick={() =>
                                                            router.post(
                                                                `/topics/${selected_detail.topic.id}/research`,
                                                                { provider_config_id: selectedProviderId || null },
                                                                {
                                                                    preserveScroll: true,
                                                                    ...track('run-research'),
                                                                },
                                                            )
                                                        }
                                                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-ocean/30 bg-soft-ocean px-3 py-1.5 text-[12px] font-semibold text-ocean hover:bg-ocean hover:text-white disabled:opacity-50 max-sm:min-h-11"
                                                    >
                                                        {isPending('run-research') ? (
                                                            <Loader2 className="size-3.5 animate-spin" />
                                                        ) : (
                                                            <BookOpen className="size-3.5" />
                                                        )}
                                                        {isPending('run-research')
                                                            ? 'Researching…'
                                                            : selected_detail.research_brief
                                                              ? 'Refresh research'
                                                              : 'Run web research'}
                                                    </button>

                                                    {selected_detail.research_brief && (
                                                        <button
                                                            type="button"
                                                            disabled={!hasAnyProvider || isPending('draft-script')}
                                                            onClick={() =>
                                                                router.post(
                                                                    `/topics/${selected_detail.topic.id}/script`,
                                                                    { provider_config_id: selectedProviderId || null },
                                                                    {
                                                                        preserveScroll: true,
                                                                        ...track('draft-script'),
                                                                    },
                                                                )
                                                            }
                                                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-forest px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:opacity-50 max-sm:min-h-11"
                                                        >
                                                            {isPending('draft-script') ? (
                                                                <Loader2 className="size-3.5 animate-spin" />
                                                            ) : (
                                                                <FileText className="size-3.5" />
                                                            )}
                                                            {isPending('draft-script')
                                                                ? 'Drafting…'
                                                                : selected_detail.scripts.length > 0
                                                                  ? 'Draft new script'
                                                                  : 'Draft script'}
                                                        </button>
                                                    )}
                                                </>
                                            )}

                                            <button
                                                type="button"
                                                onClick={() => setEditingTopic((prev) => !prev)}
                                                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink max-sm:min-h-11"
                                            >
                                                <Pencil className="size-3.5" />
                                                {editingTopic ? 'Close' : 'Edit'}
                                            </button>

                                            <button
                                                type="button"
                                                disabled={isPending('archive-topic')}
                                                onClick={() => handleArchiveWithUndo(selected_detail.topic)}
                                                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-muted hover:text-ink disabled:opacity-50 max-sm:min-h-11"
                                            >
                                                {isPending('archive-topic') ? (
                                                    <Loader2 className="size-3.5 animate-spin" />
                                                ) : selected_detail.topic.status === 'archived' ? (
                                                    <RotateCcw className="size-3.5" />
                                                ) : (
                                                    <Archive className="size-3.5" />
                                                )}
                                                {selected_detail.topic.status === 'archived' ? 'Restore' : 'Archive'}
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {editingTopic ? (
                                    <form
                                        onSubmit={handleUpdateTopic}
                                        className="space-y-3 rounded-xl border border-line bg-surface-subtle p-4"
                                    >
                                        <div>
                                            <label
                                                htmlFor="edit-topic-title"
                                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                            >
                                                Topic title
                                            </label>
                                            <input
                                                id="edit-topic-title"
                                                required
                                                value={editTopicForm.data.title}
                                                onChange={(e) => editTopicForm.setData('title', e.target.value)}
                                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[14px] font-semibold"
                                            />
                                            {editTopicForm.errors.title && (
                                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                                    {editTopicForm.errors.title}
                                                </p>
                                            )}
                                        </div>
                                        <div>
                                            <label
                                                htmlFor="edit-topic-angle"
                                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                            >
                                                Angle / premise
                                            </label>
                                            <textarea
                                                id="edit-topic-angle"
                                                rows={2}
                                                required
                                                value={editTopicForm.data.angle}
                                                onChange={(e) => editTopicForm.setData('angle', e.target.value)}
                                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px]"
                                            />
                                            {editTopicForm.errors.angle && (
                                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                                    {editTopicForm.errors.angle}
                                                </p>
                                            )}
                                        </div>
                                        <div className="grid gap-3 sm:grid-cols-2">
                                            <div>
                                                <label
                                                    htmlFor="edit-topic-promise"
                                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                                >
                                                    Viewer promise (optional)
                                                </label>
                                                <textarea
                                                    id="edit-topic-promise"
                                                    rows={2}
                                                    value={editTopicForm.data.audience_promise}
                                                    onChange={(e) =>
                                                        editTopicForm.setData('audience_promise', e.target.value)
                                                    }
                                                    className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px]"
                                                />
                                            </div>
                                            <div>
                                                <label
                                                    htmlFor="edit-topic-rationale"
                                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                                >
                                                    Editorial rationale (optional)
                                                </label>
                                                <textarea
                                                    id="edit-topic-rationale"
                                                    rows={2}
                                                    value={editTopicForm.data.rationale}
                                                    onChange={(e) => editTopicForm.setData('rationale', e.target.value)}
                                                    className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px]"
                                                />
                                            </div>
                                        </div>
                                        <div className="flex justify-end gap-2">
                                            <button
                                                type="button"
                                                onClick={() => setEditingTopic(false)}
                                                className="min-h-9 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink-secondary"
                                            >
                                                Cancel
                                            </button>
                                            <button
                                                type="submit"
                                                disabled={editTopicForm.processing}
                                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-forest px-4 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                                            >
                                                {editTopicForm.processing && (
                                                    <Loader2 className="size-3.5 animate-spin" />
                                                )}
                                                {editTopicForm.processing ? 'Saving…' : 'Save topic'}
                                            </button>
                                        </div>
                                    </form>
                                ) : (
                                    <>
                                        <h2 className="text-[18px] font-bold tracking-tight text-ink">
                                            {selected_detail.topic.title}
                                        </h2>
                                        <p className="mt-1 text-[14px] text-ink-secondary">
                                            {selected_detail.topic.angle}
                                        </p>

                                        {(selected_detail.topic.audience_promise ||
                                            selected_detail.topic.rationale) && (
                                            <div className="mt-3 grid gap-3 border-t border-line pt-3 text-[13px] sm:grid-cols-2">
                                                {selected_detail.topic.audience_promise && (
                                                    <div>
                                                        <span className="text-[11px] font-semibold text-muted">
                                                            Viewer promise
                                                        </span>
                                                        <p className="mt-0.5 text-ink-secondary">
                                                            {selected_detail.topic.audience_promise}
                                                        </p>
                                                    </div>
                                                )}
                                                {selected_detail.topic.rationale && (
                                                    <div>
                                                        <span className="text-[11px] font-semibold text-muted">
                                                            Editorial rationale
                                                        </span>
                                                        <p className="mt-0.5 text-ink-secondary">
                                                            {selected_detail.topic.rationale}
                                                        </p>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </>
                                )}

                                {/* Unified Pipeline & Stage Switcher */}
                                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3.5">
                                    <div
                                        role="tablist"
                                        aria-label="Editorial stages"
                                        className="slim-scroll flex items-center gap-1 overflow-x-auto rounded-lg bg-surface-muted p-1"
                                    >
                                        {stageTabs
                                            .filter((t) => t.available)
                                            .map((tab) => {
                                                const active = workbenchTab === tab.id;
                                                return (
                                                    <button
                                                        key={tab.id}
                                                        type="button"
                                                        role="tab"
                                                        id={`stage-tab-${tab.id}`}
                                                        aria-selected={active}
                                                        aria-current={active ? 'step' : undefined}
                                                        aria-controls={`stage-panel-${tab.id}`}
                                                        onClick={() => setWorkbenchTab(tab.id)}
                                                        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-[12px] font-semibold transition max-sm:min-h-10 ${
                                                            active
                                                                ? 'bg-surface text-forest-dark shadow-2xs ring-1 ring-forest/20'
                                                                : 'text-ink-secondary hover:text-ink'
                                                        }`}
                                                    >
                                                        {tab.done && <CheckCircle2 className="size-3.5 text-forest" />}
                                                        <span>{tab.label}</span>
                                                    </button>
                                                );
                                            })}
                                    </div>

                                    {canEdit && (
                                        <button
                                            type="button"
                                            aria-expanded={showYtIngest}
                                            onClick={() => setShowYtIngest((prev) => !prev)}
                                            className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-line bg-surface-subtle px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:border-line-strong hover:text-ink"
                                        >
                                            <Video className="size-3.5 text-forest" />
                                            Import YouTube reference
                                        </button>
                                    )}
                                </div>

                                {canEdit && showYtIngest && (
                                    <form
                                        onSubmit={(e) => {
                                            e.preventDefault();
                                            if (!ytIngestUrl.trim()) return;
                                            router.post(
                                                `/topics/${selected_detail.topic.id}/ingest-youtube`,
                                                { url: ytIngestUrl.trim() },
                                                {
                                                    preserveScroll: true,
                                                    ...track('yt-ingest'),
                                                    onSuccess: () => {
                                                        setYtIngestUrl('');
                                                        setShowYtIngest(false);
                                                    },
                                                },
                                            );
                                        }}
                                        className="mt-3 flex flex-wrap gap-2 rounded-xl border border-line bg-surface-subtle p-3"
                                    >
                                        <input
                                            type="url"
                                            required
                                            aria-label="YouTube reference URL"
                                            value={ytIngestUrl}
                                            onChange={(e) => setYtIngestUrl(e.target.value)}
                                            placeholder="https://www.youtube.com/watch?v=… (imports transcript & stats into Research)"
                                            className="min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[12px]"
                                        />
                                        <button
                                            type="submit"
                                            disabled={isPending('yt-ingest') || !ytIngestUrl.trim()}
                                            className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg bg-forest px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:opacity-50"
                                        >
                                            {isPending('yt-ingest') && <Loader2 className="size-3.5 animate-spin" />}
                                            {isPending('yt-ingest') ? 'Importing…' : 'Import transcript'}
                                        </button>
                                    </form>
                                )}
                            </article>

                            {/* Stage Panel: Research */}
                            <div
                                role="tabpanel"
                                id={`stage-panel-${workbenchTab}`}
                                aria-labelledby={`stage-tab-${workbenchTab}`}
                                className="space-y-4"
                            >
                                {(workbenchTab === 'research' || workbenchTab === 'all') &&
                                    (selected_detail.research_brief ? (
                                        <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <h3 className="text-[15px] font-bold text-ink">
                                                        Research &amp; Fact Check
                                                    </h3>
                                                    <StatusChip
                                                        status={selected_detail.research_brief.fact_check_status}
                                                    />
                                                    {selected_detail.research_brief.model_name && (
                                                        <span className="font-mono text-[11px] text-muted">
                                                            {selected_detail.research_brief.model_name}
                                                        </span>
                                                    )}
                                                </div>

                                                {canReview && (
                                                    <div
                                                        role="group"
                                                        aria-label="Fact check status"
                                                        className="inline-flex items-center gap-1 rounded-lg bg-surface-muted p-1"
                                                    >
                                                        {(
                                                            [
                                                                {
                                                                    value: 'verified',
                                                                    label: 'Verified',
                                                                    icon: CheckCircle2,
                                                                    activeClass:
                                                                        'bg-surface text-forest-dark shadow-2xs',
                                                                },
                                                                {
                                                                    value: 'flagged',
                                                                    label: 'Flagged',
                                                                    icon: Flag,
                                                                    activeClass: 'bg-surface text-crimson shadow-2xs',
                                                                },
                                                                {
                                                                    value: 'needs_human_verification',
                                                                    label: 'Needs review',
                                                                    icon: XCircle,
                                                                    activeClass: 'bg-surface text-amber shadow-2xs',
                                                                },
                                                            ] as const
                                                        ).map((opt) => {
                                                            const Icon = opt.icon;
                                                            const isCurrent =
                                                                selected_detail.research_brief!.fact_check_status ===
                                                                opt.value;
                                                            const pendingKey = `fc-${opt.value}`;
                                                            return (
                                                                <button
                                                                    key={opt.value}
                                                                    type="button"
                                                                    disabled={isCurrent || isPending(pendingKey)}
                                                                    aria-pressed={isCurrent}
                                                                    onClick={() =>
                                                                        router.patch(
                                                                            `/research-briefs/${selected_detail.research_brief!.id}/verify`,
                                                                            { fact_check_status: opt.value },
                                                                            {
                                                                                preserveScroll: true,
                                                                                ...track(pendingKey),
                                                                            },
                                                                        )
                                                                    }
                                                                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                                                                        isCurrent
                                                                            ? `${opt.activeClass} cursor-default`
                                                                            : 'text-muted hover:text-ink disabled:opacity-50'
                                                                    }`}
                                                                >
                                                                    {isPending(pendingKey) ? (
                                                                        <Loader2 className="size-3 animate-spin" />
                                                                    ) : (
                                                                        <Icon className="size-3" />
                                                                    )}
                                                                    {opt.label}
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </div>

                                            <div className="rounded-xl border border-line bg-surface-subtle p-4">
                                                <p className="max-w-[72ch] text-[14px] leading-relaxed text-ink">
                                                    {selected_detail.research_brief.summary}
                                                </p>
                                            </div>

                                            {selected_detail.research_brief.uncertainty_notes &&
                                                selected_detail.research_brief.uncertainty_notes.length > 0 && (
                                                    <div className="rounded-xl border border-amber/30 bg-soft-amber/60 p-3.5 text-[13px] text-amber">
                                                        <div className="flex items-center gap-1.5 font-bold">
                                                            <AlertCircle className="size-4 shrink-0" />
                                                            <span>Unresolved uncertainties to verify</span>
                                                        </div>
                                                        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[12px]">
                                                            {selected_detail.research_brief.uncertainty_notes.map(
                                                                (note, i) => (
                                                                    <li key={i}>{note}</li>
                                                                ),
                                                            )}
                                                        </ul>
                                                    </div>
                                                )}

                                            {selected_detail.research_brief.key_facts?.length > 0 && (
                                                <div>
                                                    <h4 className="mb-2 text-[13px] font-bold text-ink">
                                                        Key claims to fact-check
                                                    </h4>
                                                    <ul className="space-y-2">
                                                        {selected_detail.research_brief.key_facts.map((fact, idx) => (
                                                            <li
                                                                key={idx}
                                                                className="rounded-xl border border-line bg-surface-subtle p-3 text-[13px]"
                                                            >
                                                                <div className="flex flex-wrap items-start justify-between gap-2">
                                                                    <span className="font-medium text-ink">
                                                                        {fact.claim}
                                                                    </span>
                                                                    <div className="flex shrink-0 items-center gap-1.5">
                                                                        {fact.verification_needed && (
                                                                            <span className="rounded bg-soft-amber px-2 py-0.5 text-[11px] font-semibold text-amber">
                                                                                Needs check
                                                                            </span>
                                                                        )}
                                                                        <span
                                                                            className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold capitalize ${confidenceBadgeStyle(
                                                                                fact.confidence,
                                                                            )}`}
                                                                        >
                                                                            {fact.confidence}
                                                                        </span>
                                                                    </div>
                                                                </div>
                                                                {fact.suggested_primary_source && (
                                                                    <p className="mt-1 text-[12px] text-muted">
                                                                        Primary source lead:{' '}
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
                                                    <h4 className="mb-1.5 text-[13px] font-bold text-ink">
                                                        Cited web pages (
                                                        {selected_detail.research_brief.citations?.length ?? 0})
                                                    </h4>
                                                    {selected_detail.research_brief.citations?.length > 0 ? (
                                                        <ul className="space-y-1.5 text-[12px]">
                                                            {selected_detail.research_brief.citations.map((c, idx) => (
                                                                <li key={idx}>
                                                                    <a
                                                                        href={c.url}
                                                                        target="_blank"
                                                                        rel="noreferrer"
                                                                        className="inline-flex max-w-full items-center gap-1 text-forest hover:underline"
                                                                    >
                                                                        <ExternalLink className="size-3 shrink-0" />
                                                                        <span className="truncate">
                                                                            {c.title || c.url}
                                                                        </span>
                                                                    </a>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    ) : (
                                                        <p className="text-[12px] text-muted">
                                                            No web citations returned for this brief.
                                                        </p>
                                                    )}
                                                </div>

                                                <div>
                                                    <h4 className="mb-1.5 text-[13px] font-bold text-ink">
                                                        Follow-up source leads
                                                    </h4>
                                                    {selected_detail.research_brief.source_leads?.length > 0 ? (
                                                        <ul className="space-y-1.5 text-[12px]">
                                                            {selected_detail.research_brief.source_leads.map(
                                                                (lead, idx) => (
                                                                    <li
                                                                        key={idx}
                                                                        className="rounded-lg border border-line bg-surface-subtle p-2.5"
                                                                    >
                                                                        <span className="font-semibold text-ink">
                                                                            {lead.publisher_or_institution}
                                                                        </span>
                                                                        <span className="block font-mono text-[11px] text-muted">
                                                                            Query: {lead.search_query}
                                                                        </span>
                                                                    </li>
                                                                ),
                                                            )}
                                                        </ul>
                                                    ) : (
                                                        <p className="text-[12px] text-muted">None listed.</p>
                                                    )}
                                                </div>
                                            </div>
                                        </section>
                                    ) : (
                                        <section className="rounded-2xl border border-dashed border-line-strong bg-surface p-8 text-center">
                                            <BookOpen className="mx-auto mb-2.5 size-6 text-forest" />
                                            <h3 className="text-[15px] font-bold text-ink">No research brief yet</h3>
                                            <p className="mx-auto mt-1 max-w-md text-[13px] text-muted">
                                                Run web research to gather cited claims and source leads before drafting
                                                your script.
                                            </p>
                                            {canEdit && selected_detail.topic.status !== 'archived' && (
                                                <button
                                                    type="button"
                                                    disabled={!hasAnyProvider || isPending('run-research')}
                                                    onClick={() =>
                                                        router.post(
                                                            `/topics/${selected_detail.topic.id}/research`,
                                                            { provider_config_id: selectedProviderId || null },
                                                            {
                                                                preserveScroll: true,
                                                                ...track('run-research'),
                                                            },
                                                        )
                                                    }
                                                    className="mt-4 inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-50"
                                                >
                                                    {isPending('run-research') ? (
                                                        <Loader2 className="size-4 animate-spin" />
                                                    ) : (
                                                        <BookOpen className="size-4" />
                                                    )}
                                                    {isPending('run-research')
                                                        ? 'Queueing research…'
                                                        : 'Run web research'}
                                                </button>
                                            )}
                                        </section>
                                    ))}

                                {/* Stage Panel: Script */}
                                {(workbenchTab === 'script' || workbenchTab === 'all') &&
                                    (selected_detail.scripts.length > 0 ? (
                                        <ScriptPanel
                                            scripts={selected_detail.scripts}
                                            selectedProviderId={selectedProviderId}
                                            canEdit={canEdit}
                                            canReview={canReview}
                                            isProductionActive={isProductionActive}
                                        />
                                    ) : (
                                        workbenchTab === 'script' && (
                                            <section className="rounded-2xl border border-dashed border-line-strong bg-surface p-8 text-center">
                                                <FileText className="mx-auto mb-2.5 size-6 text-forest" />
                                                <h3 className="text-[15px] font-bold text-ink">
                                                    Ready to draft script
                                                </h3>
                                                <p className="mx-auto mt-1 max-w-md text-[13px] text-muted">
                                                    Your research brief is ready. Generate a structured A/V narration
                                                    script with hook and visual beats.
                                                </p>
                                                {canEdit && selected_detail.research_brief && (
                                                    <button
                                                        type="button"
                                                        disabled={!hasAnyProvider || isPending('draft-script')}
                                                        onClick={() =>
                                                            router.post(
                                                                `/topics/${selected_detail.topic.id}/script`,
                                                                { provider_config_id: selectedProviderId || null },
                                                                {
                                                                    preserveScroll: true,
                                                                    ...track('draft-script'),
                                                                },
                                                            )
                                                        }
                                                        className="mt-4 inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-50"
                                                    >
                                                        {isPending('draft-script') ? (
                                                            <Loader2 className="size-4 animate-spin" />
                                                        ) : (
                                                            <FileText className="size-4" />
                                                        )}
                                                        {isPending('draft-script') ? 'Queueing draft…' : 'Draft script'}
                                                    </button>
                                                )}
                                            </section>
                                        )
                                    ))}

                                {/* Stage Panel: Production */}
                                {(workbenchTab === 'production' || workbenchTab === 'all') && (
                                    <ProductionPanel
                                        approvedScript={approvedScript}
                                        project={currentProject}
                                        selectedProviderId={selectedProviderId}
                                        plugins={plugins}
                                        youtubeBinding={youtube_binding}
                                        youtubeVideos={selected_detail.youtube_videos ?? []}
                                        canEdit={canEdit}
                                        canReview={canReview}
                                        topicTitle={selected_detail.topic.title}
                                    />
                                )}
                            </div>
                        </>
                    )}
                </section>
            </div>

            {/* Slide-over Drawer: AI Idea Generator & Manual Topic Entry */}
            <SlideOverDrawer
                open={ideaDrawerOpen}
                title="Add to Topic Board"
                subtitle={activeChannel ? `Channel: ${activeChannel.name}` : 'Select a channel first'}
                onClose={() => setIdeaDrawerOpen(false)}
            >
                <div
                    role="tablist"
                    aria-label="Topic creation mode"
                    className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-surface-muted p-1"
                >
                    <button
                        type="button"
                        role="tab"
                        aria-selected={ideaDrawerMode === 'ai'}
                        onClick={() => setIdeaDrawerMode('ai')}
                        className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md text-[12px] font-semibold transition ${
                            ideaDrawerMode === 'ai' ? 'bg-surface text-ink shadow-2xs' : 'text-muted hover:text-ink'
                        }`}
                    >
                        <Sparkles className="size-3.5 text-forest" />
                        Generate with AI
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={ideaDrawerMode === 'manual'}
                        onClick={() => setIdeaDrawerMode('manual')}
                        className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md text-[12px] font-semibold transition ${
                            ideaDrawerMode === 'manual' ? 'bg-surface text-ink shadow-2xs' : 'text-muted hover:text-ink'
                        }`}
                    >
                        <Pencil className="size-3.5 text-forest" />
                        Add manually
                    </button>
                </div>

                {ideaDrawerMode === 'ai' ? (
                    <form onSubmit={handleGenerate} className="space-y-4">
                        {!hasAnyProvider && (
                            <div
                                role="alert"
                                className="rounded-xl border border-amber/30 bg-soft-amber p-3 text-[12px] text-amber"
                            >
                                Connect an API key or Ollama endpoint in{' '}
                                <Link href="/providers" className="font-semibold underline">
                                    AI Keys
                                </Link>{' '}
                                before generating ideas, or switch to <strong>Add manually</strong>.
                            </div>
                        )}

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
                                <label htmlFor="gen-niche" className="text-[12px] font-semibold text-ink-secondary">
                                    Niche / theme
                                </label>
                                {activeChannel && genForm.data.niche !== activeChannel.niche && (
                                    <button
                                        type="button"
                                        onClick={() => genForm.setData('niche', activeChannel.niche)}
                                        className="text-[11px] font-semibold text-forest hover:underline"
                                    >
                                        Reset to channel default
                                    </button>
                                )}
                            </div>
                            <textarea
                                id="gen-niche"
                                rows={2}
                                required
                                value={genForm.data.niche}
                                onChange={(e) => genForm.setData('niche', e.target.value)}
                                className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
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
                                Target audience
                            </label>
                            <input
                                id="gen-audience"
                                value={genForm.data.audience}
                                onChange={(e) => genForm.setData('audience', e.target.value)}
                                className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                            />
                            {genForm.errors.audience && (
                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                    {genForm.errors.audience}
                                </p>
                            )}
                        </div>

                        <div>
                            <span className="mb-1.5 block text-[12px] font-semibold text-ink-secondary">
                                Number of ideas
                            </span>
                            <div
                                role="group"
                                aria-label="Number of ideas"
                                className="grid grid-cols-4 gap-1 rounded-lg bg-surface-muted p-1"
                            >
                                {[3, 5, 8, 10].map((n) => {
                                    const active = genForm.data.count === n;
                                    return (
                                        <button
                                            key={n}
                                            type="button"
                                            aria-pressed={active}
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
                            <span>{genForm.processing ? 'Queueing…' : `Generate ${genForm.data.count} ideas`}</span>
                        </button>
                    </form>
                ) : (
                    <form onSubmit={handleManualCreate} className="space-y-3.5">
                        <div>
                            <label
                                htmlFor="manual-title"
                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                            >
                                Video topic title
                            </label>
                            <input
                                id="manual-title"
                                required
                                value={manualForm.data.title}
                                onChange={(e) => manualForm.setData('title', e.target.value)}
                                placeholder="Why Solid-State Batteries Keep Slipping to 2028"
                                className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                            />
                            {manualForm.errors.title && (
                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                    {manualForm.errors.title}
                                </p>
                            )}
                        </div>
                        <div>
                            <label
                                htmlFor="manual-angle"
                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                            >
                                Editorial angle / premise
                            </label>
                            <textarea
                                id="manual-angle"
                                rows={3}
                                required
                                value={manualForm.data.angle}
                                onChange={(e) => manualForm.setData('angle', e.target.value)}
                                placeholder="Break down manufacturing yield bottlenecks vs lab energy density headlines."
                                className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                            />
                            {manualForm.errors.angle && (
                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                    {manualForm.errors.angle}
                                </p>
                            )}
                        </div>
                        <div>
                            <label
                                htmlFor="manual-promise"
                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                            >
                                Viewer promise (optional)
                            </label>
                            <textarea
                                id="manual-promise"
                                rows={2}
                                value={manualForm.data.audience_promise}
                                onChange={(e) => manualForm.setData('audience_promise', e.target.value)}
                                placeholder="Viewers learn the exact 3 bottlenecks separating lab demos from mass production."
                                className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                            />
                        </div>
                        <div>
                            <label
                                htmlFor="manual-rationale"
                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                            >
                                Editorial rationale (optional)
                            </label>
                            <textarea
                                id="manual-rationale"
                                rows={2}
                                value={manualForm.data.rationale}
                                onChange={(e) => manualForm.setData('rationale', e.target.value)}
                                placeholder="High evergreen search demand; strong visual explainer potential."
                                className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                            />
                        </div>
                        <button
                            type="submit"
                            disabled={manualForm.processing || !selected_channel_id}
                            className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-50"
                        >
                            {manualForm.processing ? (
                                <Loader2 className="size-4 animate-spin" />
                            ) : (
                                <Plus className="size-4" />
                            )}
                            <span>{manualForm.processing ? 'Adding…' : 'Add topic to board'}</span>
                        </button>
                    </form>
                )}
            </SlideOverDrawer>
        </StudioLayout>
    );
}
