import { Head, router, useForm, usePage } from '@inertiajs/react';
import { Layers, Pencil, Plus, RefreshCw, Video } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import StudioLayout from '../../layouts/StudioLayout';
import type {
    Channel,
    PublicYouTubeBinding,
    SharedPageProps,
    YouTubePrivacy,
    YouTubeVideo,
} from '../../types/creatoros';

interface Props {
    channels?: Channel[] | null;
    youtube_bindings?: PublicYouTubeBinding[] | null;
    youtube_videos?: YouTubeVideo[] | null;
}

export default function ChannelsIndex(props: Props) {
    const channels = props.channels ?? [];
    const youtube_bindings = props.youtube_bindings ?? [];
    const youtube_videos = props.youtube_videos ?? [];
    const user = usePage<SharedPageProps>().props.auth.user;
    const canEdit = user?.role === 'admin' || user?.role === 'editor';
    const [editingId, setEditingId] = useState<string | null>(null);
    const [ytChannelId, setYtChannelId] = useState<string | null>(null);

    const ytForm = useForm<{
        youtube_channel_id: string;
        youtube_handle: string;
        default_privacy: YouTubePrivacy;
        n8n_publish_webhook_url: string;
        n8n_sync_webhook_url: string;
        n8n_event_webhook_url: string;
        webhook_secret: string;
        sync_enabled: boolean;
        auto_publish_on_qc: boolean;
    }>({
        youtube_channel_id: '',
        youtube_handle: '',
        default_privacy: 'private',
        n8n_publish_webhook_url: 'http://n8n:5678/webhook/creatoros-youtube-publish',
        n8n_sync_webhook_url: 'http://n8n:5678/webhook/creatoros-youtube-sync',
        n8n_event_webhook_url: '',
        webhook_secret: '',
        sync_enabled: false,
        auto_publish_on_qc: false,
    });

    function openYouTubeConfig(ch: Channel) {
        const existing = youtube_bindings.find((b) => b.channel_id === ch.id);
        setYtChannelId(ch.id);
        ytForm.setData({
            youtube_channel_id: existing?.youtube_channel_id ?? '',
            youtube_handle: existing?.youtube_handle ?? '',
            default_privacy: existing?.default_privacy ?? 'private',
            n8n_publish_webhook_url:
                existing?.n8n_publish_webhook_url || 'http://n8n:5678/webhook/creatoros-youtube-publish',
            n8n_sync_webhook_url: existing?.n8n_sync_webhook_url || 'http://n8n:5678/webhook/creatoros-youtube-sync',
            n8n_event_webhook_url: existing?.n8n_event_webhook_url ?? '',
            webhook_secret: '',
            sync_enabled: existing?.sync_enabled ?? false,
            auto_publish_on_qc: existing?.auto_publish_on_qc ?? false,
        });
    }

    function saveYouTubeConfig(e: FormEvent) {
        e.preventDefault();
        if (!ytChannelId) return;
        ytForm.patch(`/channels/${ytChannelId}/youtube`, {
            preserveScroll: true,
            onSuccess: () => setYtChannelId(null),
        });
    }

    const form = useForm({
        name: '',
        language: 'en',
        niche: '',
        audience: '',
        style_guide: '',
    });

    function startEdit(ch: Channel) {
        setEditingId(ch.id);
        form.setData({
            name: ch.name,
            language: ch.language,
            niche: ch.niche,
            audience: ch.audience || '',
            style_guide: ch.style_guide || '',
        });
    }

    function resetForm() {
        setEditingId(null);
        form.reset();
        form.setData('language', 'en');
    }

    function handleSubmit(e: FormEvent) {
        e.preventDefault();
        if (editingId) {
            form.patch(`/channels/${editingId}`, {
                onSuccess: () => resetForm(),
            });
        } else {
            form.post('/channels', {
                onSuccess: () => resetForm(),
            });
        }
    }

    return (
        <StudioLayout activeNav="channels">
            <Head title="Channels — CreatorOS" />

            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-[20px] font-bold tracking-tight">YouTube Channels</h1>
                    <p className="text-[13px] text-muted">
                        Configure target niche, audience, and editorial style guides used by AI agents.
                    </p>
                </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
                <section className="space-y-3">
                    {channels.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-8 text-center text-muted">
                            No channels configured yet.
                        </div>
                    ) : (
                        channels.map((ch) => (
                            <article
                                key={ch.id}
                                className="rounded-2xl border border-line bg-surface p-5 transition hover:border-line-strong"
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <Layers className="size-4 text-forest" />
                                            <h2 className="text-[15px] font-bold text-ink">{ch.name}</h2>
                                            <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-[11px] uppercase text-ink-secondary">
                                                {ch.language}
                                            </span>
                                        </div>
                                        <p className="mt-1.5 text-[13px] font-medium text-ink-secondary">{ch.niche}</p>
                                        {ch.audience && (
                                            <p className="mt-1 text-[12px] text-muted">Audience: {ch.audience}</p>
                                        )}
                                        {ch.style_guide && (
                                            <p className="mt-2 rounded-lg bg-surface-subtle p-2.5 text-[12px] text-ink-secondary">
                                                {ch.style_guide}
                                            </p>
                                        )}
                                    </div>
                                    {canEdit && (
                                        <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
                                            <button
                                                type="button"
                                                onClick={() => openYouTubeConfig(ch)}
                                                className="inline-flex items-center gap-1 rounded-lg border border-forest/30 bg-soft-forest px-2.5 py-1.5 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white"
                                            >
                                                <Video className="size-3.5" />
                                                YouTube / n8n
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => startEdit(ch)}
                                                className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                                            >
                                                <Pencil className="size-3.5" />
                                                Edit
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {(() => {
                                    const binding = youtube_bindings.find((b) => b.channel_id === ch.id);
                                    if (!binding) return null;
                                    const stats = binding.stats_snapshot || {};
                                    return (
                                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[12px]">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Video className="size-3.5 text-rose" />
                                                <span className="font-semibold text-ink">
                                                    {binding.youtube_handle ||
                                                        binding.youtube_channel_id ||
                                                        'YouTube Linked'}
                                                </span>
                                                <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-secondary">
                                                    {binding.default_privacy}
                                                </span>
                                                {typeof stats.subscriber_count === 'number' && (
                                                    <span className="font-mono text-[11px] text-muted">
                                                        {Number(stats.subscriber_count).toLocaleString()} subs ·{' '}
                                                        {Number(stats.view_count || 0).toLocaleString()} views
                                                    </span>
                                                )}
                                            </div>
                                            {canEdit && binding.n8n_sync_webhook_url && (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        router.post(
                                                            `/channels/${ch.id}/youtube/sync`,
                                                            {},
                                                            { preserveScroll: true },
                                                        )
                                                    }
                                                    className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink-secondary hover:text-forest"
                                                >
                                                    <RefreshCw className="size-3" />
                                                    Sync stats
                                                </button>
                                            )}
                                        </div>
                                    );
                                })()}

                                {ytChannelId === ch.id && (
                                    <form
                                        onSubmit={saveYouTubeConfig}
                                        className="mt-3 space-y-2.5 rounded-xl border border-forest/30 bg-surface-subtle p-3.5 text-[12px]"
                                    >
                                        <div className="flex items-center justify-between">
                                            <span className="font-bold text-ink">YouTube &amp; n8n Integration</span>
                                            <button
                                                type="button"
                                                onClick={() => setYtChannelId(null)}
                                                className="text-muted hover:text-ink"
                                            >
                                                Close
                                            </button>
                                        </div>
                                        <div className="grid gap-2.5 sm:grid-cols-3">
                                            <input
                                                placeholder="YouTube Channel ID (UC...)"
                                                value={ytForm.data.youtube_channel_id}
                                                onChange={(e) => ytForm.setData('youtube_channel_id', e.target.value)}
                                                className="rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-[12px]"
                                            />
                                            <input
                                                placeholder="@handle"
                                                value={ytForm.data.youtube_handle}
                                                onChange={(e) => ytForm.setData('youtube_handle', e.target.value)}
                                                className="rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px]"
                                            />
                                            <select
                                                value={ytForm.data.default_privacy}
                                                onChange={(e) =>
                                                    ytForm.setData('default_privacy', e.target.value as YouTubePrivacy)
                                                }
                                                className="rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px]"
                                            >
                                                <option value="private">Default: Private (Recommended)</option>
                                                <option value="unlisted">Default: Unlisted</option>
                                                <option value="public">Default: Public</option>
                                            </select>
                                        </div>
                                        <div className="grid gap-2 sm:grid-cols-2">
                                            <input
                                                placeholder="n8n Publish Webhook (http://n8n:5678/webhook/...)"
                                                value={ytForm.data.n8n_publish_webhook_url}
                                                onChange={(e) =>
                                                    ytForm.setData('n8n_publish_webhook_url', e.target.value)
                                                }
                                                className="rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-[11px]"
                                            />
                                            <input
                                                placeholder="n8n Sync Webhook (http://n8n:5678/webhook/...)"
                                                value={ytForm.data.n8n_sync_webhook_url}
                                                onChange={(e) => ytForm.setData('n8n_sync_webhook_url', e.target.value)}
                                                className="rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-[11px]"
                                            />
                                        </div>
                                        <div className="grid gap-2 sm:grid-cols-2">
                                            <input
                                                placeholder="n8n Lifecycle Events Webhook (optional)"
                                                value={ytForm.data.n8n_event_webhook_url}
                                                onChange={(e) =>
                                                    ytForm.setData('n8n_event_webhook_url', e.target.value)
                                                }
                                                className="rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-[11px]"
                                            />
                                            <input
                                                type="password"
                                                placeholder="Webhook HMAC Secret (blank keeps current)"
                                                value={ytForm.data.webhook_secret}
                                                onChange={(e) => ytForm.setData('webhook_secret', e.target.value)}
                                                className="rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-[11px]"
                                            />
                                        </div>
                                        <button
                                            type="submit"
                                            disabled={ytForm.processing}
                                            className="rounded-lg bg-forest px-3 py-1.5 font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                                        >
                                            {ytForm.processing ? 'Saving…' : 'Save YouTube & n8n Settings'}
                                        </button>
                                    </form>
                                )}
                            </article>
                        ))
                    )}

                    {youtube_videos.length > 0 && (
                        <section className="rounded-2xl border border-line bg-surface p-5">
                            <h2 className="mb-3 text-[14px] font-bold">Recent YouTube Syncs &amp; Draft Uploads</h2>
                            <div className="space-y-2 text-[12px]">
                                {youtube_videos.map((v) => (
                                    <div
                                        key={v.id}
                                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-subtle px-3 py-2"
                                    >
                                        <div>
                                            <span className="mr-2 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] uppercase text-ink-secondary">
                                                {v.source_kind} · {v.publish_status}
                                            </span>
                                            <span className="font-semibold text-ink">{v.title}</span>
                                        </div>
                                        {v.url && (
                                            <a
                                                href={v.url}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="font-mono text-[11px] font-semibold text-forest hover:underline"
                                            >
                                                Open video ↗
                                            </a>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </section>
                    )}
                </section>

                {canEdit && (
                    <section className="h-fit rounded-2xl border border-line bg-surface p-5">
                        <div className="mb-4 flex items-center justify-between">
                            <h2 className="text-[15px] font-bold">{editingId ? 'Edit channel' : 'New channel'}</h2>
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
                                <label
                                    htmlFor="ch-name"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Channel name
                                </label>
                                <input
                                    id="ch-name"
                                    required
                                    value={form.data.name}
                                    onChange={(e) => form.setData('name', e.target.value)}
                                    placeholder="Future Explained"
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px] focus:border-forest focus:outline-none"
                                />
                                {form.errors.name && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {form.errors.name}
                                    </p>
                                )}
                            </div>

                            <div className="grid grid-cols-[100px_1fr] gap-3">
                                <div>
                                    <label
                                        htmlFor="ch-lang"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Language
                                    </label>
                                    <input
                                        id="ch-lang"
                                        value={form.data.language}
                                        onChange={(e) => form.setData('language', e.target.value)}
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[13px] focus:border-forest focus:outline-none"
                                    />
                                </div>
                                <div>
                                    <label
                                        htmlFor="ch-niche"
                                        className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                    >
                                        Niche
                                    </label>
                                    <input
                                        id="ch-niche"
                                        required
                                        value={form.data.niche}
                                        onChange={(e) => form.setData('niche', e.target.value)}
                                        placeholder="Technology, science and economics"
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px] focus:border-forest focus:outline-none"
                                    />
                                    {form.errors.niche && (
                                        <p role="alert" className="mt-1 text-[12px] text-crimson">
                                            {form.errors.niche}
                                        </p>
                                    )}
                                </div>
                            </div>

                            <div>
                                <label
                                    htmlFor="ch-audience"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Target audience
                                </label>
                                <input
                                    id="ch-audience"
                                    value={form.data.audience}
                                    onChange={(e) => form.setData('audience', e.target.value)}
                                    placeholder="Curious English-speaking adults"
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px] focus:border-forest focus:outline-none"
                                />
                            </div>

                            <div>
                                <label
                                    htmlFor="ch-style"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Editorial style guide
                                </label>
                                <textarea
                                    id="ch-style"
                                    rows={4}
                                    value={form.data.style_guide}
                                    onChange={(e) => form.setData('style_guide', e.target.value)}
                                    placeholder="Clear visual metaphors, primary sources first, zero hype…"
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px] focus:border-forest focus:outline-none"
                                />
                            </div>

                            <button
                                type="submit"
                                disabled={form.processing}
                                className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                            >
                                <Plus className="size-4" />
                                <span>
                                    {form.processing ? 'Saving…' : editingId ? 'Save changes' : 'Create channel'}
                                </span>
                            </button>
                        </form>
                    </section>
                )}
            </div>
        </StudioLayout>
    );
}
