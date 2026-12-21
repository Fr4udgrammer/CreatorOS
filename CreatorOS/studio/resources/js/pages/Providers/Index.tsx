import { Head, router, useForm, usePage } from '@inertiajs/react';
import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, RefreshCw, Sparkles, Star, Trash2, Zap } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import StudioLayout from '../../layouts/StudioLayout';
import { csrfHeaders } from '../../lib/csrf';
import type { ProviderCatalogMeta, ProviderKind, PublicAIProvider, SharedPageProps } from '../../types/creatoros';

interface Props {
    providers: PublicAIProvider[];
    env_fallback_configured: boolean;
    env_fallback_model: string | null;
    catalog: Record<ProviderKind, ProviderCatalogMeta>;
}

export default function ProvidersIndex({ providers, env_fallback_configured, env_fallback_model, catalog }: Props) {
    const user = usePage<SharedPageProps>().props.auth.user;
    const canEdit = user?.role === 'admin' || user?.role === 'editor';

    const [editingId, setEditingId] = useState<string | null>(null);
    const [showKey, setShowKey] = useState(false);
    const [liveModels, setLiveModels] = useState<string[]>([]);
    const [modelsLoading, setModelsLoading] = useState(false);
    const [modelsError, setModelsError] = useState<string | null>(null);
    const [testingId, setTestingId] = useState<string | null>(null);
    const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
    const [localToast, setLocalToast] = useState<string | null>(null);

    const form = useForm<{
        provider: ProviderKind;
        display_name: string;
        model_name: string;
        api_key: string;
        base_url: string;
        is_default: boolean;
    }>({
        provider: 'openai',
        display_name: '',
        model_name: catalog.openai?.suggested_models[0] ?? 'gpt-4.1-mini',
        api_key: '',
        base_url: '',
        is_default: true,
    });

    const currentMeta = catalog[form.data.provider];
    const suggestedModels = liveModels.length > 0 ? liveModels : (currentMeta?.suggested_models ?? []);

    function selectProviderType(next: ProviderKind) {
        const meta = catalog[next];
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
        setLiveModels([]);
        setModelsError(null);
        form.setData({
            provider: p.provider,
            display_name: p.display_name,
            model_name: p.model_name,
            api_key: '',
            base_url: p.base_url,
            is_default: p.is_default,
        });
    }

    const QUICK_PRESETS: {
        label: string;
        provider: ProviderKind;
        base_url: string;
        model: string;
    }[] = [
        {
            label: 'Groq',
            provider: 'openai_compatible',
            base_url: 'https://api.groq.com/openai/v1',
            model: 'llama-3.3-70b-versatile',
        },
        {
            label: 'OpenRouter',
            provider: 'openai_compatible',
            base_url: 'https://openrouter.ai/api/v1',
            model: 'openai/gpt-4.1-mini',
        },
        {
            label: 'LM Studio',
            provider: 'openai_compatible',
            base_url: 'http://host.docker.internal:1234/v1',
            model: '',
        },
        { label: 'Ollama', provider: 'ollama', base_url: 'http://host.docker.internal:11434', model: 'llama3.1:8b' },
    ];

    function applyPreset(preset: (typeof QUICK_PRESETS)[number]) {
        setLiveModels([]);
        setModelsError(null);
        form.setData((prev) => ({
            ...prev,
            provider: preset.provider,
            base_url: preset.base_url,
            model_name: preset.model,
            display_name: prev.display_name || preset.label,
        }));
    }

    function resetForm() {
        setEditingId(null);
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
                            return (
                                <article
                                    key={p.id}
                                    className="rounded-2xl border border-line bg-surface p-5 transition hover:border-line-strong"
                                >
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <KeyRound className="size-4 text-forest" />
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
                                            </div>
                                            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[12px] text-muted">
                                                <span>Model: {p.model_name}</span>
                                                <span>Key: {p.key_hint || 'None'}</span>
                                                {p.base_url && <span className="truncate">URL: {p.base_url}</span>}
                                            </div>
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
                                    {QUICK_PRESETS.map((preset) => (
                                        <button
                                            key={preset.label}
                                            type="button"
                                            onClick={() => applyPreset(preset)}
                                            className="rounded-full border border-line-strong bg-surface px-2.5 py-1 text-[12px] font-semibold text-ink-secondary hover:border-forest hover:text-forest"
                                        >
                                            {preset.label}
                                        </button>
                                    ))}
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
                                    onChange={(e) => form.setData('base_url', e.target.value)}
                                    placeholder={currentMeta?.default_base_url || 'https://api.openai.com/v1'}
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[12px] focus:border-forest focus:outline-none"
                                />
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
