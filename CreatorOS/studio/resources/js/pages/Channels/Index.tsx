import { Head, router, useForm, usePage } from '@inertiajs/react';
import { Check, ExternalLink, Layers, Loader2, Pencil, Plus, RefreshCw, TrendingUp, Video } from 'lucide-react';
import { type FormEvent, useCallback, useRef, useState } from 'react';
import { HelpTip } from '../../components/HelpTip';
import { StatusChip } from '../../components/StatusChip';
import StudioLayout from '../../layouts/StudioLayout';
import { FALLBACK_TRENDING_CATEGORIES } from '../../lib/trendingCategories';
import { useActionPending } from '../../lib/useActionPending';
import type {
    Channel,
    PublicYouTubeBinding,
    SharedPageProps,
    TrendingCategory,
    TrendingFeed,
    TrendingSuggestion,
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
    const { isPending, track } = useActionPending();

    const [editingId, setEditingId] = useState<string | null>(null);
    const [ytChannelId, setYtChannelId] = useState<string | null>(null);
    const [categories, setCategories] = useState<TrendingCategory[]>(
        FALLBACK_TRENDING_CATEGORIES.filter((c) => c.slug !== 'all'),
    );
    const [selectedPreset, setSelectedPreset] = useState<string>('');
    const [autoFilledName, setAutoFilledName] = useState<string>('');
    const [trendingPreview, setTrendingPreview] = useState<TrendingSuggestion[]>([]);
    const [loadingTrends, setLoadingTrends] = useState<boolean>(false);
    const [trendsError, setTrendsError] = useState<string | null>(null);

    const channelFormRef = useRef<HTMLElement | null>(null);
    const channelNameInputRef = useRef<HTMLInputElement | null>(null);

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
        n8n_publish_webhook_url: '',
        n8n_sync_webhook_url: '',
        n8n_event_webhook_url: '',
        webhook_secret: '',
        sync_enabled: false,
        auto_publish_on_qc: false,
    });

    function openYouTubeConfig(ch: Channel) {
        const existing = youtube_bindings.find((b) => b.channel_id === ch.id);
        setYtChannelId(ch.id);
        ytForm.clearErrors();
        ytForm.setData({
            youtube_channel_id: existing?.youtube_channel_id ?? '',
            youtube_handle: existing?.youtube_handle ?? '',
            default_privacy: existing?.default_privacy ?? 'private',
            n8n_publish_webhook_url: existing?.n8n_publish_webhook_url ?? '',
            n8n_sync_webhook_url: existing?.n8n_sync_webhook_url ?? '',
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

    const loadCategoryTrends = useCallback(async (slug: string, forceRefresh = false) => {
        if (!slug) {
            setTrendingPreview([]);
            return;
        }
        setLoadingTrends(true);
        setTrendsError(null);
        try {
            const params = new URLSearchParams({ category: slug, limit: '3' });
            if (forceRefresh) {
                params.set('refresh', '1');
            }
            const res = await fetch(`/topics/trending?${params.toString()}`, {
                headers: { Accept: 'application/json' },
            });
            if (!res.ok) {
                throw new Error('Could not load trending angles');
            }
            const data: TrendingFeed = await res.json();
            if (Array.isArray(data.categories) && data.categories.length > 0) {
                setCategories(data.categories.filter((c) => c.slug !== 'all'));
            }
            setTrendingPreview(Array.isArray(data.suggestions) ? data.suggestions : []);
        } catch {
            setTrendsError('Unable to load live trends.');
        } finally {
            setLoadingTrends(false);
        }
    }, []);

    // Filter-only when selecting a category; user clicks "Apply preset" to fill fields.
    function handleSelectCategory(slug: string) {
        setSelectedPreset(slug);
        void loadCategoryTrends(slug, false);
    }

    function applySelectedPreset() {
        const preset = categories.find((c) => c.slug === selectedPreset);
        if (!preset) return;
        const canAutofillName =
            !editingId &&
            Boolean(preset.suggested_name) &&
            (form.data.name.trim() === '' || form.data.name === autoFilledName);
        const nextName = canAutofillName ? (preset.suggested_name ?? form.data.name) : form.data.name;
        if (canAutofillName) {
            setAutoFilledName(nextName);
        }
        form.setData((prev) => ({
            ...prev,
            name: nextName,
            niche: preset.niche,
            audience: preset.audience,
            style_guide: preset.style_guide ?? prev.style_guide,
        }));
    }

    function applyTrendingSuggestion(item: TrendingSuggestion) {
        form.setData((prev) => ({
            ...prev,
            niche: item.niche,
            audience: item.audience || prev.audience,
        }));
    }

    function startEdit(ch: Channel) {
        setEditingId(ch.id);
        setSelectedPreset('');
        setAutoFilledName('');
        setTrendingPreview([]);
        setTrendsError(null);
        form.clearErrors();
        form.setData({
            name: ch.name,
            language: ch.language,
            niche: ch.niche,
            audience: ch.audience || '',
            style_guide: ch.style_guide || '',
        });
        window.requestAnimationFrame(() => {
            channelFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            channelNameInputRef.current?.focus();
        });
    }

    function resetForm() {
        setEditingId(null);
        setSelectedPreset('');
        setAutoFilledName('');
        setTrendingPreview([]);
        setTrendsError(null);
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

    const ytErrors = Object.values(ytForm.errors).filter(Boolean);

    return (
        <StudioLayout activeNav="channels">
            <Head title="Channels — CreatorOS" />

            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-[20px] font-bold tracking-tight text-ink">YouTube Channels</h1>
                    <p className="text-[13px] text-muted">
                        Configure target niche, audience, editorial style guides, and YouTube publishing integrations.
                    </p>
                </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
                <section className="space-y-3">
                    {channels.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-8 text-center text-[13px] text-muted">
                            No channels configured yet. Create your first channel profile on the right.
                        </div>
                    ) : (
                        channels.map((ch) => (
                            <article
                                key={ch.id}
                                className="rounded-2xl border border-line bg-surface p-5 transition hover:border-line-strong"
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-2">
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
                                                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-forest/30 bg-soft-forest px-2.5 py-1.5 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white max-sm:min-h-11"
                                            >
                                                <Video className="size-3.5" />
                                                YouTube / n8n
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => startEdit(ch)}
                                                className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink max-sm:min-h-11"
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
                                    const syncKey = `sync-${ch.id}`;
                                    return (
                                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[12px]">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Video className="size-3.5 text-forest" />
                                                <span className="font-semibold text-ink">
                                                    {binding.youtube_handle ||
                                                        binding.youtube_channel_id ||
                                                        'YouTube Linked'}
                                                </span>
                                                <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] uppercase text-ink-secondary">
                                                    {binding.default_privacy}
                                                </span>
                                                {binding.sync_enabled && (
                                                    <span className="rounded bg-soft-forest px-1.5 py-0.5 text-[11px] font-semibold text-forest-dark">
                                                        Auto-sync
                                                    </span>
                                                )}
                                                {binding.auto_publish_on_qc && (
                                                    <span className="rounded bg-soft-amber px-1.5 py-0.5 text-[11px] font-semibold text-amber">
                                                        Auto-publish on QC
                                                    </span>
                                                )}
                                                {typeof stats.subscriber_count === 'number' && (
                                                    <span className="font-mono text-[11px] tabular-nums text-muted">
                                                        {Number(stats.subscriber_count).toLocaleString()} subs ·{' '}
                                                        {Number(stats.view_count || 0).toLocaleString()} views
                                                    </span>
                                                )}
                                            </div>
                                            {canEdit && binding.n8n_sync_webhook_url && (
                                                <button
                                                    type="button"
                                                    disabled={isPending(syncKey)}
                                                    onClick={() =>
                                                        router.post(
                                                            `/channels/${ch.id}/youtube/sync`,
                                                            {},
                                                            {
                                                                preserveScroll: true,
                                                                ...track(syncKey),
                                                            },
                                                        )
                                                    }
                                                    className="inline-flex min-h-8 items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink-secondary hover:text-forest disabled:opacity-50"
                                                >
                                                    {isPending(syncKey) ? (
                                                        <Loader2 className="size-3 animate-spin" />
                                                    ) : (
                                                        <RefreshCw className="size-3" />
                                                    )}
                                                    {isPending(syncKey) ? 'Syncing…' : 'Sync stats'}
                                                </button>
                                            )}
                                        </div>
                                    );
                                })()}

                                {ytChannelId === ch.id && (
                                    <form
                                        onSubmit={saveYouTubeConfig}
                                        className="mt-3 space-y-3 rounded-xl border border-forest/30 bg-surface-subtle p-4 text-[12px]"
                                    >
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-1.5">
                                                <span className="font-bold text-ink">
                                                    YouTube &amp; n8n Integration
                                                </span>
                                                <HelpTip
                                                    label="About YouTube webhooks"
                                                    title="n8n YouTube Automation"
                                                    body="Connect n8n webhook URLs to upload rendered drafts and sync YouTube channel stats. Leave optional URLs blank if you only publish manually."
                                                />
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => setYtChannelId(null)}
                                                className="font-medium text-muted hover:text-ink"
                                            >
                                                Close
                                            </button>
                                        </div>

                                        {ytErrors.length > 0 && (
                                            <div
                                                role="alert"
                                                className="rounded-lg border border-crimson/30 bg-soft-crimson px-3 py-2 text-[12px] text-crimson"
                                            >
                                                {ytErrors.join(' ')}
                                            </div>
                                        )}

                                        <div className="grid gap-3 sm:grid-cols-3">
                                            <div>
                                                <label
                                                    htmlFor={`yt-id-${ch.id}`}
                                                    className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                >
                                                    YouTube Channel ID
                                                </label>
                                                <input
                                                    id={`yt-id-${ch.id}`}
                                                    placeholder="UC..."
                                                    value={ytForm.data.youtube_channel_id}
                                                    onChange={(e) =>
                                                        ytForm.setData('youtube_channel_id', e.target.value)
                                                    }
                                                    className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-[12px]"
                                                />
                                                {ytForm.errors.youtube_channel_id && (
                                                    <p role="alert" className="mt-1 text-[11px] text-crimson">
                                                        {ytForm.errors.youtube_channel_id}
                                                    </p>
                                                )}
                                            </div>
                                            <div>
                                                <label
                                                    htmlFor={`yt-handle-${ch.id}`}
                                                    className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                >
                                                    Channel handle
                                                </label>
                                                <input
                                                    id={`yt-handle-${ch.id}`}
                                                    placeholder="@yourchannel"
                                                    value={ytForm.data.youtube_handle}
                                                    onChange={(e) => ytForm.setData('youtube_handle', e.target.value)}
                                                    className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px]"
                                                />
                                                {ytForm.errors.youtube_handle && (
                                                    <p role="alert" className="mt-1 text-[11px] text-crimson">
                                                        {ytForm.errors.youtube_handle}
                                                    </p>
                                                )}
                                            </div>
                                            <div>
                                                <label
                                                    htmlFor={`yt-privacy-${ch.id}`}
                                                    className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                >
                                                    Default upload privacy
                                                </label>
                                                <select
                                                    id={`yt-privacy-${ch.id}`}
                                                    value={ytForm.data.default_privacy}
                                                    onChange={(e) =>
                                                        ytForm.setData(
                                                            'default_privacy',
                                                            e.target.value as YouTubePrivacy,
                                                        )
                                                    }
                                                    className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px]"
                                                >
                                                    <option value="private">Private (Recommended)</option>
                                                    <option value="unlisted">Unlisted</option>
                                                    <option value="public">Public</option>
                                                </select>
                                            </div>
                                        </div>

                                        <div className="grid gap-3 sm:grid-cols-2">
                                            <div>
                                                <label
                                                    htmlFor={`yt-pub-hook-${ch.id}`}
                                                    className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                >
                                                    Publish webhook URL
                                                </label>
                                                <input
                                                    id={`yt-pub-hook-${ch.id}`}
                                                    type="url"
                                                    placeholder="http://n8n:5678/webhook/creatoros-youtube-publish"
                                                    value={ytForm.data.n8n_publish_webhook_url}
                                                    onChange={(e) =>
                                                        ytForm.setData('n8n_publish_webhook_url', e.target.value)
                                                    }
                                                    className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-[11px]"
                                                />
                                                {ytForm.errors.n8n_publish_webhook_url && (
                                                    <p role="alert" className="mt-1 text-[11px] text-crimson">
                                                        {ytForm.errors.n8n_publish_webhook_url}
                                                    </p>
                                                )}
                                            </div>
                                            <div>
                                                <label
                                                    htmlFor={`yt-sync-hook-${ch.id}`}
                                                    className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                >
                                                    Analytics sync webhook URL
                                                </label>
                                                <input
                                                    id={`yt-sync-hook-${ch.id}`}
                                                    type="url"
                                                    placeholder="http://n8n:5678/webhook/creatoros-youtube-sync"
                                                    value={ytForm.data.n8n_sync_webhook_url}
                                                    onChange={(e) =>
                                                        ytForm.setData('n8n_sync_webhook_url', e.target.value)
                                                    }
                                                    className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-[11px]"
                                                />
                                                {ytForm.errors.n8n_sync_webhook_url && (
                                                    <p role="alert" className="mt-1 text-[11px] text-crimson">
                                                        {ytForm.errors.n8n_sync_webhook_url}
                                                    </p>
                                                )}
                                            </div>
                                        </div>

                                        <div className="grid gap-3 sm:grid-cols-2">
                                            <div>
                                                <label
                                                    htmlFor={`yt-event-hook-${ch.id}`}
                                                    className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                >
                                                    Lifecycle events webhook (optional)
                                                </label>
                                                <input
                                                    id={`yt-event-hook-${ch.id}`}
                                                    type="url"
                                                    placeholder="https://n8n.example.com/webhook/events"
                                                    value={ytForm.data.n8n_event_webhook_url}
                                                    onChange={(e) =>
                                                        ytForm.setData('n8n_event_webhook_url', e.target.value)
                                                    }
                                                    className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-[11px]"
                                                />
                                                {ytForm.errors.n8n_event_webhook_url && (
                                                    <p role="alert" className="mt-1 text-[11px] text-crimson">
                                                        {ytForm.errors.n8n_event_webhook_url}
                                                    </p>
                                                )}
                                            </div>
                                            <div>
                                                <label
                                                    htmlFor={`yt-secret-${ch.id}`}
                                                    className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                >
                                                    Webhook signing secret (optional)
                                                </label>
                                                <input
                                                    id={`yt-secret-${ch.id}`}
                                                    type="password"
                                                    placeholder="Leave blank to keep existing"
                                                    value={ytForm.data.webhook_secret}
                                                    onChange={(e) => ytForm.setData('webhook_secret', e.target.value)}
                                                    className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-[11px]"
                                                />
                                                {ytForm.errors.webhook_secret && (
                                                    <p role="alert" className="mt-1 text-[11px] text-crimson">
                                                        {ytForm.errors.webhook_secret}
                                                    </p>
                                                )}
                                            </div>
                                        </div>

                                        <div className="space-y-2 rounded-lg border border-line bg-surface p-3">
                                            <label className="flex items-start gap-2 text-[12px] text-ink-secondary">
                                                <input
                                                    type="checkbox"
                                                    checked={ytForm.data.sync_enabled}
                                                    onChange={(e) => ytForm.setData('sync_enabled', e.target.checked)}
                                                    className="mt-0.5 size-4 rounded accent-forest"
                                                />
                                                <span>
                                                    <strong className="text-ink">Enable automated stats sync</strong> —
                                                    periodically pull subscriber and view metrics via the sync webhook.
                                                </span>
                                            </label>
                                            <label className="flex items-start gap-2 text-[12px] text-ink-secondary">
                                                <input
                                                    type="checkbox"
                                                    checked={ytForm.data.auto_publish_on_qc}
                                                    onChange={(e) =>
                                                        ytForm.setData('auto_publish_on_qc', e.target.checked)
                                                    }
                                                    className="mt-0.5 size-4 rounded accent-forest"
                                                />
                                                <span>
                                                    <strong className="text-ink">
                                                        Auto-publish when Preflight QC passes
                                                    </strong>{' '}
                                                    — automatically dispatches to YouTube using the default privacy
                                                    setting above once QC passes.
                                                </span>
                                            </label>
                                        </div>

                                        <button
                                            type="submit"
                                            disabled={ytForm.processing}
                                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-forest px-3.5 py-1.5 font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                                        >
                                            {ytForm.processing && <Loader2 className="size-3.5 animate-spin" />}
                                            {ytForm.processing ? 'Saving…' : 'Save YouTube & n8n Settings'}
                                        </button>
                                    </form>
                                )}
                            </article>
                        ))
                    )}

                    {youtube_videos.length > 0 && (
                        <section className="rounded-2xl border border-line bg-surface p-5">
                            <h2 className="mb-3 text-[14px] font-bold text-ink">Recent YouTube Syncs &amp; Uploads</h2>
                            <div className="space-y-2 text-[12px]">
                                {youtube_videos.map((v) => (
                                    <div
                                        key={v.id}
                                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-subtle px-3 py-2"
                                    >
                                        <div className="flex flex-wrap items-center gap-2">
                                            <StatusChip status={v.publish_status} />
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
                    <section ref={channelFormRef} className="h-fit rounded-2xl border border-line bg-surface p-5">
                        <div className="mb-4 flex items-center justify-between">
                            <h2 className="text-[15px] font-bold text-ink">
                                {editingId ? 'Edit channel' : 'New channel'}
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
                            <div className="rounded-xl border border-line bg-surface-subtle p-3">
                                <div className="mb-2 flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5">
                                        <TrendingUp className="size-3.5 text-forest" />
                                        <span className="text-[12px] font-semibold text-ink">
                                            Browse niche templates
                                        </span>
                                    </div>
                                    {selectedPreset && (
                                        <button
                                            type="button"
                                            disabled={loadingTrends}
                                            onClick={() => void loadCategoryTrends(selectedPreset, true)}
                                            aria-label="Refresh trending angles"
                                            title="Refresh live trends"
                                            className="inline-flex size-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-50"
                                        >
                                            <RefreshCw className={`size-3.5 ${loadingTrends ? 'animate-spin' : ''}`} />
                                        </button>
                                    )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                    <label htmlFor="channel-niche-preset" className="sr-only">
                                        Select a niche category to preview
                                    </label>
                                    <select
                                        id="channel-niche-preset"
                                        value={selectedPreset}
                                        onChange={(e) => handleSelectCategory(e.target.value)}
                                        className="min-h-9 flex-1 rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px]"
                                    >
                                        <option value="">Choose a category to preview trends…</option>
                                        {categories.map((cat) => (
                                            <option key={cat.slug} value={cat.slug}>
                                                {cat.label}
                                            </option>
                                        ))}
                                    </select>
                                    {selectedPreset && (
                                        <button
                                            type="button"
                                            onClick={applySelectedPreset}
                                            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-forest/30 bg-soft-forest px-2.5 py-1.5 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white"
                                        >
                                            <Check className="size-3.5" />
                                            Use preset
                                        </button>
                                    )}
                                </div>

                                {trendsError && (
                                    <p role="alert" className="mt-2 text-[12px] text-crimson">
                                        {trendsError}
                                    </p>
                                )}

                                {selectedPreset && (loadingTrends || trendingPreview.length > 0) && (
                                    <div className="mt-2.5 space-y-1.5 border-t border-line pt-2.5">
                                        <p className="text-[11px] font-semibold text-muted">
                                            Trending now in{' '}
                                            {categories.find((c) => c.slug === selectedPreset)?.label ?? selectedPreset}
                                        </p>
                                        {loadingTrends && trendingPreview.length === 0 ? (
                                            <div className="h-[46px] animate-pulse rounded-lg border border-line bg-surface" />
                                        ) : (
                                            trendingPreview.map((item) => {
                                                const active = form.data.niche.trim() === item.niche.trim();
                                                return (
                                                    <div
                                                        key={`${item.category}-${item.source}-${item.title}`}
                                                        className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 transition-colors ${
                                                            active
                                                                ? 'border-forest/40 bg-soft-forest/70'
                                                                : 'border-line bg-surface hover:border-forest/30 hover:bg-soft-forest/30'
                                                        }`}
                                                    >
                                                        <button
                                                            type="button"
                                                            onClick={() => applyTrendingSuggestion(item)}
                                                            className="min-w-0 flex-1 text-left"
                                                        >
                                                            <span className="line-clamp-1 block text-[12px] font-medium text-ink">
                                                                {item.title}
                                                            </span>
                                                            <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                                                                {item.live && (
                                                                    <span className="inline-flex items-center gap-1 rounded bg-soft-forest px-1.5 py-px font-semibold text-forest-dark">
                                                                        <span
                                                                            aria-hidden="true"
                                                                            className="size-1.5 rounded-full bg-forest"
                                                                        />
                                                                        Live
                                                                    </span>
                                                                )}
                                                                <span>{item.source}</span>
                                                                {item.traffic && (
                                                                    <span className="font-mono tabular-nums">
                                                                        {item.traffic}
                                                                    </span>
                                                                )}
                                                            </span>
                                                        </button>
                                                        {item.url && (
                                                            <a
                                                                href={item.url}
                                                                target="_blank"
                                                                rel="noreferrer noopener"
                                                                aria-label={`Open source for ${item.title}`}
                                                                title="View trend source"
                                                                className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded text-muted hover:text-forest"
                                                            >
                                                                <ExternalLink className="size-3.5" />
                                                            </a>
                                                        )}
                                                    </div>
                                                );
                                            })
                                        )}
                                    </div>
                                )}
                            </div>

                            <div>
                                <label
                                    htmlFor="ch-name"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Channel name
                                </label>
                                <input
                                    ref={channelNameInputRef}
                                    id="ch-name"
                                    required
                                    value={form.data.name}
                                    onChange={(e) => form.setData('name', e.target.value)}
                                    placeholder="Future Explained"
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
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
                                        list="channel-lang-options"
                                        value={form.data.language}
                                        onChange={(e) => form.setData('language', e.target.value)}
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-[13px]"
                                    />
                                    <datalist id="channel-lang-options">
                                        <option value="en">English</option>
                                        <option value="fil">Filipino</option>
                                        <option value="es">Spanish</option>
                                        <option value="ja">Japanese</option>
                                        <option value="ko">Korean</option>
                                        <option value="hi">Hindi</option>
                                    </datalist>
                                    {form.errors.language && (
                                        <p role="alert" className="mt-1 text-[12px] text-crimson">
                                            {form.errors.language}
                                        </p>
                                    )}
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
                                        className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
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
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                                />
                                {form.errors.audience && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {form.errors.audience}
                                    </p>
                                )}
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
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                                />
                                {form.errors.style_guide && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {form.errors.style_guide}
                                    </p>
                                )}
                            </div>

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
