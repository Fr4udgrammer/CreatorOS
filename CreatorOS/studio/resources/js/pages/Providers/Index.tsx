import { Head, router, useForm, usePage } from '@inertiajs/react';
import {
    Activity,
    AlertTriangle,
    CheckCircle2,
    Eye,
    EyeOff,
    Gauge,
    KeyRound,
    Loader2,
    Power,
    PowerOff,
    RefreshCw,
    Sparkles,
    Star,
    Trash2,
    Zap,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import StudioLayout from '../../layouts/StudioLayout';
import { csrfHeaders } from '../../lib/csrf';
import type {
    ProviderCatalogMeta,
    ProviderKind,
    ProviderUsageSummary,
    PublicAIProvider,
    SharedPageProps,
} from '../../types/creatoros';

interface Props {
    providers: PublicAIProvider[];
    usage_summary?: ProviderUsageSummary;
    env_fallback_configured: boolean;
    env_fallback_model: string | null;
    catalog: Record<ProviderKind, ProviderCatalogMeta>;
}

function formatCompactNumber(value: number): string {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
    if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
    return String(value);
}

function formatRelativeTime(iso: string | null): string {
    if (!iso) return 'Never used';
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    return `${Math.floor(diffHr / 24)}d ago`;
}

function usageBarColor(pct: number): string {
    if (pct >= 100) return 'bg-crimson';
    if (pct >= 80) return 'bg-amber';
    return 'bg-forest';
}

interface QuickPreset {
    label: string;
    provider: ProviderKind;
    base_url: string;
    model: string;
    requiresKey: boolean;
    badge?: string;
    suggestedModels?: string[];
    helperText?: string;
}

const QUICK_PRESETS: QuickPreset[] = [
    {
        label: 'Ollama',
        provider: 'ollama',
        base_url: 'http://host.docker.internal:11434',
        model: 'llama3.1:8b',
        requiresKey: false,
        badge: 'No key',
        suggestedModels: ['llama3.1:8b', 'qwen2.5:14b', 'mistral:7b', 'gemma3:12b'],
        helperText: 'Use localhost outside Docker or host.docker.internal inside Docker.',
    },
    {
        label: 'LM Studio',
        provider: 'openai_compatible',
        base_url: 'http://host.docker.internal:1234/v1',
        model: '',
        requiresKey: false,
        badge: 'No key',
        suggestedModels: [],
        helperText: 'Start LM Studio local server, then click "Fetch live models".',
    },
    {
        label: 'Groq',
        provider: 'openai_compatible',
        base_url: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        requiresKey: true,
        suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    },
    {
        label: 'OpenRouter',
        provider: 'openai_compatible',
        base_url: 'https://openrouter.ai/api/v1',
        model: 'openai/gpt-4.1-mini',
        requiresKey: true,
        suggestedModels: ['openai/gpt-4.1-mini', 'anthropic/claude-sonnet-4'],
    },
];

const PRESET_LABELS = new Set(QUICK_PRESETS.map((p) => p.label));

export default function ProvidersIndex({
    providers,
    usage_summary,
    env_fallback_configured,
    env_fallback_model,
    catalog,
}: Props) {
    const user = usePage<SharedPageProps>().props.auth.user;
    const canEdit = user?.role === 'admin' || user?.role === 'editor';

    const [editingId, setEditingId] = useState<string | null>(null);
    const [activePreset, setActivePreset] = useState<string | null>(null);
    const [showKey, setShowKey] = useState(false);
    const [liveModels, setLiveModels] = useState<string[]>([]);
    const [modelsLoading, setModelsLoading] = useState(false);
    const [modelsError, setModelsError] = useState<string | null>(null);
    const [testingId, setTestingId] = useState<string | null>(null);
    const [togglingId, setTogglingId] = useState<string | null>(null);
    const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
    const [localToast, setLocalToast] = useState<string | null>(null);

    const form = useForm<{
        provider: ProviderKind;
        display_name: string;
        model_name: string;
        api_key: string;
        base_url: string;
        is_default: boolean;
        daily_request_limit: number | null;
        daily_token_limit: number | null;
    }>({
        provider: 'openai',
        display_name: '',
        model_name: catalog.openai?.suggested_models[0] ?? 'gpt-4.1-mini',
        api_key: '',
        base_url: '',
        is_default: true,
        daily_request_limit: null,
        daily_token_limit: null,
    });

    const currentMeta = catalog[form.data.provider];
    const selectedPreset = activePreset ? (QUICK_PRESETS.find((p) => p.label === activePreset) ?? null) : null;
    const suggestedModels =
        liveModels.length > 0
            ? liveModels
            : selectedPreset?.suggestedModels !== undefined
              ? selectedPreset.suggestedModels
              : (currentMeta?.suggested_models ?? []);

    function selectProviderType(next: ProviderKind) {
        const meta = catalog[next];
        setActivePreset(null);
        setLiveModels([]);
        setModelsError(null);
        form.setData((prev) => ({
            ...prev,
            provider: next,
            base_url: meta?.default_base_url ?? '',
            model_name: editingId ? prev.model_name : (meta?.suggested_models[0] ?? ''),
        }));
    }

    function startEdit(p: PublicAIProvider) {
        setEditingId(p.id);
        setActivePreset(null);
        setLiveModels([]);
        setModelsError(null);
        form.setData({
            provider: p.provider,
            display_name: p.display_name,
            model_name: p.model_name,
            api_key: '',
            base_url: p.base_url,
            is_default: p.is_default,
            daily_request_limit: p.daily_request_limit ?? null,
            daily_token_limit: p.daily_token_limit ?? null,
        });
    }

    function toggleProviderActive(p: PublicAIProvider) {
        const nextActive = !p.is_active;
        setTogglingId(p.id);
        router.patch(
            `/providers/${p.id}`,
            { is_active: nextActive },
            {
                preserveScroll: true,
                onSuccess: () => {
                    setLocalToast(
                        nextActive
                            ? `Enabled ${p.display_name}.`
                            : `Disabled ${p.display_name}. Jobs will skip this key.`,
                    );
                },
                onError: () => {
                    setLocalToast(`Could not ${nextActive ? 'enable' : 'disable'} ${p.display_name}.`);
                },
                onFinish: () => setTogglingId(null),
            },
        );
    }

    function applyPreset(preset: QuickPreset) {
        setActivePreset(preset.label);
        setLiveModels([]);
        setModelsError(null);
        form.clearErrors();
        form.setData((prev) => {
            const trimmedName = prev.display_name.trim();
            const shouldReplaceName = trimmedName === '' || PRESET_LABELS.has(trimmedName);
            return {
                ...prev,
                provider: preset.provider,
                base_url: preset.base_url,
                model_name: preset.model,
                display_name: shouldReplaceName ? preset.label : prev.display_name,
            };
        });
    }

    function toggleLocalHost() {
        const current = form.data.base_url;
        if (current.includes('host.docker.internal')) {
            form.setData('base_url', current.replace('host.docker.internal', 'localhost'));
        } else if (current.includes('localhost')) {
            form.setData('base_url', current.replace('localhost', 'host.docker.internal'));
        }
    }

    function resetForm() {
        setEditingId(null);
        setActivePreset(null);
        setLiveModels([]);
        setModelsError(null);
        form.clearErrors();
        form.setData({
            provider: 'openai',
            display_name: '',
            model_name: catalog.openai?.suggested_models[0] ?? 'gpt-4.1-mini',
            api_key: '',
            base_url: '',
            is_default: true,
            daily_request_limit: null,
            daily_token_limit: null,
        });
    }

    function handleSubmit(e: FormEvent) {
        e.preventDefault();
        if (editingId) {
            form.patch(`/providers/${editingId}`, {
                preserveScroll: true,
                onSuccess: () => {
                    setLocalToast('AI provider updated.');
                    resetForm();
                },
                onError: (errors) => {
                    const message = Object.values(errors).filter(Boolean).join(' ');
                    setLocalToast(message || 'Could not update the AI provider.');
                },
                onHttpException: (response) => {
                    setLocalToast(`Could not update the AI provider (HTTP ${response.status}).`);
                },
                onNetworkError: () => {
                    setLocalToast('Could not reach the server to update the AI provider.');
                },
            });
        } else {
            form.post('/providers', {
                preserveScroll: true,
                onSuccess: () => {
                    setLocalToast('AI provider saved.');
                    resetForm();
                },
                onError: (errors) => {
                    const message = Object.values(errors).filter(Boolean).join(' ');
                    setLocalToast(message || 'Could not save the AI provider.');
                },
                onHttpException: (response) => {
                    setLocalToast(`Could not save the AI provider (HTTP ${response.status}).`);
                },
                onNetworkError: () => {
                    setLocalToast('Could not reach the server to save the AI provider.');
                },
            });
        }
    }

    async function fetchLiveModels() {
        setModelsLoading(true);
        setModelsError(null);
        try {
            const res = await fetch('/providers/models', {
                method: 'POST',
                headers: csrfHeaders(),
                body: JSON.stringify({
                    provider: form.data.provider,
                    base_url: form.data.base_url,
                    api_key: form.data.api_key,
                    provider_id: editingId,
                }),
            });
            const body = await res.json();
            if (!res.ok) {
                setModelsError(body.message || body.detail || 'Could not fetch models.');
                return;
            }
            const list: string[] = Array.isArray(body.models) ? body.models : [];
            setLiveModels(list);
            if (list.length > 0 && !list.includes(form.data.model_name)) {
                form.setData('model_name', list[0]);
            }
            setLocalToast(`Loaded ${list.length} model(s) from ${currentMeta?.label ?? form.data.provider}.`);
        } catch (err) {
            setModelsError(err instanceof Error ? err.message : 'Network error loading models');
        } finally {
            setModelsLoading(false);
        }
    }

    async function testConnection(p: PublicAIProvider) {
        setTestingId(p.id);
        try {
            const res = await fetch(`/providers/${p.id}/test`, {
                method: 'POST',
                headers: csrfHeaders(),
            });
            const body = await res.json();
            if (!res.ok) {
                setTestResults((prev) => ({
                    ...prev,
                    [p.id]: { ok: false, text: body.message || body.detail || 'Connection failed' },
                }));
                return;
            }
            const r = body.result;
            setTestResults((prev) => ({
                ...prev,
                [p.id]: {
                    ok: Boolean(r?.ok),
                    text: `Connected (${r?.latency_ms ?? 0}ms · ${r?.model_name ?? p.model_name})`,
                },
            }));
        } catch (err) {
            setTestResults((prev) => ({
                ...prev,
                [p.id]: { ok: false, text: err instanceof Error ? err.message : 'Connection failed' },
            }));
        } finally {
            setTestingId(null);
        }
    }

    return (
        <StudioLayout activeNav="providers" localToast={localToast} onClearLocalToast={() => setLocalToast(null)}>
            <Head title="AI Providers — CreatorOS" />

            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-[20px] font-bold tracking-tight">AI Providers &amp; Keys</h1>
                    <p className="text-[13px] text-muted">
                        API keys are AES-256 encrypted at rest via{' '}
                        <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[11px]">APP_KEY</code> and
                        never returned in full.
                    </p>
                </div>
                {env_fallback_configured && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-forest/25 bg-soft-forest px-3 py-1.5 text-[12px] font-medium text-forest-dark">
                        <CheckCircle2 className="size-3.5" />
                        Env fallback active ({env_fallback_model})
                    </span>
                )}
            </div>

            {usage_summary && (
                <section
                    aria-label="AI Usage Overview"
                    className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4"
                >
                    <div className="rounded-xl border border-line bg-surface px-4 py-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-muted">
                            <span>Active Keys</span>
                            <Power className="size-3.5 text-forest" />
                        </div>
                        <div className="mt-1 flex items-baseline gap-2">
                            <span className="font-mono text-[20px] font-bold tabular-nums text-ink">
                                {usage_summary.active_providers}
                            </span>
                            {usage_summary.disabled_providers > 0 && (
                                <span className="text-[11px] text-muted">
                                    {usage_summary.disabled_providers} disabled
                                </span>
                            )}
                        </div>
                    </div>
                    <div className="rounded-xl border border-line bg-surface px-4 py-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-muted">
                            <span>Requests Today</span>
                            <Activity className="size-3.5 text-forest" />
                        </div>
                        <div className="mt-1 flex items-baseline gap-2">
                            <span className="font-mono text-[20px] font-bold tabular-nums text-ink">
                                {usage_summary.requests_today}
                            </span>
                            {usage_summary.failed_today > 0 && (
                                <span className="text-[11px] font-medium text-crimson">
                                    {usage_summary.failed_today} failed
                                </span>
                            )}
                        </div>
                    </div>
                    <div className="rounded-xl border border-line bg-surface px-4 py-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-muted">
                            <span>Tokens Today</span>
                            <Gauge className="size-3.5 text-forest" />
                        </div>
                        <div className="mt-1 flex items-baseline gap-2">
                            <span className="font-mono text-[20px] font-bold tabular-nums text-ink">
                                {formatCompactNumber(usage_summary.tokens_today)}
                            </span>
                            <span className="text-[11px] text-muted">UTC day</span>
                        </div>
                    </div>
                    <div className="rounded-xl border border-line bg-surface px-4 py-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-muted">
                            <span>30-Day Usage</span>
                            <Sparkles className="size-3.5 text-forest" />
                        </div>
                        <div className="mt-1 flex items-baseline gap-2">
                            <span className="font-mono text-[20px] font-bold tabular-nums text-ink">
                                {formatCompactNumber(usage_summary.tokens_30d)}
                            </span>
                            <span className="text-[11px] text-muted">
                                {usage_summary.requests_30d} runs
                            </span>
                        </div>
                    </div>
                </section>
            )}

            <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
                <section className="space-y-3">
                    {providers.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-8 text-center text-muted">
                            No database-stored AI providers configured yet. Add one on the right or configure{' '}
                            <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[11px]">
                                OPENAI_API_KEY
                            </code>{' '}
                            in <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[11px]">.env</code>.
                        </div>
                    ) : (
                        providers.map((p) => {
                            const meta = catalog[p.provider];
                            const test = testResults[p.id];
                            const usage = p.usage;
                            const reqPct =
                                p.daily_request_limit && usage
                                    ? Math.min(100, Math.round((usage.requests_today / p.daily_request_limit) * 100))
                                    : null;
                            const tokPct =
                                p.daily_token_limit && usage
                                    ? Math.min(100, Math.round((usage.tokens_today / p.daily_token_limit) * 100))
                                    : null;
                            return (
                                <article
                                    key={p.id}
                                    className={`rounded-2xl border p-5 transition ${
                                        p.is_active
                                            ? 'border-line bg-surface hover:border-line-strong'
                                            : 'border-dashed border-line-strong bg-surface-subtle/60 opacity-80'
                                    }`}
                                >
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <KeyRound
                                                    className={`size-4 ${p.is_active ? 'text-forest' : 'text-muted'}`}
                                                />
                                                <h2 className="text-[15px] font-bold text-ink">{p.display_name}</h2>
                                                <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-ink-secondary">
                                                    {meta?.label ?? p.provider}
                                                </span>
                                                <span
                                                    className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                                                        p.supports_web_search
                                                            ? 'bg-soft-forest text-forest-dark'
                                                            : 'bg-surface-muted text-muted'
                                                    }`}
                                                >
                                                    {p.supports_web_search ? 'Web research' : 'No web search'}
                                                </span>
                                                {p.is_default && (
                                                    <span className="inline-flex items-center gap-1 rounded bg-soft-forest px-2 py-0.5 text-[11px] font-semibold text-forest-dark">
                                                        <Star className="size-3 fill-current" />
                                                        Default
                                                    </span>
                                                )}
                                                {!p.is_active && (
                                                    <span className="rounded bg-soft-crimson px-2 py-0.5 text-[11px] font-semibold text-crimson">
                                                        Disabled
                                                    </span>
                                                )}
                                                {usage?.limit_reached && p.is_active && (
                                                    <span className="inline-flex items-center gap-1 rounded bg-soft-amber px-2 py-0.5 text-[11px] font-semibold text-amber">
                                                        <AlertTriangle className="size-3" />
                                                        Daily limit reached
                                                    </span>
                                                )}
                                            </div>
                                            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[12px] text-muted">
                                                <span>Model: {p.model_name}</span>
                                                <span>Key: {p.key_hint || 'None'}</span>
                                                {p.base_url && <span className="truncate">URL: {p.base_url}</span>}
                                            </div>

                                            {usage && (
                                                <div className="mt-3 rounded-xl border border-line/80 bg-surface-subtle/60 px-3 py-2.5">
                                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-secondary">
                                                        <span className="font-mono tabular-nums">
                                                            Today:{' '}
                                                            <strong className="text-ink">
                                                                {usage.requests_today}
                                                                {p.daily_request_limit
                                                                    ? ` / ${p.daily_request_limit}`
                                                                    : ''}
                                                            </strong>{' '}
                                                            req ·{' '}
                                                            <strong className="text-ink">
                                                                {formatCompactNumber(usage.tokens_today)}
                                                                {p.daily_token_limit
                                                                    ? ` / ${formatCompactNumber(p.daily_token_limit)}`
                                                                    : ''}
                                                            </strong>{' '}
                                                            tok
                                                        </span>
                                                        <span className="font-mono tabular-nums text-muted">
                                                            30d: {usage.requests_30d} req ·{' '}
                                                            {formatCompactNumber(usage.tokens_30d)} tok
                                                        </span>
                                                        {usage.avg_latency_ms > 0 && (
                                                            <span className="font-mono tabular-nums text-muted">
                                                                Avg: {usage.avg_latency_ms}ms
                                                            </span>
                                                        )}
                                                        <span className="text-muted">
                                                            Last: {formatRelativeTime(usage.last_used_at)}
                                                        </span>
                                                    </div>

                                                    {(reqPct !== null || tokPct !== null) && (
                                                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                                                            {reqPct !== null && (
                                                                <div>
                                                                    <div className="mb-1 flex items-center justify-between text-[10px] font-medium text-muted">
                                                                        <span>Daily requests</span>
                                                                        <span className="font-mono tabular-nums">
                                                                            {reqPct}%
                                                                        </span>
                                                                    </div>
                                                                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                                                                        <div
                                                                            className={`h-full rounded-full transition-all ${usageBarColor(reqPct)}`}
                                                                            style={{ width: `${reqPct}%` }}
                                                                        />
                                                                    </div>
                                                                </div>
                                                            )}
                                                            {tokPct !== null && (
                                                                <div>
                                                                    <div className="mb-1 flex items-center justify-between text-[10px] font-medium text-muted">
                                                                        <span>Daily tokens</span>
                                                                        <span className="font-mono tabular-nums">
                                                                            {tokPct}%
                                                                        </span>
                                                                    </div>
                                                                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                                                                        <div
                                                                            className={`h-full rounded-full transition-all ${usageBarColor(tokPct)}`}
                                                                            style={{ width: `${tokPct}%` }}
                                                                        />
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}

                                                    {usage.quota_errors_today > 0 && (
                                                        <p className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-crimson">
                                                            <AlertTriangle className="size-3.5 shrink-0" />
                                                            <span>
                                                                {usage.quota_errors_today} quota/rate-limit error
                                                                {usage.quota_errors_today === 1 ? '' : 's'} today —
                                                                consider disabling this key or switching default.
                                                            </span>
                                                        </p>
                                                    )}
                                                </div>
                                            )}

                                            {test && (
                                                <p
                                                    role="status"
                                                    className={`mt-2 text-[12px] font-medium ${
                                                        test.ok ? 'text-forest-dark' : 'text-crimson'
                                                    }`}
                                                >
                                                    {test.text}
                                                </p>
                                            )}
                                        </div>

                                        {canEdit && (
                                            <div className="flex flex-wrap items-center gap-2">
                                                <button
                                                    type="button"
                                                    disabled={testingId === p.id}
                                                    onClick={() => void testConnection(p)}
                                                    className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
                                                >
                                                    {testingId === p.id ? (
                                                        <Loader2 className="size-3.5 animate-spin" />
                                                    ) : (
                                                        <Zap className="size-3.5 text-forest" />
                                                    )}
                                                    Test
                                                </button>
                                                {!p.is_default && p.is_active && (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            router.patch(`/providers/${p.id}`, { is_default: true })
                                                        }
                                                        className="rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                                                    >
                                                        Make default
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    disabled={togglingId === p.id}
                                                    onClick={() => toggleProviderActive(p)}
                                                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition disabled:opacity-50 ${
                                                        p.is_active
                                                            ? 'border-line text-ink-secondary hover:border-amber/40 hover:bg-soft-amber hover:text-amber'
                                                            : 'border-forest/30 bg-soft-forest text-forest-dark hover:bg-forest hover:text-white'
                                                    }`}
                                                >
                                                    {togglingId === p.id ? (
                                                        <Loader2 className="size-3.5 animate-spin" />
                                                    ) : p.is_active ? (
                                                        <PowerOff className="size-3.5" />
                                                    ) : (
                                                        <Power className="size-3.5" />
                                                    )}
                                                    {p.is_active ? 'Disable' : 'Enable'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => startEdit(p)}
                                                    className="rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                                                >
                                                    Edit
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => router.delete(`/providers/${p.id}`)}
                                                    aria-label={`Delete ${p.display_name}`}
                                                    className="rounded-lg border border-line p-1.5 text-crimson hover:bg-soft-crimson"
                                                >
                                                    <Trash2 className="size-3.5" />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </article>
                            );
                        })
                    )}
                </section>

                {canEdit && (
                    <section className="h-fit rounded-2xl border border-line bg-surface p-5">
                        <div className="mb-4 flex items-center justify-between">
                            <h2 className="text-[15px] font-bold">
                                {editingId ? 'Edit AI provider' : 'Add AI provider'}
                            </h2>
                            {editingId && (
                                <button
                                    type="button"
                                    onClick={resetForm}
                                    className="text-[12px] font-medium text-muted hover:text-ink"
                                >
                                    Cancel edit
                                </button>
                            )}
                        </div>

                        <form onSubmit={handleSubmit} className="space-y-3.5">
                            <div>
                                <p className="mb-1 text-[12px] font-semibold text-ink-secondary">Quick setup</p>
                                <div className="flex flex-wrap gap-1.5">
                                    {QUICK_PRESETS.map((preset) => {
                                        const isActive = activePreset === preset.label;
                                        return (
                                            <button
                                                key={preset.label}
                                                type="button"
                                                aria-pressed={isActive}
                                                onClick={() => applyPreset(preset)}
                                                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                                                    isActive
                                                        ? 'border-forest bg-soft-forest text-forest-dark'
                                                        : 'border-line-strong bg-surface text-ink-secondary hover:border-forest hover:text-forest'
                                                }`}
                                            >
                                                <span>{preset.label}</span>
                                                {preset.badge && (
                                                    <span
                                                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                                            isActive
                                                                ? 'bg-forest/15 text-forest-dark'
                                                                : 'bg-surface-muted text-muted'
                                                        }`}
                                                    >
                                                        {preset.badge}
                                                    </span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                            <div>
                                <label
                                    htmlFor="prov-type"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Provider
                                </label>
                                <select
                                    id="prov-type"
                                    value={form.data.provider}
                                    onChange={(e) => selectProviderType(e.target.value as ProviderKind)}
                                    className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px] focus:border-forest focus:outline-none disabled:bg-surface-muted"
                                >
                                    {(Object.keys(catalog) as ProviderKind[]).map((key) => (
                                        <option key={key} value={key}>
                                            {catalog[key].label}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div>
                                <label
                                    htmlFor="prov-name"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Display name
                                </label>
                                <input
                                    id="prov-name"
                                    required
                                    value={form.data.display_name}
                                    onChange={(e) => form.setData('display_name', e.target.value)}
                                    placeholder="Production Gemini Flash"
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px] focus:border-forest focus:outline-none"
                                />
                                {form.errors.display_name && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {form.errors.display_name}
                                    </p>
                                )}
                            </div>

                            <div>
                                <div className="mb-1 flex items-center justify-between">
                                    <label
                                        htmlFor="prov-model"
                                        className="text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Model name
                                    </label>
                                    <button
                                        type="button"
                                        disabled={modelsLoading}
                                        onClick={() => void fetchLiveModels()}
                                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-forest hover:text-forest-dark disabled:opacity-50"
                                    >
                                        <RefreshCw className={`size-3 ${modelsLoading ? 'animate-spin' : ''}`} />
                                        Fetch live models
                                    </button>
                                </div>
                                <input
                                    id="prov-model"
                                    required
                                    value={form.data.model_name}
                                    onChange={(e) => form.setData('model_name', e.target.value)}
                                    placeholder="llama-3.1-8b-instant"
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[13px] focus:border-forest focus:outline-none"
                                />
                                {liveModels.length > 0 ? (
                                    <div className="mt-1.5">
                                        <label
                                            htmlFor="prov-live-model-select"
                                            className="mb-1 block text-[11px] font-medium text-muted"
                                        >
                                            Select from {liveModels.length} live model(s):
                                        </label>
                                        <select
                                            id="prov-live-model-select"
                                            value={
                                                liveModels.includes(form.data.model_name) ? form.data.model_name : ''
                                            }
                                            onChange={(e) => {
                                                if (e.target.value) {
                                                    form.setData('model_name', e.target.value);
                                                }
                                            }}
                                            className="w-full rounded-lg border border-line-strong bg-surface-muted px-2.5 py-1.5 font-mono text-[12px] text-ink focus:border-forest focus:outline-none"
                                        >
                                            {!liveModels.includes(form.data.model_name) && (
                                                <option value="">Choose a fetched model…</option>
                                            )}
                                            {liveModels.map((m) => (
                                                <option key={m} value={m}>
                                                    {m}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                ) : (
                                    suggestedModels.length > 0 && (
                                        <div className="mt-1.5 flex flex-wrap gap-1">
                                            {suggestedModels.slice(0, 4).map((m) => (
                                                <button
                                                    key={m}
                                                    type="button"
                                                    onClick={() => form.setData('model_name', m)}
                                                    className={`rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                                                        form.data.model_name === m
                                                            ? 'border-forest bg-forest/10 text-forest-dark'
                                                            : 'border-line bg-surface-muted text-ink-secondary hover:border-forest/50'
                                                    }`}
                                                >
                                                    {m}
                                                </button>
                                            ))}
                                        </div>
                                    )
                                )}
                                {modelsError && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {modelsError}
                                    </p>
                                )}
                                {form.errors.model_name && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {form.errors.model_name}
                                    </p>
                                )}
                            </div>

                            <div>
                                <label
                                    htmlFor="prov-base-url"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Base URL {form.data.provider === 'openai_compatible' ? '(required)' : '(optional)'}
                                </label>
                                <input
                                    id="prov-base-url"
                                    value={form.data.base_url}
                                    onChange={(e) => {
                                        setActivePreset(null);
                                        form.setData('base_url', e.target.value);
                                    }}
                                    placeholder={currentMeta?.default_base_url || 'https://api.openai.com/v1'}
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[12px] focus:border-forest focus:outline-none"
                                />
                                {selectedPreset?.helperText && (
                                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                                        <span>{selectedPreset.helperText}</span>
                                        {!selectedPreset.requiresKey &&
                                            (form.data.base_url.includes('host.docker.internal') ||
                                                form.data.base_url.includes('localhost')) && (
                                                <button
                                                    type="button"
                                                    onClick={toggleLocalHost}
                                                    className="font-semibold text-forest hover:text-forest-dark"
                                                >
                                                    Switch to{' '}
                                                    {form.data.base_url.includes('host.docker.internal')
                                                        ? 'localhost'
                                                        : 'host.docker.internal'}
                                                </button>
                                            )}
                                    </div>
                                )}
                                {form.errors.base_url && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {form.errors.base_url}
                                    </p>
                                )}
                            </div>

                            <div>
                                <label
                                    htmlFor="prov-api-key"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    API key{' '}
                                    {currentMeta?.requires_api_key
                                        ? editingId
                                            ? '(leave blank to keep current)'
                                            : '(required)'
                                        : selectedPreset?.requiresKey === true
                                          ? editingId
                                              ? '(leave blank to keep current)'
                                              : '(required for this host)'
                                          : selectedPreset?.requiresKey === false || form.data.provider === 'ollama'
                                            ? '(optional — not needed for local server)'
                                            : '(optional)'}
                                </label>
                                <div className="relative flex items-center">
                                    <input
                                        id="prov-api-key"
                                        type={showKey ? 'text' : 'password'}
                                        value={form.data.api_key}
                                        onChange={(e) => form.setData('api_key', e.target.value)}
                                        placeholder={editingId ? '•••••••• (unchanged)' : 'sk-...'}
                                        className="w-full rounded-lg border border-line-strong py-2 pr-10 pl-3 font-mono text-[12px] focus:border-forest focus:outline-none"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowKey((prev) => !prev)}
                                        aria-label={showKey ? 'Hide API key' : 'Show API key'}
                                        className="absolute right-2 rounded p-1 text-muted hover:text-ink"
                                    >
                                        {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                                    </button>
                                </div>
                                {form.errors.api_key && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {form.errors.api_key}
                                    </p>
                                )}
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label
                                        htmlFor="prov-daily-req-limit"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Daily request limit
                                    </label>
                                    <input
                                        id="prov-daily-req-limit"
                                        type="number"
                                        min={1}
                                        step={1}
                                        value={form.data.daily_request_limit ?? ''}
                                        onChange={(e) => {
                                            const raw = e.target.value.trim();
                                            if (raw === '') {
                                                form.setData('daily_request_limit', null);
                                                return;
                                            }
                                            const parsed = Number.parseInt(raw, 10);
                                            form.setData(
                                                'daily_request_limit',
                                                Number.isFinite(parsed) && parsed > 0 ? parsed : null,
                                            );
                                        }}
                                        placeholder="Unlimited"
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[12px] tabular-nums focus:border-forest focus:outline-none"
                                    />
                                </div>
                                <div>
                                    <label
                                        htmlFor="prov-daily-tok-limit"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Daily token limit
                                    </label>
                                    <input
                                        id="prov-daily-tok-limit"
                                        type="number"
                                        min={1000}
                                        step={1000}
                                        value={form.data.daily_token_limit ?? ''}
                                        onChange={(e) => {
                                            const raw = e.target.value.trim();
                                            if (raw === '') {
                                                form.setData('daily_token_limit', null);
                                                return;
                                            }
                                            const parsed = Number.parseInt(raw, 10);
                                            form.setData(
                                                'daily_token_limit',
                                                Number.isFinite(parsed) && parsed > 0 ? parsed : null,
                                            );
                                        }}
                                        placeholder="Unlimited"
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[12px] tabular-nums focus:border-forest focus:outline-none"
                                    />
                                </div>
                            </div>
                            <p className="-mt-1.5 text-[11px] text-muted">
                                Optional UTC daily caps. When reached, CreatorOS automatically skips this key and falls
                                back to the next active provider.
                            </p>

                            <label className="flex items-center gap-2 text-[13px] text-ink-secondary">
                                <input
                                    type="checkbox"
                                    checked={form.data.is_default}
                                    onChange={(e) => form.setData('is_default', e.target.checked)}
                                    className="size-4 rounded accent-forest"
                                />
                                <span>Set as workspace default provider</span>
                            </label>

                            <button
                                type="submit"
                                disabled={form.processing}
                                className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                            >
                                <Sparkles className="size-4" />
                                <span>
                                    {form.processing ? 'Saving…' : editingId ? 'Save provider' : 'Add provider'}
                                </span>
                            </button>
                        </form>
                    </section>
                )}
            </div>
        </StudioLayout>
    );
}
