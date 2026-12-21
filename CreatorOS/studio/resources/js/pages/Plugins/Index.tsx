import { Head, router, useForm, usePage } from '@inertiajs/react';
import { Activity, ExternalLink, Plus, Power, Puzzle, Star, Trash2, Zap } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import StudioLayout from '../../layouts/StudioLayout';
import { csrfHeaders } from '../../lib/csrf';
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

const CATEGORY_LABELS: Record<PluginCategory, string> = {
    video_renderer: 'Video Renderer',
    research_enrichment: 'Research Enrichment',
    asset_sourcing: 'Asset Sourcing',
    tts_voice: 'TTS / Voice',
    post_publish: 'Post-Publish',
};

export default function PluginsIndex({ plugins, catalog, executions, deliveries }: Props) {
    const user = usePage<SharedPageProps>().props.auth.user;
    const canEdit = user?.role === 'admin' || user?.role === 'editor';

    const [testingId, setTestingId] = useState<string | null>(null);
    const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
    const [localToast, setLocalToast] = useState<string | null>(null);
    const [telemetryTab, setTelemetryTab] = useState<'executions' | 'webhooks'>('executions');

    const form = useForm<{
        slug: string;
        name: string;
        category: PluginCategory;
        driver: PluginDriver;
        endpoint_url: string;
        secret: string;
        is_default: boolean;
    }>({
        slug: '',
        name: '',
        category: 'video_renderer',
        driver: 'http_webhook',
        endpoint_url: '',
        secret: '',
        is_default: false,
    });

    function handleCreate(e: FormEvent) {
        e.preventDefault();
        form.post('/plugins', {
            preserveScroll: true,
            onSuccess: () => form.reset(),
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
                setTestResults((prev) => ({
                    ...prev,
                    [p.id]: { ok: true, text: `Healthy (${body.latency_ms}ms)` },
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
            <Head title="Open-Source Plugins — CreatorOS" />

            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-[20px] font-bold tracking-tight">Open-Source Plugins &amp; Render Runners</h1>
                    <p className="text-[13px] text-muted">
                        Extend CreatorOS with HyperFrames / Brag rendering, yt-dlp research, FFmpeg packaging, open
                        asset search, or any custom HTTP plugin.
                    </p>
                </div>
            </div>

            {/* Built-in Open-Source Plugin Catalog */}
            <section className="mb-6">
                <h2 className="mb-2.5 text-[14px] font-bold text-ink">1-Click Open-Source Plugin Catalog</h2>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {catalog.map((tpl) => {
                        const isInstalled = installedSlugs.has(tpl.slug);
                        return (
                            <article
                                key={tpl.slug}
                                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-4"
                            >
                                <div>
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <span className="rounded bg-soft-forest px-2 py-0.5 text-[10px] font-semibold uppercase text-forest-dark">
                                                {CATEGORY_LABELS[tpl.category]}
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
                                                OSS <ExternalLink className="size-3" />
                                            </a>
                                        )}
                                    </div>
                                    <p className="mt-1.5 text-[12px] text-ink-secondary">{tpl.description}</p>
                                    <div className="mt-2.5 flex flex-wrap gap-1">
                                        {tpl.capabilities.map((cap) => (
                                            <span
                                                key={cap}
                                                className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-muted"
                                            >
                                                {cap}
                                            </span>
                                        ))}
                                    </div>
                                </div>

                                {canEdit && (
                                    <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
                                        <span className="truncate font-mono text-[11px] text-muted">
                                            {tpl.default_endpoint}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (tpl.driver === 'http_webhook') {
                                                    form.setData({
                                                        slug: 'my-custom-plugin',
                                                        name: 'Custom Open-Source Service',
                                                        category: tpl.category,
                                                        driver: 'http_webhook',
                                                        endpoint_url: tpl.default_endpoint,
                                                        secret: '',
                                                        is_default: false,
                                                    });
                                                    document.getElementById('pl-url')?.focus();
                                                    return;
                                                }
                                                router.post(
                                                    '/plugins/install-template',
                                                    { slug: tpl.slug },
                                                    { preserveScroll: true },
                                                );
                                            }}
                                            className={`shrink-0 rounded-lg px-3 py-1.5 text-[12px] font-semibold ${
                                                isInstalled
                                                    ? 'border border-forest/30 bg-soft-forest text-forest-dark hover:bg-forest hover:text-white'
                                                    : 'bg-forest text-white hover:bg-forest-dark'
                                            }`}
                                        >
                                            {tpl.driver === 'http_webhook'
                                                ? 'Configure →'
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
                            No plugins installed yet. Click <strong>Install</strong> on HyperFrames / Brag or yt-dlp
                            above, or register a custom HTTP plugin on the right.
                        </div>
                    ) : (
                        plugins.map((p) => {
                            const ping = testResults[p.id];
                            return (
                                <article key={p.id} className="rounded-2xl border border-line bg-surface p-4">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Puzzle className="size-4 text-forest" />
                                                <h3 className="text-[14px] font-bold text-ink">{p.name}</h3>
                                                <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-ink-secondary">
                                                    {p.driver}
                                                </span>
                                                {p.is_default && (
                                                    <span className="inline-flex items-center gap-1 rounded-full bg-soft-rose px-2 py-0.5 text-[11px] font-semibold text-rose">
                                                        <Star className="size-3" /> Default
                                                    </span>
                                                )}
                                                <span
                                                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                                        !p.is_enabled
                                                            ? 'bg-surface-muted text-muted'
                                                            : p.last_health_status === 'ok'
                                                              ? 'bg-soft-forest text-forest-dark'
                                                              : p.last_health_status === 'error'
                                                                ? 'bg-soft-crimson text-crimson'
                                                                : 'bg-soft-amber text-amber'
                                                    }`}
                                                >
                                                    {!p.is_enabled
                                                        ? 'Disabled'
                                                        : p.last_health_status === 'ok'
                                                          ? 'Healthy'
                                                          : p.last_health_status === 'error'
                                                            ? 'Error'
                                                            : 'Untested'}
                                                </span>
                                            </div>
                                            <p className="mt-1 truncate font-mono text-[12px] text-muted">
                                                {p.endpoint_url}
                                            </p>
                                            {ping && (
                                                <p
                                                    className={`mt-1 text-[12px] font-medium ${
                                                        ping.ok ? 'text-forest-dark' : 'text-crimson'
                                                    }`}
                                                >
                                                    {ping.text}
                                                </p>
                                            )}
                                            {!ping && p.last_health_error && (
                                                <p className="mt-1 text-[12px] text-crimson">{p.last_health_error}</p>
                                            )}
                                        </div>

                                        {canEdit && (
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    disabled={testingId === p.id}
                                                    onClick={() => void runHealthTest(p)}
                                                    className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-semibold text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
                                                >
                                                    <Zap className="size-3.5" />
                                                    {testingId === p.id ? 'Testing…' : 'Test'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        router.patch(
                                                            `/plugins/${p.id}`,
                                                            { is_enabled: !p.is_enabled },
                                                            { preserveScroll: true },
                                                        )
                                                    }
                                                    className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle"
                                                >
                                                    <Power className="size-3.5" />
                                                    {p.is_enabled ? 'Disable' : 'Enable'}
                                                </button>
                                                {!p.is_default && p.is_enabled && (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            router.patch(
                                                                `/plugins/${p.id}`,
                                                                { is_default: true },
                                                                { preserveScroll: true },
                                                            )
                                                        }
                                                        className="rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle"
                                                    >
                                                        Make default
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    aria-label={`Delete ${p.name}`}
                                                    onClick={() => {
                                                        if (confirm(`Remove plugin "${p.name}"?`)) {
                                                            router.delete(`/plugins/${p.id}`, { preserveScroll: true });
                                                        }
                                                    }}
                                                    className="rounded-lg border border-crimson/25 p-1.5 text-crimson hover:bg-soft-crimson"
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

                {/* Custom HTTP Plugin Form */}
                {canEdit && (
                    <section className="h-fit rounded-2xl border border-line bg-surface p-5">
                        <h2 className="mb-3 text-[15px] font-bold">Register Custom Open-Source Plugin</h2>
                        <p className="mb-3 text-[12px] text-muted">
                            Any HTTP service implementing <code className="font-mono">GET /health</code> &amp;{' '}
                            <code className="font-mono">POST /execute</code> (Kokoro TTS, WhisperX, Remotion, or n8n
                            sub-workflows).
                        </p>
                        <form onSubmit={handleCreate} className="space-y-3">
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div>
                                    <label
                                        htmlFor="pl-slug"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Slug
                                    </label>
                                    <input
                                        id="pl-slug"
                                        required
                                        value={form.data.slug}
                                        onChange={(e) => form.setData('slug', e.target.value)}
                                        placeholder="kokoro-tts"
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[12px]"
                                    />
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
                                        placeholder="Kokoro Local TTS"
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                                    />
                                </div>
                            </div>

                            <div className="grid gap-3 sm:grid-cols-2">
                                <div>
                                    <label
                                        htmlFor="pl-cat"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Hook category
                                    </label>
                                    <select
                                        id="pl-cat"
                                        value={form.data.category}
                                        onChange={(e) => form.setData('category', e.target.value as PluginCategory)}
                                        className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[12px]"
                                    >
                                        {(Object.keys(CATEGORY_LABELS) as PluginCategory[]).map((cat) => (
                                            <option key={cat} value={cat}>
                                                {CATEGORY_LABELS[cat]}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label
                                        htmlFor="pl-drv"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Driver
                                    </label>
                                    <select
                                        id="pl-drv"
                                        value={form.data.driver}
                                        onChange={(e) => form.setData('driver', e.target.value as PluginDriver)}
                                        className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[12px]"
                                    >
                                        <option value="http_webhook">Custom HTTP Webhook</option>
                                        <option value="hyperframes_brag">HyperFrames / Brag</option>
                                        <option value="yt_dlp">yt-dlp Research</option>
                                        <option value="ffmpeg">FFmpeg Packager</option>
                                        <option value="open_assets">Open Assets Finder</option>
                                    </select>
                                </div>
                            </div>

                            <div>
                                <label
                                    htmlFor="pl-url"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Endpoint URL
                                </label>
                                <input
                                    id="pl-url"
                                    required
                                    value={form.data.endpoint_url}
                                    onChange={(e) => form.setData('endpoint_url', e.target.value)}
                                    placeholder="http://host.docker.internal:9200"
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
                                    Bearer / HMAC Secret or API Key (optional)
                                </label>
                                <input
                                    id="pl-secret"
                                    type="password"
                                    value={form.data.secret}
                                    onChange={(e) => form.setData('secret', e.target.value)}
                                    placeholder="Encrypted via APP_KEY"
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[12px]"
                                />
                            </div>

                            <label className="flex items-center gap-2 text-[13px] text-ink-secondary">
                                <input
                                    type="checkbox"
                                    checked={form.data.is_default}
                                    onChange={(e) => form.setData('is_default', e.target.checked)}
                                    className="size-4 rounded accent-forest"
                                />
                                <span>Set as default for this hook category</span>
                            </label>

                            <button
                                type="submit"
                                disabled={form.processing}
                                className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                            >
                                <Plus className="size-4" />
                                <span>{form.processing ? 'Saving…' : 'Register Plugin'}</span>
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
                        <h2 className="text-[14px] font-bold">Plugin &amp; n8n Webhook Logs</h2>
                    </div>
                    <div className="flex gap-1 rounded-lg bg-surface-muted p-1 text-[12px] font-semibold">
                        <button
                            type="button"
                            onClick={() => setTelemetryTab('executions')}
                            className={`rounded-md px-2.5 py-1 ${
                                telemetryTab === 'executions' ? 'bg-surface text-ink shadow-2xs' : 'text-muted'
                            }`}
                        >
                            Plugin Runs ({executions.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setTelemetryTab('webhooks')}
                            className={`rounded-md px-2.5 py-1 ${
                                telemetryTab === 'webhooks' ? 'bg-surface text-ink shadow-2xs' : 'text-muted'
                            }`}
                        >
                            n8n Webhooks ({deliveries.length})
                        </button>
                    </div>
                </div>

                {telemetryTab === 'executions' ? (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-[12px]">
                            <thead className="border-b border-line text-[11px] uppercase text-muted">
                                <tr>
                                    <th className="py-2 pr-3">Plugin</th>
                                    <th className="py-2 pr-3">Hook</th>
                                    <th className="py-2 pr-3">Status</th>
                                    <th className="py-2 pr-3">Duration</th>
                                    <th className="py-2">Summary / Error</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {executions.length === 0 ? (
                                    <tr>
                                        <td colSpan={5} className="py-4 text-center text-muted">
                                            No plugin executions recorded yet.
                                        </td>
                                    </tr>
                                ) : (
                                    executions.map((ex) => (
                                        <tr key={ex.id}>
                                            <td className="py-2 pr-3 font-medium text-ink">{ex.plugin_name}</td>
                                            <td className="py-2 pr-3 font-mono text-muted">{ex.hook}</td>
                                            <td className="py-2 pr-3 font-mono">{ex.status}</td>
                                            <td className="py-2 pr-3 font-mono tabular-nums">
                                                {ex.duration_ms != null ? `${ex.duration_ms}ms` : '—'}
                                            </td>
                                            <td className="py-2 text-ink-secondary">
                                                {ex.error_message || ex.input_summary || '—'}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-[12px]">
                            <thead className="border-b border-line text-[11px] uppercase text-muted">
                                <tr>
                                    <th className="py-2 pr-3">Event</th>
                                    <th className="py-2 pr-3">Target</th>
                                    <th className="py-2 pr-3">Status</th>
                                    <th className="py-2 pr-3">HTTP</th>
                                    <th className="py-2">Error</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {deliveries.length === 0 ? (
                                    <tr>
                                        <td colSpan={5} className="py-4 text-center text-muted">
                                            No n8n webhook deliveries recorded yet.
                                        </td>
                                    </tr>
                                ) : (
                                    deliveries.map((d) => (
                                        <tr key={d.id}>
                                            <td className="py-2 pr-3 font-mono font-medium text-ink">{d.event_name}</td>
                                            <td className="max-w-[260px] truncate py-2 pr-3 font-mono text-muted">
                                                {d.target_url}
                                            </td>
                                            <td className="py-2 pr-3 font-mono">{d.status}</td>
                                            <td className="py-2 pr-3 font-mono">{d.response_status ?? '—'}</td>
                                            <td className="py-2 text-crimson">{d.error_message || '—'}</td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>
        </StudioLayout>
    );
}
