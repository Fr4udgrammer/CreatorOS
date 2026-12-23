import { Head, router, useForm, usePage } from '@inertiajs/react';
import { Activity, ExternalLink, Loader2, Plus, Power, Puzzle, Settings2, Star, Trash2, Zap } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { OverflowMenu, type OverflowMenuItem } from '../../components/OverflowMenu';
import { StatusChip } from '../../components/StatusChip';
import StudioLayout, { type LocalToastValue } from '../../layouts/StudioLayout';
import { csrfHeaders } from '../../lib/csrf';
import { formatCapability, formatPluginCategory, formatPluginDriver, formatRelativeTime } from '../../lib/labels';
import { useActionPending } from '../../lib/useActionPending';
import type {
    PluginCategory,
    PluginDriver,
    PluginExecution,
    PluginTemplate,
    PublicPlugin,
    SharedPageProps,
    WebhookDelivery,
} from '../../types/creatoros';

interface Props {
    plugins: PublicPlugin[];
    catalog: PluginTemplate[];
    executions: PluginExecution[];
    deliveries: WebhookDelivery[];
}

const PLUGIN_CATEGORIES: PluginCategory[] = [
    'video_renderer',
    'research_enrichment',
    'asset_sourcing',
    'tts_voice',
    'post_publish',
];

const ELEVENLABS_VOICE_PRESETS = [
    { id: 'JBFqnCBsd6RMkjVDRZzb', label: 'George — Warm British Narrator' },
    { id: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel — Calm American' },
    { id: 'pNInz6obpgDQGcFmaJgB', label: 'Adam — Deep Documentary' },
    { id: 'EXAVITQu4vr4xnSDxMaL', label: 'Sarah — Soft Expressive' },
    { id: 'ErXwobaYiN019PkySvjV', label: 'Antoni — Crisp Explainer' },
    { id: 'TxGEqnHWrfWFTfGW9XjX', label: 'Josh — Energetic YouTube' },
];

const ELEVENLABS_MODELS = [
    { id: 'eleven_multilingual_v2', label: 'Multilingual v2 (Highest Quality)' },
    { id: 'eleven_turbo_v2_5', label: 'Turbo v2.5 (Fast & Natural)' },
    { id: 'eleven_flash_v2_5', label: 'Flash v2.5 (Lowest Latency)' },
    { id: 'eleven_monolingual_v1', label: 'English v1 (Classic)' },
];

interface ElevenLabsVoice {
    voice_id: string;
    name: string;
    category?: string;
}

export default function PluginsIndex({ plugins, catalog, executions, deliveries }: Props) {
    const user = usePage<SharedPageProps>().props.auth.user;
    const canEdit = user?.role === 'admin' || user?.role === 'editor';
    const { isPending, track } = useActionPending();

    const [testingId, setTestingId] = useState<string | null>(null);
    const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
    const [discoveredVoices, setDiscoveredVoices] = useState<Record<string, ElevenLabsVoice[]>>({});
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editSecret, setEditSecret] = useState('');
    const [editVoiceId, setEditVoiceId] = useState('');
    const [editModelId, setEditModelId] = useState('eleven_multilingual_v2');
    const [savingEdit, setSavingEdit] = useState(false);
    const [localToast, setLocalToast] = useState<LocalToastValue>(null);
    const [telemetryTab, setTelemetryTab] = useState<'executions' | 'webhooks'>('executions');
    const [deleteTarget, setDeleteTarget] = useState<PublicPlugin | null>(null);

    const form = useForm<{
        slug: string;
        name: string;
        category: PluginCategory;
        driver: PluginDriver;
        endpoint_url: string;
        secret: string;
        config: Record<string, string>;
        is_default: boolean;
    }>({
        slug: '',
        name: '',
        category: 'video_renderer',
        driver: 'http_webhook',
        endpoint_url: '',
        secret: '',
        config: {
            voice_id: 'JBFqnCBsd6RMkjVDRZzb',
            model_id: 'eleven_multilingual_v2',
        },
        is_default: false,
    });

    function resolveVoiceLabel(pluginId: string, voiceId: string): string {
        const discovered = discoveredVoices[pluginId]?.find((v) => v.voice_id === voiceId);
        if (discovered) return discovered.name;
        const preset = ELEVENLABS_VOICE_PRESETS.find((v) => v.id === voiceId);
        if (preset) return preset.label.split(' — ')[0];
        return `${voiceId.slice(0, 8)}…`;
    }

    function resolveModelLabel(modelId: string): string {
        const found = ELEVENLABS_MODELS.find((m) => m.id === modelId);
        return found ? found.label.split(' (')[0] : modelId;
    }

    function handleCreate(e: FormEvent) {
        e.preventDefault();
        form.transform((data) => ({
            ...data,
            config: data.driver === 'elevenlabs' ? data.config : {},
        }));
        form.post('/plugins', {
            preserveScroll: true,
            onSuccess: () => {
                form.reset();
                setLocalToast({ message: 'Plugin registered.' });
            },
            onError: (errors) => {
                const msg = Object.values(errors).filter(Boolean).join(' ');
                setLocalToast({ message: msg || 'Could not register plugin.', isError: true });
            },
        });
    }

    function openEdit(p: PublicPlugin) {
        if (editingId === p.id) {
            setEditingId(null);
            return;
        }
        setEditingId(p.id);
        setEditSecret('');
        setEditVoiceId(
            typeof p.config?.voice_id === 'string' && p.config.voice_id ? p.config.voice_id : 'JBFqnCBsd6RMkjVDRZzb',
        );
        setEditModelId(
            typeof p.config?.model_id === 'string' && p.config.model_id ? p.config.model_id : 'eleven_multilingual_v2',
        );
    }

    function savePluginEdit(p: PublicPlugin) {
        setSavingEdit(true);
        const existingCfg: Record<string, string> = {};
        for (const [k, v] of Object.entries(p.config || {})) {
            if (typeof v === 'string') {
                existingCfg[k] = v;
            }
        }
        const payload: { config: Record<string, string>; secret?: string } = {
            config: {
                ...existingCfg,
                voice_id: editVoiceId.trim() || 'JBFqnCBsd6RMkjVDRZzb',
                model_id: editModelId.trim() || 'eleven_multilingual_v2',
            },
        };
        if (editSecret.trim() !== '') {
            payload.secret = editSecret.trim();
        }
        router.patch(`/plugins/${p.id}`, payload, {
            preserveScroll: true,
            onFinish: () => setSavingEdit(false),
            onSuccess: () => {
                setEditingId(null);
                setEditSecret('');
                setLocalToast({ message: `Saved settings for ${p.name}.` });
            },
            onError: (errors) => {
                const msg = Object.values(errors).filter(Boolean).join(' ');
                setLocalToast({ message: msg || `Could not update ${p.name}.`, isError: true });
            },
        });
    }

    async function runHealthTest(p: PublicPlugin) {
        setTestingId(p.id);
        try {
            const res = await fetch(`/plugins/${p.id}/test`, {
                method: 'POST',
                headers: csrfHeaders(),
            });
            const body = await res.json();
            if (!res.ok || !body.ok) {
                setTestResults((prev) => ({
                    ...prev,
                    [p.id]: { ok: false, text: body.message || body.detail || 'Health check failed' },
                }));
            } else {
                const voicesCount = body.details?.voices_count;
                if (Array.isArray(body.details?.voices)) {
                    setDiscoveredVoices((prev) => ({ ...prev, [p.id]: body.details.voices }));
                }
                const suffix = typeof voicesCount === 'number' ? ` · ${voicesCount} voices` : '';
                setTestResults((prev) => ({
                    ...prev,
                    [p.id]: { ok: true, text: `Healthy (${body.latency_ms}ms${suffix})` },
                }));
                router.reload({ only: ['plugins'] });
            }
        } catch (err) {
            setTestResults((prev) => ({
                ...prev,
                [p.id]: { ok: false, text: err instanceof Error ? err.message : 'Network error' },
            }));
        } finally {
            setTestingId(null);
        }
    }

    const installedSlugs = new Set(plugins.map((p) => p.slug));

    return (
        <StudioLayout activeNav="plugins" localToast={localToast} onClearLocalToast={() => setLocalToast(null)}>
            <Head title="Plugins — CreatorOS" />

            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-[20px] font-bold tracking-tight text-ink">
                        Studio Plugins &amp; Render Runners
                    </h1>
                    <p className="text-[13px] text-muted">
                        Connect video renderers, voiceover engines, transcript importers, and open media search.
                    </p>
                </div>
            </div>

            {/* Built-in Plugin Catalog */}
            <section className="mb-6">
                <h2 className="mb-2.5 text-[14px] font-bold text-ink">Available Integrations</h2>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {catalog.map((tpl) => {
                        const isInstalled = installedSlugs.has(tpl.slug);
                        const installKey = `install-${tpl.slug}`;
                        return (
                            <article
                                key={tpl.slug}
                                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-4"
                            >
                                <div>
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <span className="rounded-md bg-soft-forest px-2 py-0.5 text-[11px] font-semibold text-forest-dark">
                                                {formatPluginCategory(tpl.category)}
                                            </span>
                                            <h3 className="mt-1.5 text-[14px] font-bold text-ink">{tpl.name}</h3>
                                        </div>
                                        {tpl.open_source_repo && (
                                            <a
                                                href={tpl.open_source_repo}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="inline-flex items-center gap-1 text-[11px] font-medium text-muted hover:text-forest"
                                            >
                                                Source <ExternalLink className="size-3" />
                                            </a>
                                        )}
                                    </div>
                                    <p className="mt-1.5 text-[12px] leading-relaxed text-ink-secondary">
                                        {tpl.description}
                                    </p>
                                    <div className="mt-2.5 flex flex-wrap gap-1">
                                        {tpl.capabilities.map((cap) => (
                                            <span
                                                key={cap}
                                                className="rounded bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-ink-secondary"
                                            >
                                                {formatCapability(cap)}
                                            </span>
                                        ))}
                                    </div>
                                </div>

                                {canEdit && (
                                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
                                        <span className="truncate font-mono text-[11px] text-muted">
                                            {tpl.default_endpoint}
                                        </span>
                                        <button
                                            type="button"
                                            disabled={isPending(installKey)}
                                            onClick={() => {
                                                if (tpl.driver === 'http_webhook') {
                                                    form.setData({
                                                        slug: 'my-custom-plugin',
                                                        name: 'Custom Studio Service',
                                                        category: tpl.category,
                                                        driver: 'http_webhook',
                                                        endpoint_url: tpl.default_endpoint,
                                                        secret: '',
                                                        config: {
                                                            voice_id: 'JBFqnCBsd6RMkjVDRZzb',
                                                            model_id: 'eleven_multilingual_v2',
                                                        },
                                                        is_default: false,
                                                    });
                                                    document.getElementById('pl-url')?.focus();
                                                    return;
                                                }
                                                if (tpl.driver === 'elevenlabs') {
                                                    form.setData({
                                                        slug: tpl.slug,
                                                        name: tpl.name,
                                                        category: tpl.category,
                                                        driver: 'elevenlabs',
                                                        endpoint_url: tpl.default_endpoint,
                                                        secret: '',
                                                        config: {
                                                            voice_id: 'JBFqnCBsd6RMkjVDRZzb',
                                                            model_id: 'eleven_multilingual_v2',
                                                        },
                                                        is_default: true,
                                                    });
                                                    document.getElementById('pl-secret')?.focus();
                                                    return;
                                                }
                                                router.post(
                                                    '/plugins/install-template',
                                                    { slug: tpl.slug },
                                                    {
                                                        preserveScroll: true,
                                                        ...track(installKey),
                                                    },
                                                );
                                            }}
                                            className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold disabled:opacity-60 ${
                                                isInstalled
                                                    ? 'border border-forest/30 bg-soft-forest text-forest-dark hover:bg-forest hover:text-white'
                                                    : 'bg-forest text-white hover:bg-forest-dark'
                                            }`}
                                        >
                                            {isPending(installKey) && <Loader2 className="size-3.5 animate-spin" />}
                                            {tpl.driver === 'http_webhook' || tpl.driver === 'elevenlabs'
                                                ? isInstalled
                                                    ? 'Add Another →'
                                                    : 'Configure →'
                                                : isPending(installKey)
                                                  ? 'Enabling…'
                                                  : isInstalled
                                                    ? 'Ensure Enabled'
                                                    : 'Install'}
                                        </button>
                                    </div>
                                )}
                            </article>
                        );
                    })}
                </div>
            </section>

            <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
                {/* Installed Plugins */}
                <section className="space-y-3">
                    <h2 className="text-[14px] font-bold text-ink">Installed Plugins ({plugins.length})</h2>
                    {plugins.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-8 text-center text-[13px] text-muted">
                            No plugins installed yet. Install a renderer or voice integration above, or register a
                            custom service on the right.
                        </div>
                    ) : (
                        plugins.map((p) => {
                            const ping = testResults[p.id];
                            const healthStatus = !p.is_enabled ? 'inactive' : p.last_health_status;
                            const voiceId =
                                typeof p.config?.voice_id === 'string' && p.config.voice_id
                                    ? p.config.voice_id
                                    : 'JBFqnCBsd6RMkjVDRZzb';
                            const modelId =
                                typeof p.config?.model_id === 'string' && p.config.model_id
                                    ? p.config.model_id
                                    : 'eleven_multilingual_v2';

                            const menuItems: OverflowMenuItem[] = [];
                            if (!p.is_default && p.is_enabled) {
                                menuItems.push({
                                    label: 'Set as default',
                                    icon: <Star className="size-3.5" />,
                                    onClick: () =>
                                        router.patch(
                                            `/plugins/${p.id}`,
                                            { is_default: true },
                                            { preserveScroll: true },
                                        ),
                                });
                            }
                            menuItems.push({
                                label: p.is_enabled ? 'Disable plugin' : 'Enable plugin',
                                icon: <Power className="size-3.5" />,
                                onClick: () =>
                                    router.patch(
                                        `/plugins/${p.id}`,
                                        { is_enabled: !p.is_enabled },
                                        { preserveScroll: true },
                                    ),
                            });
                            menuItems.push({
                                label: 'Remove plugin…',
                                icon: <Trash2 className="size-3.5" />,
                                tone: 'danger',
                                onClick: () => setDeleteTarget(p),
                            });

                            return (
                                <article key={p.id} className="rounded-2xl border border-line bg-surface p-4">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Puzzle className="size-4 text-forest" />
                                                <h3 className="text-[14px] font-bold text-ink">{p.name}</h3>
                                                {p.is_default && (
                                                    <span className="inline-flex items-center gap-1 rounded-md bg-soft-forest px-2 py-0.5 text-[11px] font-semibold text-forest-dark">
                                                        <Star className="size-3 fill-current" />
                                                        Default
                                                    </span>
                                                )}
                                                <StatusChip status={healthStatus} />
                                            </div>
                                            <p className="mt-1 truncate text-[12px] text-muted">
                                                <span className="font-medium text-ink-secondary">
                                                    {formatPluginDriver(p.driver)}
                                                </span>{' '}
                                                · <span className="font-mono">{p.endpoint_url}</span>
                                            </p>
                                            {p.driver === 'elevenlabs' && (
                                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-secondary">
                                                    <span className="rounded bg-surface-muted px-2 py-0.5">
                                                        Voice: <strong>{resolveVoiceLabel(p.id, voiceId)}</strong>
                                                    </span>
                                                    <span className="rounded bg-surface-muted px-2 py-0.5">
                                                        Model: {resolveModelLabel(modelId)}
                                                    </span>
                                                    <span className="rounded bg-surface-muted px-2 py-0.5 font-mono">
                                                        Key:{' '}
                                                        {p.secret_hint || (p.has_secret ? 'Configured' : 'Missing')}
                                                    </span>
                                                </div>
                                            )}
                                            {ping && (
                                                <p
                                                    role={ping.ok ? 'status' : 'alert'}
                                                    className={`mt-1.5 text-[12px] font-medium ${
                                                        ping.ok ? 'text-forest-dark' : 'text-crimson'
                                                    }`}
                                                >
                                                    {ping.text}
                                                </p>
                                            )}
                                            {!ping && p.last_health_error && (
                                                <p role="alert" className="mt-1.5 text-[12px] text-crimson">
                                                    {p.last_health_error}
                                                </p>
                                            )}
                                        </div>

                                        {canEdit && (
                                            <div className="flex items-center gap-1.5">
                                                {p.driver === 'elevenlabs' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => openEdit(p)}
                                                        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-semibold text-ink-secondary hover:bg-surface-subtle hover:text-ink max-sm:min-h-11"
                                                    >
                                                        <Settings2 className="size-3.5" />
                                                        {editingId === p.id ? 'Close' : 'Configure'}
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    disabled={testingId === p.id}
                                                    onClick={() => void runHealthTest(p)}
                                                    className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-semibold text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-50 max-sm:min-h-11"
                                                >
                                                    {testingId === p.id ? (
                                                        <Loader2 className="size-3.5 animate-spin" />
                                                    ) : (
                                                        <Zap className="size-3.5 text-forest" />
                                                    )}
                                                    {testingId === p.id ? 'Testing…' : 'Test'}
                                                </button>
                                                <OverflowMenu label={`More actions for ${p.name}`} items={menuItems} />
                                            </div>
                                        )}
                                    </div>

                                    {canEdit && editingId === p.id && p.driver === 'elevenlabs' && (
                                        <div className="mt-3 space-y-3 border-t border-line pt-3">
                                            <div className="grid gap-3 sm:grid-cols-2">
                                                <div>
                                                    <label
                                                        htmlFor={`el-voice-${p.id}`}
                                                        className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                    >
                                                        Voice ID
                                                    </label>
                                                    <input
                                                        id={`el-voice-${p.id}`}
                                                        value={editVoiceId}
                                                        onChange={(e) => setEditVoiceId(e.target.value)}
                                                        placeholder="JBFqnCBsd6RMkjVDRZzb"
                                                        className="w-full rounded-lg border border-line-strong px-2.5 py-1.5 font-mono text-[12px]"
                                                    />
                                                    <select
                                                        aria-label="Pick ElevenLabs voice preset"
                                                        value=""
                                                        onChange={(e) => {
                                                            if (e.target.value) setEditVoiceId(e.target.value);
                                                        }}
                                                        className="mt-1.5 w-full rounded-lg border border-line bg-surface-subtle px-2 py-1 text-[11px] text-ink-secondary"
                                                    >
                                                        <option value="">
                                                            {discoveredVoices[p.id]?.length
                                                                ? 'Pick from your ElevenLabs account voices…'
                                                                : 'Or pick a popular voice preset…'}
                                                        </option>
                                                        {(discoveredVoices[p.id] || []).map((v) => (
                                                            <option key={v.voice_id} value={v.voice_id}>
                                                                {v.name} ({v.voice_id.slice(0, 8)}…)
                                                            </option>
                                                        ))}
                                                        {ELEVENLABS_VOICE_PRESETS.map((v) => (
                                                            <option key={v.id} value={v.id}>
                                                                {v.label}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                                <div>
                                                    <label
                                                        htmlFor={`el-model-${p.id}`}
                                                        className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                    >
                                                        Voice model
                                                    </label>
                                                    <select
                                                        id={`el-model-${p.id}`}
                                                        value={editModelId}
                                                        onChange={(e) => setEditModelId(e.target.value)}
                                                        className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px]"
                                                    >
                                                        {ELEVENLABS_MODELS.map((m) => (
                                                            <option key={m.id} value={m.id}>
                                                                {m.label}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                            </div>
                                            <div>
                                                <label
                                                    htmlFor={`el-secret-${p.id}`}
                                                    className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                >
                                                    Update API key (leave blank to keep existing)
                                                </label>
                                                <input
                                                    id={`el-secret-${p.id}`}
                                                    type="password"
                                                    value={editSecret}
                                                    onChange={(e) => setEditSecret(e.target.value)}
                                                    placeholder="sk_…"
                                                    className="w-full rounded-lg border border-line-strong px-2.5 py-1.5 font-mono text-[12px]"
                                                />
                                            </div>
                                            <div className="flex justify-end gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => setEditingId(null)}
                                                    className="min-h-9 rounded-lg border border-line px-3 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle"
                                                >
                                                    Cancel
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={savingEdit}
                                                    onClick={() => savePluginEdit(p)}
                                                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-forest px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:opacity-50"
                                                >
                                                    {savingEdit && <Loader2 className="size-3.5 animate-spin" />}
                                                    {savingEdit ? 'Saving…' : 'Save ElevenLabs settings'}
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </article>
                            );
                        })
                    )}
                </section>

                {/* Register Custom Service Form */}
                {canEdit && (
                    <section className="h-fit rounded-2xl border border-line bg-surface p-5">
                        <h2 className="mb-2 text-[15px] font-bold text-ink">Register Custom Service</h2>
                        <p className="mb-3.5 text-[12px] text-muted">
                            Connect any compatible local or remote media service (Kokoro TTS, WhisperX, Remotion, or n8n
                            workflows).
                        </p>
                        <form onSubmit={handleCreate} className="space-y-3">
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div>
                                    <label
                                        htmlFor="pl-slug"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Identifier slug
                                    </label>
                                    <input
                                        id="pl-slug"
                                        required
                                        value={form.data.slug}
                                        onChange={(e) => form.setData('slug', e.target.value)}
                                        placeholder="kokoro-tts"
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[12px]"
                                    />
                                    {form.errors.slug && (
                                        <p role="alert" className="mt-1 text-[12px] text-crimson">
                                            {form.errors.slug}
                                        </p>
                                    )}
                                </div>
                                <div>
                                    <label
                                        htmlFor="pl-name"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Display name
                                    </label>
                                    <input
                                        id="pl-name"
                                        required
                                        value={form.data.name}
                                        onChange={(e) => form.setData('name', e.target.value)}
                                        placeholder="Kokoro Local Voice"
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                                    />
                                    {form.errors.name && (
                                        <p role="alert" className="mt-1 text-[12px] text-crimson">
                                            {form.errors.name}
                                        </p>
                                    )}
                                </div>
                            </div>

                            <div className="grid gap-3 sm:grid-cols-2">
                                <div>
                                    <label
                                        htmlFor="pl-cat"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Category
                                    </label>
                                    <select
                                        id="pl-cat"
                                        value={form.data.category}
                                        onChange={(e) => form.setData('category', e.target.value as PluginCategory)}
                                        className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[12px]"
                                    >
                                        {PLUGIN_CATEGORIES.map((cat) => (
                                            <option key={cat} value={cat}>
                                                {formatPluginCategory(cat)}
                                            </option>
                                        ))}
                                    </select>
                                    {form.errors.category && (
                                        <p role="alert" className="mt-1 text-[12px] text-crimson">
                                            {form.errors.category}
                                        </p>
                                    )}
                                </div>
                                <div>
                                    <label
                                        htmlFor="pl-drv"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Integration type
                                    </label>
                                    <select
                                        id="pl-drv"
                                        value={form.data.driver}
                                        onChange={(e) => {
                                            const drv = e.target.value as PluginDriver;
                                            form.setData('driver', drv);
                                            if (drv === 'elevenlabs') {
                                                form.setData((prev) => ({
                                                    ...prev,
                                                    driver: 'elevenlabs',
                                                    category: 'tts_voice',
                                                    endpoint_url: prev.endpoint_url || 'https://api.elevenlabs.io',
                                                    slug: prev.slug || 'elevenlabs-tts',
                                                    name: prev.name || 'ElevenLabs Neural Voice',
                                                }));
                                            }
                                        }}
                                        className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[12px]"
                                    >
                                        <option value="http_webhook">Custom Webhook</option>
                                        <option value="elevenlabs">ElevenLabs Voice</option>
                                        <option value="hyperframes_brag">HyperFrames Studio</option>
                                        <option value="yt_dlp">YouTube Transcripts</option>
                                        <option value="ffmpeg">FFmpeg Packager</option>
                                        <option value="open_assets">Open Media Search</option>
                                    </select>
                                    {form.errors.driver && (
                                        <p role="alert" className="mt-1 text-[12px] text-crimson">
                                            {form.errors.driver}
                                        </p>
                                    )}
                                </div>
                            </div>

                            <div>
                                <label
                                    htmlFor="pl-url"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Service URL
                                </label>
                                <input
                                    id="pl-url"
                                    required
                                    value={form.data.endpoint_url}
                                    onChange={(e) => form.setData('endpoint_url', e.target.value)}
                                    placeholder="http://localhost:9200"
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[12px]"
                                />
                                {form.errors.endpoint_url && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {form.errors.endpoint_url}
                                    </p>
                                )}
                            </div>

                            <div>
                                <label
                                    htmlFor="pl-secret"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    {form.data.driver === 'elevenlabs'
                                        ? 'ElevenLabs API key'
                                        : 'Signing secret or API key (optional)'}
                                </label>
                                <input
                                    id="pl-secret"
                                    type="password"
                                    required={form.data.driver === 'elevenlabs'}
                                    value={form.data.secret}
                                    onChange={(e) => form.setData('secret', e.target.value)}
                                    placeholder={
                                        form.data.driver === 'elevenlabs'
                                            ? 'sk_… (encrypted at rest)'
                                            : 'Encrypted at rest'
                                    }
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[12px]"
                                />
                                {form.errors.secret && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {form.errors.secret}
                                    </p>
                                )}
                            </div>

                            {form.data.driver === 'elevenlabs' && (
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <div>
                                        <label
                                            htmlFor="pl-el-voice"
                                            className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                        >
                                            Voice ID
                                        </label>
                                        <input
                                            id="pl-el-voice"
                                            value={form.data.config.voice_id || ''}
                                            onChange={(e) =>
                                                form.setData('config', {
                                                    ...form.data.config,
                                                    voice_id: e.target.value,
                                                })
                                            }
                                            placeholder="JBFqnCBsd6RMkjVDRZzb"
                                            className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[12px]"
                                        />
                                        <select
                                            aria-label="Popular ElevenLabs voices"
                                            value=""
                                            onChange={(e) => {
                                                if (e.target.value) {
                                                    form.setData('config', {
                                                        ...form.data.config,
                                                        voice_id: e.target.value,
                                                    });
                                                }
                                            }}
                                            className="mt-1.5 w-full rounded-lg border border-line bg-surface-subtle px-2 py-1 text-[11px] text-ink-secondary"
                                        >
                                            <option value="">Pick a popular voice preset…</option>
                                            {ELEVENLABS_VOICE_PRESETS.map((v) => (
                                                <option key={v.id} value={v.id}>
                                                    {v.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label
                                            htmlFor="pl-el-model"
                                            className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                        >
                                            Voice model
                                        </label>
                                        <select
                                            id="pl-el-model"
                                            value={form.data.config.model_id || 'eleven_multilingual_v2'}
                                            onChange={(e) =>
                                                form.setData('config', {
                                                    ...form.data.config,
                                                    model_id: e.target.value,
                                                })
                                            }
                                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[12px]"
                                        >
                                            {ELEVENLABS_MODELS.map((m) => (
                                                <option key={m.id} value={m.id}>
                                                    {m.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                            )}

                            <label className="flex items-center gap-2 text-[13px] text-ink-secondary">
                                <input
                                    type="checkbox"
                                    checked={form.data.is_default}
                                    onChange={(e) => form.setData('is_default', e.target.checked)}
                                    className="size-4 rounded accent-forest"
                                />
                                <span>Set as default for this category</span>
                            </label>

                            <button
                                type="submit"
                                disabled={form.processing}
                                className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                            >
                                {form.processing ? (
                                    <Loader2 className="size-4 animate-spin" />
                                ) : (
                                    <Plus className="size-4" />
                                )}
                                <span>{form.processing ? 'Saving…' : 'Register plugin'}</span>
                            </button>
                        </form>
                    </section>
                )}
            </div>

            {/* Executions & Webhook Telemetry */}
            <section className="mt-6 rounded-2xl border border-line bg-surface p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Activity className="size-4 text-forest" />
                        <h2 className="text-[14px] font-bold text-ink">Plugin &amp; Webhook Activity</h2>
                    </div>
                    <div
                        role="tablist"
                        aria-label="Plugin activity logs"
                        className="flex gap-1 rounded-lg bg-surface-muted p-1 text-[12px] font-semibold"
                    >
                        <button
                            type="button"
                            role="tab"
                            aria-selected={telemetryTab === 'executions'}
                            onClick={() => setTelemetryTab('executions')}
                            className={`rounded-md px-2.5 py-1 transition ${
                                telemetryTab === 'executions'
                                    ? 'bg-surface text-ink shadow-2xs'
                                    : 'text-muted hover:text-ink'
                            }`}
                        >
                            Plugin Runs ({executions.length})
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={telemetryTab === 'webhooks'}
                            onClick={() => setTelemetryTab('webhooks')}
                            className={`rounded-md px-2.5 py-1 transition ${
                                telemetryTab === 'webhooks'
                                    ? 'bg-surface text-ink shadow-2xs'
                                    : 'text-muted hover:text-ink'
                            }`}
                        >
                            n8n Webhooks ({deliveries.length})
                        </button>
                    </div>
                </div>

                {telemetryTab === 'executions' ? (
                    <div role="tabpanel" className="overflow-x-auto">
                        <table className="w-full text-left text-[12px]">
                            <thead className="border-b border-line text-[11px] uppercase text-muted">
                                <tr>
                                    <th className="py-2 pr-3">Plugin</th>
                                    <th className="py-2 pr-3">Hook</th>
                                    <th className="py-2 pr-3">Status</th>
                                    <th className="py-2 pr-3">Duration</th>
                                    <th className="py-2 pr-3">Started</th>
                                    <th className="py-2">Summary / Error</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {executions.length === 0 ? (
                                    <tr>
                                        <td colSpan={6} className="py-6 text-center text-muted">
                                            No plugin executions recorded yet.
                                        </td>
                                    </tr>
                                ) : (
                                    executions.map((ex) => (
                                        <tr key={ex.id}>
                                            <td className="py-2.5 pr-3 font-medium text-ink">{ex.plugin_name}</td>
                                            <td className="py-2.5 pr-3 font-mono text-muted">{ex.hook}</td>
                                            <td className="py-2.5 pr-3">
                                                <StatusChip status={ex.status} />
                                            </td>
                                            <td className="py-2.5 pr-3 font-mono tabular-nums">
                                                {ex.duration_ms != null ? `${ex.duration_ms}ms` : '—'}
                                            </td>
                                            <td className="py-2.5 pr-3 font-mono text-muted" title={ex.started_at}>
                                                {formatRelativeTime(ex.started_at)}
                                            </td>
                                            <td
                                                className={`py-2.5 ${
                                                    ex.error_message ? 'text-crimson' : 'text-ink-secondary'
                                                }`}
                                            >
                                                {ex.error_message || ex.input_summary || '—'}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <div role="tabpanel" className="overflow-x-auto">
                        <table className="w-full text-left text-[12px]">
                            <thead className="border-b border-line text-[11px] uppercase text-muted">
                                <tr>
                                    <th className="py-2 pr-3">Event</th>
                                    <th className="py-2 pr-3">Target</th>
                                    <th className="py-2 pr-3">Status</th>
                                    <th className="py-2 pr-3">HTTP</th>
                                    <th className="py-2 pr-3">Time</th>
                                    <th className="py-2">Error</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {deliveries.length === 0 ? (
                                    <tr>
                                        <td colSpan={6} className="py-6 text-center text-muted">
                                            No n8n webhook deliveries recorded yet.
                                        </td>
                                    </tr>
                                ) : (
                                    deliveries.map((d) => (
                                        <tr key={d.id}>
                                            <td className="py-2.5 pr-3 font-mono font-medium text-ink">
                                                {d.event_name}
                                            </td>
                                            <td className="max-w-[260px] truncate py-2.5 pr-3 font-mono text-muted">
                                                {d.target_url}
                                            </td>
                                            <td className="py-2.5 pr-3">
                                                <StatusChip status={d.status} />
                                            </td>
                                            <td className="py-2.5 pr-3 font-mono tabular-nums">
                                                {d.response_status ?? '—'}
                                            </td>
                                            <td className="py-2.5 pr-3 font-mono text-muted" title={d.created_at}>
                                                {formatRelativeTime(d.created_at)}
                                            </td>
                                            <td className="py-2.5 text-crimson">{d.error_message || '—'}</td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>

            <ConfirmDialog
                open={Boolean(deleteTarget)}
                tone="danger"
                title={deleteTarget ? `Remove plugin "${deleteTarget.name}"?` : 'Remove plugin?'}
                description="Removing this plugin deletes its stored configuration and secret. Rendering or automation jobs relying on it will no longer run until reinstalled."
                confirmLabel={isPending('delete-plugin') ? 'Removing…' : 'Remove plugin'}
                loading={isPending('delete-plugin')}
                onCancel={() => setDeleteTarget(null)}
                onConfirm={() => {
                    if (!deleteTarget) return;
                    const id = deleteTarget.id;
                    const name = deleteTarget.name;
                    router.delete(`/plugins/${id}`, {
                        preserveScroll: true,
                        ...track('delete-plugin', {
                            onFinish: () => setDeleteTarget(null),
                        }),
                        onSuccess: () => setLocalToast({ message: `Removed ${name}.` }),
                        onError: () => setLocalToast({ message: `Could not remove ${name}.`, isError: true }),
                    });
                }}
            />
        </StudioLayout>
    );
}
