import { Head, Link, router, useForm, usePage } from '@inertiajs/react';
import {
    Activity,
    AlertTriangle,
    Check,
    CheckCircle2,
    ChevronDown,
    Copy,
    ExternalLink,
    Eye,
    EyeOff,
    Gauge,
    KeyRound,
    Loader2,
    Pencil,
    Power,
    PowerOff,
    RefreshCw,
    Sparkles,
    Star,
    Trash2,
    Zap,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { OverflowMenu, type OverflowMenuItem } from '../../components/OverflowMenu';
import { StatusChip } from '../../components/StatusChip';
import StudioLayout, { type LocalToastValue } from '../../layouts/StudioLayout';
import { csrfHeaders } from '../../lib/csrf';
import { formatRelativeTime } from '../../lib/labels';
import { useActionPending } from '../../lib/useActionPending';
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

function usageBarColor(pct: number): string {
    if (pct >= 100) return 'bg-crimson';
    if (pct >= 80) return 'bg-amber';
    return 'bg-forest';
}

function formatLatency(ms: number): string {
    if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
    return `${ms}ms`;
}

function parseSafeJson(text: string): Record<string, unknown> {
    if (!text) return {};
    try {
        const parsed: unknown = JSON.parse(text);
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}

interface QuickPreset {
    label: string;
    provider: ProviderKind;
    protocolLabel: string;
    base_url: string;
    model: string;
    requiresKey: boolean;
    apiKeyPlaceholder?: string;
    badge?: string;
    customBaseUrl?: boolean;
    baseUrlPlaceholder?: string;
    suggestedModels?: string[];
    helperText?: string;
    colabNotebook?: boolean;
    setupLink?: { label: string; href: string };
}

function buildColabSetupSnippet(modelName: string): string {
    const safeModel = modelName.trim().replace(/[^a-zA-Z0-9._:/-]/g, '') || 'qwen2.5:7b';
    return `# Runtime -> Change runtime type -> T4 GPU, then run this cell:
!curl -fsSL https://ollama.com/install.sh | sh
!wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O /usr/local/bin/cloudflared && chmod +x /usr/local/bin/cloudflared
import os, re, subprocess, time
subprocess.Popen(["ollama", "serve"], env={**os.environ, "OLLAMA_HOST": "0.0.0.0:11434", "OLLAMA_ORIGINS": "*"}, stdout=open("/tmp/ollama.log", "w"), stderr=subprocess.STDOUT)
time.sleep(3)
!ollama pull ${safeModel}
subprocess.Popen(["cloudflared", "tunnel", "--url", "http://127.0.0.1:11434", "--http-host-header", "localhost:11434"], stdout=open("/tmp/cf.log", "w"), stderr=subprocess.STDOUT)
for _ in range(30):
    time.sleep(1)
    m = re.search(r"https://[a-z0-9-]+\\.trycloudflare\\.com", open("/tmp/cf.log").read())
    if m:
        print("CreatorOS Base URL:", m.group(0) + "/v1")
        break`;
}

function apiKeyPlaceholderFor(provider: ProviderKind, preset: QuickPreset | null, editing: boolean): string {
    if (editing) return '•••••••• (unchanged)';
    if (preset?.apiKeyPlaceholder) return preset.apiKeyPlaceholder;
    switch (provider) {
        case 'gemini':
            return 'AIza...';
        case 'anthropic':
            return 'sk-ant-...';
        case 'ollama':
            return 'Optional bearer token';
        case 'openai_compatible':
            return 'Optional API key or bearer token';
        default:
            return 'sk-...';
    }
}

const QUICK_PRESETS: QuickPreset[] = [
    {
        label: 'Ollama',
        provider: 'ollama',
        protocolLabel: 'Ollama native API',
        base_url: 'http://host.docker.internal:11434',
        model: 'llama3.1:8b',
        requiresKey: false,
        apiKeyPlaceholder: 'Optional bearer token',
        badge: 'No key',
        suggestedModels: ['llama3.1:8b', 'qwen2.5:14b', 'mistral:7b', 'gemma3:12b'],
        helperText: 'Use localhost outside Docker or host.docker.internal inside Docker.',
    },
    {
        label: 'LM Studio',
        provider: 'openai_compatible',
        protocolLabel: 'OpenAI-compatible endpoint',
        base_url: 'http://host.docker.internal:1234/v1',
        model: '',
        requiresKey: false,
        apiKeyPlaceholder: 'Optional bearer token',
        badge: 'No key',
        suggestedModels: [],
        helperText: 'Start LM Studio local server, then click "Fetch live models".',
    },
    {
        label: 'Google Colab',
        provider: 'openai_compatible',
        protocolLabel: 'OpenAI-compatible Colab tunnel',
        base_url: '',
        model: 'qwen2.5:7b',
        requiresKey: false,
        apiKeyPlaceholder: 'Optional tunnel bearer token',
        badge: 'No key',
        customBaseUrl: true,
        baseUrlPlaceholder: 'https://xxxx.trycloudflare.com/v1',
        suggestedModels: ['qwen2.5:7b', 'qwen2.5:14b', 'llama3.1:8b', 'gemma3:12b'],
        colabNotebook: true,
        setupLink: { label: 'Open Colab', href: 'https://colab.research.google.com/' },
    },
    {
        label: 'Groq',
        provider: 'openai_compatible',
        protocolLabel: 'OpenAI-compatible (Groq)',
        base_url: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        requiresKey: true,
        apiKeyPlaceholder: 'gsk_...',
        suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    },
    {
        label: 'OpenRouter',
        provider: 'openai_compatible',
        protocolLabel: 'OpenAI-compatible (OpenRouter)',
        base_url: 'https://openrouter.ai/api/v1',
        model: 'openai/gpt-4.1-mini',
        requiresKey: true,
        apiKeyPlaceholder: 'sk-or-...',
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
    const { isPending, track } = useActionPending();

    const [editingId, setEditingId] = useState<string | null>(null);
    const [activePreset, setActivePreset] = useState<string | null>(null);
    const [showProtocolSelect, setShowProtocolSelect] = useState(false);
    const [presetAnnouncement, setPresetAnnouncement] = useState('');
    const [showKey, setShowKey] = useState(false);
    const [liveModels, setLiveModels] = useState<string[]>([]);
    const [modelsLoading, setModelsLoading] = useState(false);
    const [modelsError, setModelsError] = useState<string | null>(null);
    const [testingId, setTestingId] = useState<string | null>(null);
    const [draftTesting, setDraftTesting] = useState(false);
    const [draftTestResult, setDraftTestResult] = useState<{ ok: boolean; text: string } | null>(null);
    const [togglingId, setTogglingId] = useState<string | null>(null);
    const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
    const [localToast, setLocalToast] = useState<LocalToastValue>(null);
    const [deleteTarget, setDeleteTarget] = useState<PublicAIProvider | null>(null);
    const [copiedSnippet, setCopiedSnippet] = useState(false);

    const formRef = useRef<HTMLElement | null>(null);
    const nameInputRef = useRef<HTMLInputElement | null>(null);
    const baseUrlInputRef = useRef<HTMLInputElement | null>(null);
    const copyTimerRef = useRef<number | null>(null);

    const activeDefaultProvider = providers.find((p) => p.is_active && p.is_default) ?? null;

    useEffect(() => {
        return () => {
            if (copyTimerRef.current !== null) {
                window.clearTimeout(copyTimerRef.current);
            }
        };
    }, []);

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
        is_default: !activeDefaultProvider,
        daily_request_limit: null,
        daily_token_limit: null,
    });

    const currentMeta = catalog[form.data.provider];
    const selectedPreset = activePreset ? (QUICK_PRESETS.find((p) => p.label === activePreset) ?? null) : null;
    const isKeyRequired = Boolean(currentMeta?.requires_api_key || selectedPreset?.requiresKey === true);
    const isKeylessPreset = selectedPreset?.requiresKey === false || form.data.provider === 'ollama';
    const dynamicColabSnippet = selectedPreset?.colabNotebook ? buildColabSetupSnippet(form.data.model_name) : null;
    const suggestedModels =
        liveModels.length > 0
            ? liveModels
            : selectedPreset?.suggestedModels !== undefined
              ? selectedPreset.suggestedModels
              : (currentMeta?.suggested_models ?? []);

    function selectProviderType(next: ProviderKind) {
        const meta = catalog[next];
        setActivePreset(null);
        setShowProtocolSelect(false);
        setLiveModels([]);
        setModelsError(null);
        setDraftTestResult(null);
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
        setShowProtocolSelect(false);
        setLiveModels([]);
        setModelsError(null);
        setDraftTestResult(null);
        form.clearErrors();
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
        window.requestAnimationFrame(() => {
            formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            nameInputRef.current?.focus();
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
                    setLocalToast({
                        message: nextActive
                            ? `Enabled ${p.display_name}.`
                            : `Disabled ${p.display_name}. Jobs will skip this key.`,
                    });
                },
                onError: () => {
                    setLocalToast({
                        message: `Could not ${nextActive ? 'enable' : 'disable'} ${p.display_name}.`,
                        isError: true,
                    });
                },
                onFinish: () => setTogglingId(null),
            },
        );
    }

    function applyPreset(preset: QuickPreset) {
        setActivePreset(preset.label);
        setShowProtocolSelect(false);
        setPresetAnnouncement(`${preset.label} preset applied.`);
        setLiveModels([]);
        setModelsError(null);
        setDraftTestResult(null);
        setCopiedSnippet(false);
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

    async function copySetupSnippet(snippet: string) {
        try {
            await navigator.clipboard.writeText(snippet);
            setCopiedSnippet(true);
            setLocalToast({ message: 'Colab notebook cell copied to clipboard.' });
            if (copyTimerRef.current !== null) {
                window.clearTimeout(copyTimerRef.current);
            }
            copyTimerRef.current = window.setTimeout(() => setCopiedSnippet(false), 2000);
        } catch {
            setLocalToast({
                message: 'Could not copy automatically. Select and copy the snippet manually.',
                isError: true,
            });
        }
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
        setShowProtocolSelect(false);
        setLiveModels([]);
        setModelsError(null);
        setDraftTestResult(null);
        form.clearErrors();
        form.setData({
            provider: 'openai',
            display_name: '',
            model_name: catalog.openai?.suggested_models[0] ?? 'gpt-4.1-mini',
            api_key: '',
            base_url: '',
            is_default: !activeDefaultProvider,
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
                    setLocalToast({ message: 'AI provider updated.' });
                    resetForm();
                },
                onError: (errors) => {
                    const message = Object.values(errors).filter(Boolean).join(' ');
                    setLocalToast({ message: message || 'Could not update the AI provider.', isError: true });
                },
                onHttpException: (response) => {
                    setLocalToast({
                        message: `Could not update the AI provider (HTTP ${response.status}).`,
                        isError: true,
                    });
                },
                onNetworkError: () => {
                    setLocalToast({
                        message: 'Could not reach the server to update the AI provider.',
                        isError: true,
                    });
                },
            });
        } else {
            form.post('/providers', {
                preserveScroll: true,
                onSuccess: () => {
                    setLocalToast({ message: 'AI provider saved.' });
                    resetForm();
                },
                onError: (errors) => {
                    const message = Object.values(errors).filter(Boolean).join(' ');
                    setLocalToast({ message: message || 'Could not save the AI provider.', isError: true });
                },
                onHttpException: (response) => {
                    setLocalToast({
                        message: `Could not save the AI provider (HTTP ${response.status}).`,
                        isError: true,
                    });
                },
                onNetworkError: () => {
                    setLocalToast({
                        message: 'Could not reach the server to save the AI provider.',
                        isError: true,
                    });
                },
            });
        }
    }

    async function fetchLiveModels() {
        if (form.data.provider === 'openai_compatible' && form.data.base_url.trim() === '' && !editingId) {
            setModelsError('Paste a Base URL first (e.g. your Colab tunnel URL) to fetch live models.');
            baseUrlInputRef.current?.focus();
            return;
        }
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
            const body = parseSafeJson(await res.text());
            if (!res.ok) {
                const msg =
                    (typeof body.message === 'string' && body.message) ||
                    (typeof body.detail === 'string' && body.detail) ||
                    `Could not fetch models (HTTP ${res.status}).`;
                setModelsError(msg);
                return;
            }
            const list: string[] = Array.isArray(body.models) ? body.models.map(String) : [];
            setLiveModels(list);
            if (list.length > 0 && !list.includes(form.data.model_name)) {
                form.setData('model_name', list[0]);
            }
            setLocalToast({
                message: `Loaded ${list.length} model(s) from ${selectedPreset?.label ?? currentMeta?.label ?? form.data.provider}.`,
            });
        } catch (err) {
            setModelsError(err instanceof Error ? err.message : 'Network error loading models');
        } finally {
            setModelsLoading(false);
        }
    }

    async function testDraftConnection() {
        setDraftTestResult(null);
        if (form.data.provider === 'openai_compatible' && form.data.base_url.trim() === '' && !editingId) {
            setDraftTestResult({ ok: false, text: 'Paste a Base URL first before testing the connection.' });
            baseUrlInputRef.current?.focus();
            return;
        }
        if (isKeyRequired && form.data.api_key.trim() === '' && !editingId) {
            setDraftTestResult({ ok: false, text: 'Enter an API key first before testing the connection.' });
            return;
        }
        if (form.data.model_name.trim() === '') {
            setDraftTestResult({ ok: false, text: 'Enter or pick a model name first.' });
            return;
        }
        setDraftTesting(true);
        try {
            const res = await fetch('/providers/test', {
                method: 'POST',
                headers: csrfHeaders(),
                body: JSON.stringify({
                    provider: form.data.provider,
                    model_name: form.data.model_name.trim(),
                    base_url: form.data.base_url.trim(),
                    api_key: form.data.api_key,
                    provider_id: editingId,
                }),
            });
            const body = parseSafeJson(await res.text());
            if (!res.ok) {
                const msg =
                    (typeof body.message === 'string' && body.message) ||
                    (typeof body.detail === 'string' && body.detail) ||
                    `Connection failed (HTTP ${res.status}).`;
                setDraftTestResult({ ok: false, text: msg });
                return;
            }
            const r = body.result as { ok?: boolean; latency_ms?: number; model_name?: string } | undefined;
            setDraftTestResult({
                ok: Boolean(r?.ok),
                text: `Connected (${formatLatency(r?.latency_ms ?? 0)} · ${r?.model_name ?? form.data.model_name})`,
            });
        } catch (err) {
            setDraftTestResult({
                ok: false,
                text: err instanceof Error ? err.message : 'Network error testing connection',
            });
        } finally {
            setDraftTesting(false);
        }
    }

    async function testConnection(p: PublicAIProvider) {
        setTestingId(p.id);
        try {
            const res = await fetch(`/providers/${p.id}/test`, {
                method: 'POST',
                headers: csrfHeaders(),
            });
            const body = parseSafeJson(await res.text());
            if (!res.ok) {
                const msg =
                    (typeof body.message === 'string' && body.message) ||
                    (typeof body.detail === 'string' && body.detail) ||
                    `Connection failed (HTTP ${res.status})`;
                setTestResults((prev) => ({
                    ...prev,
                    [p.id]: { ok: false, text: msg },
                }));
                return;
            }
            const r = body.result as { ok?: boolean; latency_ms?: number; model_name?: string } | undefined;
            setTestResults((prev) => ({
                ...prev,
                [p.id]: {
                    ok: Boolean(r?.ok),
                    text: `Connected (${formatLatency(r?.latency_ms ?? 0)} · ${r?.model_name ?? p.model_name})`,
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
            <Head title="AI Keys — CreatorOS" />

            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-[20px] font-bold tracking-tight text-ink">AI Providers &amp; Keys</h1>
                    <p className="text-[13px] text-muted">
                        API keys are encrypted at rest and never exposed in full after saving.
                    </p>
                </div>
                {env_fallback_configured && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-forest/25 bg-soft-forest px-3 py-1.5 text-[12px] font-medium text-forest-dark">
                        <CheckCircle2 className="size-3.5" />
                        Server fallback model active ({env_fallback_model})
                    </span>
                )}
            </div>

            {usage_summary && (
                <section aria-label="AI Usage Overview" className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-line bg-surface px-4 py-3">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
                            <span>Active keys</span>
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
                        <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
                            <span>Requests today</span>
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
                        <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
                            <span>Tokens today</span>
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
                        <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
                            <span>30-day usage</span>
                            <Sparkles className="size-3.5 text-forest" />
                        </div>
                        <div className="mt-1 flex items-baseline gap-2">
                            <span className="font-mono text-[20px] font-bold tabular-nums text-ink">
                                {formatCompactNumber(usage_summary.tokens_30d)}
                            </span>
                            <span className="text-[11px] text-muted">{usage_summary.requests_30d} runs</span>
                        </div>
                    </div>
                </section>
            )}

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                <section className="min-w-0 space-y-3">
                    {providers.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-8 text-center text-[13px] text-muted">
                            No AI providers configured yet. Add an OpenAI, Gemini, Anthropic, or local Ollama key on the
                            right.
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

                            const menuItems: OverflowMenuItem[] = [];
                            if (!p.is_default && p.is_active) {
                                menuItems.push({
                                    label: 'Set as default',
                                    icon: <Star className="size-3.5" />,
                                    onClick: () =>
                                        router.patch(
                                            `/providers/${p.id}`,
                                            { is_default: true },
                                            { preserveScroll: true },
                                        ),
                                });
                            }
                            menuItems.push({
                                label: p.is_active ? 'Disable key' : 'Enable key',
                                icon: p.is_active ? <PowerOff className="size-3.5" /> : <Power className="size-3.5" />,
                                disabled: togglingId === p.id,
                                onClick: () => toggleProviderActive(p),
                            });
                            menuItems.push({
                                label: 'Delete provider…',
                                icon: <Trash2 className="size-3.5" />,
                                tone: 'danger',
                                onClick: () => setDeleteTarget(p),
                            });

                            const isEditingCard = editingId === p.id;
                            return (
                                <article
                                    key={p.id}
                                    className={`rounded-2xl border p-5 transition ${
                                        isEditingCard
                                            ? 'border-forest bg-surface ring-2 ring-forest/15'
                                            : p.is_active
                                              ? 'border-line bg-surface hover:border-line-strong'
                                              : 'border-dashed border-line-strong bg-surface-subtle/60 opacity-85'
                                    }`}
                                >
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <KeyRound
                                                    className={`size-4 shrink-0 ${p.is_active ? 'text-forest' : 'text-muted'}`}
                                                />
                                                <h2 className="text-[15px] font-bold text-ink">{p.display_name}</h2>
                                                {isEditingCard && (
                                                    <span className="rounded-md bg-soft-forest px-2 py-0.5 text-[11px] font-semibold text-forest-dark">
                                                        Editing
                                                    </span>
                                                )}
                                                {p.is_default && p.is_active && (
                                                    <span className="inline-flex items-center gap-1 rounded-md bg-soft-forest px-2 py-0.5 text-[11px] font-semibold text-forest-dark">
                                                        <Star className="size-3 fill-current" />
                                                        Default
                                                    </span>
                                                )}
                                                {!p.is_active ? (
                                                    <StatusChip status="inactive" />
                                                ) : usage?.limit_reached ? (
                                                    <span className="inline-flex items-center gap-1 rounded-md bg-soft-amber px-2 py-0.5 text-[11px] font-semibold text-amber">
                                                        <AlertTriangle className="size-3" />
                                                        Limit reached
                                                    </span>
                                                ) : null}
                                            </div>
                                            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted">
                                                <span className="font-medium text-ink-secondary">
                                                    {meta?.label ?? p.provider}
                                                </span>
                                                <span className="font-mono">{p.model_name}</span>
                                                <span>
                                                    {p.supports_web_search ? 'Web search enabled' : 'No web search'}
                                                </span>
                                                <span className="font-mono">
                                                    {p.has_api_key ? `Key: ${p.key_hint}` : 'No key needed'}
                                                </span>
                                            </div>
                                        </div>

                                        {canEdit && (
                                            <div className="flex shrink-0 items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    disabled={testingId === p.id}
                                                    onClick={() => void testConnection(p)}
                                                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-50 max-sm:min-h-11"
                                                >
                                                    {testingId === p.id ? (
                                                        <Loader2 className="size-3.5 animate-spin" />
                                                    ) : (
                                                        <Zap className="size-3.5 text-forest" />
                                                    )}
                                                    Test
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => startEdit(p)}
                                                    className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink max-sm:min-h-11"
                                                >
                                                    <Pencil className="size-3.5" />
                                                    Edit
                                                </button>
                                                <OverflowMenu
                                                    label={`More actions for ${p.display_name}`}
                                                    items={menuItems}
                                                />
                                            </div>
                                        )}
                                    </div>

                                    {usage && (
                                        <div className="mt-3 rounded-xl border border-line/80 bg-surface-subtle/60 px-3 py-2.5">
                                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-secondary">
                                                <span className="font-mono tabular-nums">
                                                    Today:{' '}
                                                    <strong className="text-ink">
                                                        {usage.requests_today}
                                                        {p.daily_request_limit ? ` / ${p.daily_request_limit}` : ''}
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
                                                        Avg: {formatLatency(usage.avg_latency_ms)}
                                                    </span>
                                                )}
                                                <span className="text-muted" title={usage.last_used_at ?? undefined}>
                                                    Last: {formatRelativeTime(usage.last_used_at)}
                                                </span>
                                            </div>

                                            {(reqPct !== null || tokPct !== null) && (
                                                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                                                    {reqPct !== null && (
                                                        <div>
                                                            <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-muted">
                                                                <span>Daily requests</span>
                                                                <span className="font-mono tabular-nums">
                                                                    {reqPct}%
                                                                </span>
                                                            </div>
                                                            <div
                                                                role="progressbar"
                                                                aria-label="Daily request cap usage"
                                                                aria-valuemin={0}
                                                                aria-valuemax={100}
                                                                aria-valuenow={reqPct}
                                                                className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted"
                                                            >
                                                                <div
                                                                    className={`h-full rounded-full transition-all ${usageBarColor(reqPct)}`}
                                                                    style={{ width: `${reqPct}%` }}
                                                                />
                                                            </div>
                                                        </div>
                                                    )}
                                                    {tokPct !== null && (
                                                        <div>
                                                            <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-muted">
                                                                <span>Daily tokens</span>
                                                                <span className="font-mono tabular-nums">
                                                                    {tokPct}%
                                                                </span>
                                                            </div>
                                                            <div
                                                                role="progressbar"
                                                                aria-label="Daily token cap usage"
                                                                aria-valuemin={0}
                                                                aria-valuemax={100}
                                                                aria-valuenow={tokPct}
                                                                className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted"
                                                            >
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
                                                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-crimson/25 bg-soft-crimson px-2.5 py-1.5 text-[11px] font-medium text-crimson">
                                                    <span className="flex items-center gap-1.5">
                                                        <AlertTriangle className="size-3.5 shrink-0" />
                                                        {usage.quota_errors_today} quota/rate-limit error
                                                        {usage.quota_errors_today === 1 ? '' : 's'} today.
                                                    </span>
                                                    {canEdit && p.is_active && (
                                                        <button
                                                            type="button"
                                                            disabled={togglingId === p.id}
                                                            onClick={() => toggleProviderActive(p)}
                                                            className="rounded bg-white px-2 py-0.5 font-semibold text-crimson hover:bg-crimson hover:text-white"
                                                        >
                                                            Disable key
                                                        </button>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {test && (
                                        <p
                                            role={test.ok ? 'status' : 'alert'}
                                            className={`mt-2 text-[12px] font-medium ${
                                                test.ok ? 'text-forest-dark' : 'text-crimson'
                                            }`}
                                        >
                                            {test.text}
                                        </p>
                                    )}
                                </article>
                            );
                        })
                    )}
                </section>

                {canEdit && (
                    <section ref={formRef} className="h-fit min-w-0 rounded-2xl border border-line bg-surface p-5">
                        <div className="mb-4 flex items-center justify-between">
                            <h2 className="text-[15px] font-bold text-ink">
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

                        <p className="sr-only" aria-live="polite">
                            {presetAnnouncement}
                        </p>

                        <form onSubmit={handleSubmit} className="space-y-3.5">
                            {!editingId && (
                                <div>
                                    <p className="mb-1.5 text-[12px] font-semibold text-ink-secondary">Quick setup</p>
                                    <div className="flex flex-wrap gap-1.5">
                                        {QUICK_PRESETS.map((preset) => {
                                            const isActive = activePreset === preset.label;
                                            return (
                                                <button
                                                    key={preset.label}
                                                    type="button"
                                                    aria-pressed={isActive}
                                                    onClick={() => applyPreset(preset)}
                                                    className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                                                        isActive
                                                            ? 'border-forest bg-soft-forest text-forest-dark'
                                                            : 'border-line-strong bg-surface text-ink-secondary hover:border-forest hover:text-forest'
                                                    }`}
                                                >
                                                    <span>{preset.label}</span>
                                                    {preset.badge && (
                                                        <span
                                                            className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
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
                            )}

                            {selectedPreset && !showProtocolSelect && !editingId ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-subtle px-3 py-2 text-[12px]">
                                    <span className="text-ink-secondary">
                                        Protocol: <strong className="text-ink">{selectedPreset.protocolLabel}</strong>
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => setShowProtocolSelect(true)}
                                        className="font-semibold text-forest hover:text-forest-dark"
                                    >
                                        Change
                                    </button>
                                </div>
                            ) : (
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
                                        className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px] disabled:bg-surface-muted"
                                    >
                                        {(Object.keys(catalog) as ProviderKind[]).map((key) => (
                                            <option key={key} value={key}>
                                                {catalog[key].label}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            <div>
                                <label
                                    htmlFor="prov-name"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Display name
                                </label>
                                <input
                                    ref={nameInputRef}
                                    id="prov-name"
                                    required
                                    value={form.data.display_name}
                                    onChange={(e) => form.setData('display_name', e.target.value)}
                                    placeholder="Production Gemini Flash"
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                                />
                                {form.errors.display_name && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {form.errors.display_name}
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
                                    ref={baseUrlInputRef}
                                    id="prov-base-url"
                                    type="url"
                                    required={form.data.provider === 'openai_compatible'}
                                    value={form.data.base_url}
                                    onChange={(e) => {
                                        if (!selectedPreset?.customBaseUrl) {
                                            setActivePreset(null);
                                        }
                                        setDraftTestResult(null);
                                        form.setData('base_url', e.target.value);
                                    }}
                                    placeholder={
                                        selectedPreset?.baseUrlPlaceholder ||
                                        currentMeta?.default_base_url ||
                                        'https://api.openai.com/v1'
                                    }
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[12px]"
                                />
                                {selectedPreset?.colabNotebook && (
                                    <p className="mt-1.5 text-[11.5px] text-muted">
                                        For text LLMs (Ollama / vLLM) on Colab. Using Colab for video generation
                                        (HunyuanVideo / Diffusers)? Configure it under{' '}
                                        <Link href="/plugins" className="font-semibold text-forest underline">
                                            Plugins
                                        </Link>{' '}
                                        instead.
                                    </p>
                                )}
                                {selectedPreset?.helperText && (
                                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted">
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
                                {dynamicColabSnippet && (
                                    <details className="group mt-2 rounded-xl border border-line bg-surface-subtle">
                                        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px] font-semibold text-ink-secondary [&::-webkit-details-marker]:hidden">
                                            <span className="inline-flex items-center gap-1.5">
                                                <ChevronDown className="size-3.5 text-muted transition-transform group-open:rotate-180" />
                                                Colab quick-start cell (
                                                <code className="font-mono text-[11px] text-ink">
                                                    {form.data.model_name.trim() || 'qwen2.5:7b'}
                                                </code>
                                                )
                                            </span>
                                            <span
                                                className="flex items-center gap-2"
                                                onClick={(e) => e.stopPropagation()}
                                            >
                                                {selectedPreset?.setupLink && (
                                                    <a
                                                        href={selectedPreset.setupLink.href}
                                                        target="_blank"
                                                        rel="noreferrer"
                                                        className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-forest hover:text-forest-dark"
                                                    >
                                                        {selectedPreset.setupLink.label}
                                                        <ExternalLink className="size-3" />
                                                    </a>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => void copySetupSnippet(dynamicColabSnippet)}
                                                    className="inline-flex min-h-7 items-center gap-1 rounded-md border border-line-strong bg-surface px-2 py-0.5 text-[11.5px] font-semibold text-ink-secondary hover:border-forest hover:text-forest"
                                                >
                                                    {copiedSnippet ? (
                                                        <>
                                                            <Check className="size-3 text-forest" />
                                                            Copied
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Copy className="size-3" />
                                                            Copy cell
                                                        </>
                                                    )}
                                                </button>
                                            </span>
                                        </summary>
                                        <div className="border-t border-line px-3 py-2.5">
                                            <pre className="max-h-36 w-full max-w-full overflow-auto rounded-lg border border-line bg-surface px-2.5 py-2 font-mono text-[12px] leading-relaxed text-ink-secondary">
                                                <code>{dynamicColabSnippet}</code>
                                            </pre>
                                            <p className="mt-1.5 text-[11px] text-muted">
                                                Pulling the model takes 1–3 minutes on first run. Copy the printed{' '}
                                                <code className="font-mono text-ink">CreatorOS Base URL</code>; tunnel
                                                URLs rotate whenever the Colab runtime restarts.
                                            </p>
                                        </div>
                                    </details>
                                )}
                                {form.errors.base_url && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {form.errors.base_url}
                                    </p>
                                )}
                            </div>

                            {!isKeylessPreset && (
                                <div>
                                    <label
                                        htmlFor="prov-api-key"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        API key{' '}
                                        {isKeyRequired
                                            ? editingId
                                                ? '(leave blank to keep current)'
                                                : '(required)'
                                            : '(optional)'}
                                    </label>
                                    <div className="relative flex items-center">
                                        <input
                                            id="prov-api-key"
                                            type={showKey ? 'text' : 'password'}
                                            required={!editingId && isKeyRequired}
                                            value={form.data.api_key}
                                            onChange={(e) => {
                                                setDraftTestResult(null);
                                                form.setData('api_key', e.target.value);
                                            }}
                                            placeholder={apiKeyPlaceholderFor(
                                                form.data.provider,
                                                selectedPreset,
                                                Boolean(editingId),
                                            )}
                                            className="w-full rounded-lg border border-line-strong py-2 pr-11 pl-3 font-mono text-[12px]"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setShowKey((prev) => !prev)}
                                            aria-label={showKey ? 'Hide API key' : 'Show API key'}
                                            className="absolute right-1.5 inline-flex size-8 items-center justify-center rounded text-muted hover:text-ink"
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
                            )}

                            <div>
                                <div className="mb-1 flex items-center justify-between gap-2">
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
                                        className="inline-flex min-h-7 items-center gap-1 rounded px-1.5 text-[12px] font-semibold text-forest hover:bg-soft-forest hover:text-forest-dark disabled:opacity-50"
                                    >
                                        <RefreshCw className={`size-3 ${modelsLoading ? 'animate-spin' : ''}`} />
                                        Fetch live models
                                    </button>
                                </div>
                                <input
                                    id="prov-model"
                                    required
                                    value={form.data.model_name}
                                    onChange={(e) => {
                                        setDraftTestResult(null);
                                        form.setData('model_name', e.target.value);
                                    }}
                                    placeholder="gpt-4.1-mini"
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[13px]"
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
                                                    setDraftTestResult(null);
                                                    form.setData('model_name', e.target.value);
                                                }
                                            }}
                                            className="w-full rounded-lg border border-line-strong bg-surface-muted px-2.5 py-1.5 font-mono text-[12px] text-ink"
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
                                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                                            {suggestedModels.slice(0, 4).map((m) => (
                                                <button
                                                    key={m}
                                                    type="button"
                                                    aria-pressed={form.data.model_name === m}
                                                    onClick={() => {
                                                        setDraftTestResult(null);
                                                        form.setData('model_name', m);
                                                    }}
                                                    className={`min-h-7 rounded-md border px-2 py-0.5 font-mono text-[11.5px] transition-colors ${
                                                        form.data.model_name === m
                                                            ? 'border-forest bg-soft-forest text-forest-dark'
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

                            <details
                                open={
                                    Boolean(form.data.daily_request_limit) ||
                                    Boolean(form.data.daily_token_limit) ||
                                    Boolean(form.errors.daily_request_limit) ||
                                    Boolean(form.errors.daily_token_limit) ||
                                    (isKeylessPreset && Boolean(form.errors.api_key))
                                }
                                className="group rounded-xl border border-line bg-surface-subtle/70"
                            >
                                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-[12px] font-semibold text-ink-secondary [&::-webkit-details-marker]:hidden">
                                    <span className="inline-flex items-center gap-1.5">
                                        <ChevronDown className="size-3.5 text-muted transition-transform group-open:rotate-180" />
                                        {isKeylessPreset
                                            ? 'Advanced: optional auth & daily limits'
                                            : 'Advanced: UTC daily usage limits'}
                                    </span>
                                    {(form.data.daily_request_limit || form.data.daily_token_limit) && (
                                        <span className="rounded bg-soft-forest px-1.5 py-0.5 font-mono text-[11px] text-forest-dark">
                                            Caps active
                                        </span>
                                    )}
                                </summary>
                                <div className="space-y-3 border-t border-line px-3 py-3">
                                    {isKeylessPreset && (
                                        <div>
                                            <label
                                                htmlFor="prov-api-key"
                                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                            >
                                                Optional bearer token / API key
                                            </label>
                                            <div className="relative flex items-center">
                                                <input
                                                    id="prov-api-key"
                                                    type={showKey ? 'text' : 'password'}
                                                    value={form.data.api_key}
                                                    onChange={(e) => {
                                                        setDraftTestResult(null);
                                                        form.setData('api_key', e.target.value);
                                                    }}
                                                    placeholder={apiKeyPlaceholderFor(
                                                        form.data.provider,
                                                        selectedPreset,
                                                        Boolean(editingId),
                                                    )}
                                                    className="w-full rounded-lg border border-line-strong bg-surface py-2 pr-11 pl-3 font-mono text-[12px]"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => setShowKey((prev) => !prev)}
                                                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                                                    className="absolute right-1.5 inline-flex size-8 items-center justify-center rounded text-muted hover:text-ink"
                                                >
                                                    {showKey ? (
                                                        <EyeOff className="size-4" />
                                                    ) : (
                                                        <Eye className="size-4" />
                                                    )}
                                                </button>
                                            </div>
                                            {form.errors.api_key && (
                                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                                    {form.errors.api_key}
                                                </p>
                                            )}
                                        </div>
                                    )}

                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label
                                                htmlFor="prov-daily-req-limit"
                                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                            >
                                                Daily request cap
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
                                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 font-mono text-[12px] tabular-nums"
                                            />
                                            {form.errors.daily_request_limit && (
                                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                                    {form.errors.daily_request_limit}
                                                </p>
                                            )}
                                        </div>
                                        <div>
                                            <label
                                                htmlFor="prov-daily-tok-limit"
                                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                            >
                                                Daily token cap
                                            </label>
                                            <input
                                                id="prov-daily-tok-limit"
                                                type="number"
                                                min={1}
                                                step={1}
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
                                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 font-mono text-[12px] tabular-nums"
                                            />
                                            {form.errors.daily_token_limit && (
                                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                                    {form.errors.daily_token_limit}
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                    <p className="text-[11px] text-muted">
                                        Leave blank for unlimited. When reached, CreatorOS falls back to the next active
                                        provider.
                                    </p>
                                </div>
                            </details>

                            <div className="space-y-1">
                                <label className="flex items-center gap-2 text-[13px] text-ink-secondary">
                                    <input
                                        type="checkbox"
                                        checked={form.data.is_default}
                                        onChange={(e) => form.setData('is_default', e.target.checked)}
                                        className="size-4 rounded accent-forest"
                                    />
                                    <span>Set as workspace default provider</span>
                                </label>
                                {form.data.is_default &&
                                    activeDefaultProvider &&
                                    activeDefaultProvider.id !== editingId && (
                                        <p className="pl-6 text-[11.5px] font-medium text-amber">
                                            Replaces {activeDefaultProvider.display_name} as the workspace default.
                                        </p>
                                    )}
                            </div>

                            {draftTestResult && (
                                <p
                                    role={draftTestResult.ok ? 'status' : 'alert'}
                                    className={`rounded-lg border px-3 py-2 text-[12px] font-medium ${
                                        draftTestResult.ok
                                            ? 'border-forest/25 bg-soft-forest text-forest-dark'
                                            : 'border-crimson/25 bg-soft-crimson text-crimson'
                                    }`}
                                >
                                    {draftTestResult.text}
                                </p>
                            )}

                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    disabled={draftTesting || form.processing}
                                    onClick={() => void testDraftConnection()}
                                    className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-[13px] font-semibold text-ink-secondary hover:border-forest hover:text-forest-dark disabled:opacity-60"
                                >
                                    {draftTesting ? (
                                        <Loader2 className="size-4 animate-spin" />
                                    ) : (
                                        <Zap className="size-4 text-forest" />
                                    )}
                                    <span>{draftTesting ? 'Testing…' : 'Test connection'}</span>
                                </button>
                                <button
                                    type="submit"
                                    disabled={form.processing}
                                    className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                                >
                                    {form.processing ? (
                                        <Loader2 className="size-4 animate-spin" />
                                    ) : (
                                        <Sparkles className="size-4" />
                                    )}
                                    <span>
                                        {form.processing ? 'Saving…' : editingId ? 'Save provider' : 'Add provider'}
                                    </span>
                                </button>
                            </div>
                        </form>
                    </section>
                )}
            </div>

            <ConfirmDialog
                open={Boolean(deleteTarget)}
                tone="danger"
                title={deleteTarget ? `Delete "${deleteTarget.display_name}"?` : 'Delete AI provider?'}
                description="This permanently deletes the encrypted API key and configuration. Any jobs explicitly routed to this key will fail until another provider is selected."
                confirmLabel={isPending('delete-provider') ? 'Deleting…' : 'Delete provider'}
                loading={isPending('delete-provider')}
                onCancel={() => setDeleteTarget(null)}
                onConfirm={() => {
                    if (!deleteTarget) return;
                    const id = deleteTarget.id;
                    const name = deleteTarget.display_name;
                    router.delete(`/providers/${id}`, {
                        preserveScroll: true,
                        ...track('delete-provider', {
                            onFinish: () => setDeleteTarget(null),
                        }),
                        onSuccess: () => setLocalToast({ message: `Deleted ${name}.` }),
                        onError: () => setLocalToast({ message: `Could not delete ${name}.`, isError: true }),
                    });
                }}
            />
        </StudioLayout>
    );
}
