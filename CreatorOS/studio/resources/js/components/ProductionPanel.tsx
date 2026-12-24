import { router, useForm } from '@inertiajs/react';
import {
    AlertTriangle,
    CheckCheck,
    CheckCircle2,
    Clapperboard,
    Download,
    Film,
    Image as ImageIcon,
    Loader2,
    Pencil,
    Plus,
    RotateCcw,
    Search,
    Settings2,
    ShieldCheck,
    Sparkles,
    Trash2,
    Upload,
    X,
    XCircle,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { csrfHeaders } from '../lib/csrf';
import { formatAssetType, formatDurationCompact, sanitizeVisualSvg } from '../lib/labels';
import { useActionPending } from '../lib/useActionPending';
import type {
    Asset,
    OpenAssetCandidate,
    PublicPlugin,
    PublicYouTubeBinding,
    Script,
    VideoProject,
    YouTubePrivacy,
    YouTubeVideo,
} from '../types/creatoros';
import { ConfirmDialog } from './ConfirmDialog';
import { HelpTip } from './HelpTip';
import { StatusChip } from './StatusChip';

interface ProductionPanelProps {
    approvedScript: Script | undefined;
    project: VideoProject | undefined;
    selectedProviderId: string;
    plugins: PublicPlugin[];
    youtubeBinding: PublicYouTubeBinding | null;
    youtubeVideos: YouTubeVideo[];
    canEdit: boolean;
    canReview: boolean;
    topicTitle?: string;
}

const ASSET_TYPE_OPTIONS = [
    'video',
    'image',
    'animation',
    'graphic',
    'screen_recording',
    'audio',
    'music',
    'other',
] as const;

export function ProductionPanel({
    approvedScript,
    project,
    selectedProviderId,
    plugins,
    youtubeBinding,
    youtubeVideos,
    canEdit,
    canReview,
    topicTitle,
}: ProductionPanelProps) {
    const { isPending, track } = useActionPending();

    const renderPlugins = plugins.filter((p) => p.category === 'video_renderer' && p.is_enabled);
    const ttsPlugins = plugins.filter((p) => p.category === 'tts_voice' && p.is_enabled);
    const defaultRenderPlugin = renderPlugins.find((p) => p.is_default) ?? renderPlugins[0];
    const defaultTtsPlugin = ttsPlugins.find((p) => p.is_default) ?? ttsPlugins[0];
    const [renderPluginId, setRenderPluginId] = useState<string>(defaultRenderPlugin?.id ?? '');
    const [ttsPluginId, setTtsPluginId] = useState<string>(defaultTtsPlugin?.id ?? 'builtin');
    const [showRenderSettings, setShowRenderSettings] = useState(false);

    const selectedRenderPlugin = renderPlugins.find((p) => p.id === renderPluginId) ?? renderPlugins[0];
    const colabVideoPlugin = renderPlugins.find((p) => p.driver === 'colab_video') ?? null;
    const isColabRender = selectedRenderPlugin?.driver === 'colab_video';

    const firstSavedVisual = (project?.shot_plan ?? []).find((s) => Boolean(s.visual_svg?.trim()));
    const initialFormat =
        firstSavedVisual?.visual_format === 'vertical' ||
        firstSavedVisual?.visual_format === 'square' ||
        firstSavedVisual?.visual_format === 'landscape'
            ? firstSavedVisual.visual_format
            : 'landscape';
    const initialTone = firstSavedVisual?.visual_tone || 'cartoon';

    const [renderFormat, setRenderFormat] = useState<'landscape' | 'vertical' | 'square'>(initialFormat);
    const [renderTone, setRenderTone] = useState<string>(initialTone);
    const [publishPrivacy, setPublishPrivacy] = useState<YouTubePrivacy>(youtubeBinding?.default_privacy ?? 'private');

    // Inline scene asset composer & editing
    const [openSceneComposer, setOpenSceneComposer] = useState<number | null>(null);
    const [editingAsset, setEditingAsset] = useState<Asset | null>(null);

    // Confirmation modals
    const [deleteAssetTarget, setDeleteAssetTarget] = useState<Asset | null>(null);
    const [showNewArtConfirm, setShowNewArtConfirm] = useState(false);
    const [showPublishConfirm, setShowPublishConfirm] = useState(false);
    const [showVerifyAllConfirm, setShowVerifyAllConfirm] = useState(false);

    useEffect(() => {
        const saved = (project?.shot_plan ?? []).find((s) => Boolean(s.visual_svg?.trim()));
        if (
            saved?.visual_format === 'landscape' ||
            saved?.visual_format === 'vertical' ||
            saved?.visual_format === 'square'
        ) {
            setRenderFormat(saved.visual_format);
        }
        if (saved?.visual_tone) {
            setRenderTone(saved.visual_tone);
        }
        setOpenSceneComposer(null);
        setEditingAsset(null);
    }, [project?.id]);

    const [assetQuery, setAssetQuery] = useState('');
    const [assetResults, setAssetResults] = useState<OpenAssetCandidate[]>([]);
    const [assetSearching, setAssetSearching] = useState(false);
    const [assetSearchErr, setAssetSearchErr] = useState<string | null>(null);

    const assetForm = useForm({
        scene_number: 1,
        asset_type: 'video',
        source_url: '',
        creator: '',
        license_name: '',
        attribution: '',
        license_expires_at: '',
        notes: '',
    });

    if (!approvedScript) {
        return null;
    }

    if (!project) {
        return (
            <section className="rounded-2xl border border-line bg-surface p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h3 className="text-[15px] font-bold text-ink">Production Studio</h3>
                        <p className="mt-0.5 text-[13px] text-muted">
                            Script approved. Initialize a production project to build a visual storyboard, verify media
                            licenses, and render your draft MP4.
                        </p>
                    </div>
                    {canEdit && (
                        <button
                            type="button"
                            disabled={isPending('create-project')}
                            onClick={() =>
                                router.post(
                                    `/scripts/${approvedScript.id}/production-project`,
                                    {},
                                    {
                                        preserveScroll: true,
                                        ...track('create-project'),
                                    },
                                )
                            }
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                        >
                            {isPending('create-project') ? (
                                <Loader2 className="size-4 animate-spin" />
                            ) : (
                                <Clapperboard className="size-4" />
                            )}
                            {isPending('create-project') ? 'Initializing…' : 'Start production project'}
                        </button>
                    )}
                </div>
            </section>
        );
    }

    const shots = project.shot_plan ?? [];
    const assets = project.assets ?? [];
    const verifiedScenes = new Set(assets.filter((a) => a.license_status === 'verified').map((a) => a.scene_number));
    const pendingAssetsCount = assets.filter((a) => a.license_status === 'needs_review').length;
    const coveragePct = shots.length > 0 ? Math.round((verifiedScenes.size / shots.length) * 100) : 0;
    const totalDurationSec = shots.reduce((sum, s) => sum + Math.max(1, s.duration_seconds || 0), 0);

    const savedVisualsMatching = shots.filter((s) =>
        isColabRender
            ? Boolean(s.visual_clip_path?.trim()) && s.visual_clip_format === renderFormat
            : Boolean(s.visual_svg?.trim()) && s.visual_format === renderFormat && s.visual_tone === renderTone,
    ).length;
    const savedVisualsAny = shots.filter((s) =>
        isColabRender ? Boolean(s.visual_clip_path?.trim()) : Boolean(s.visual_svg?.trim()),
    ).length;
    const nextPendingScene =
        shots.findIndex((s) =>
            isColabRender
                ? !s.visual_clip_path?.trim() || s.visual_clip_format !== renderFormat
                : !s.visual_svg?.trim() || s.visual_format !== renderFormat || s.visual_tone !== renderTone,
        ) + 1;
    const isResumable = savedVisualsMatching > 0 && savedVisualsMatching < shots.length;
    const allVisualsSaved = shots.length > 0 && savedVisualsMatching === shots.length;
    const hasMismatchedSaved = savedVisualsAny > 0 && savedVisualsMatching === 0;
    const savedPct = shots.length > 0 ? Math.round((savedVisualsMatching / shots.length) * 100) : 0;

    const assetsEditable =
        project.status === 'planning' || project.status === 'assets_pending' || project.status === 'ready_to_render';

    const qcPassed = Boolean(project.qc_report?.passed);
    const canPublishToYouTube = project.status === 'qc_passed' || project.status === 'draft_rendered';
    const publicBlockedByQc = publishPrivacy === 'public' && !qcPassed;

    function openAddAssetForScene(sceneNum: number, suggestedType?: string, visualBrief?: string) {
        setEditingAsset(null);
        setOpenSceneComposer(sceneNum);
        assetForm.clearErrors();
        const normalizedType =
            suggestedType && ASSET_TYPE_OPTIONS.includes(suggestedType as (typeof ASSET_TYPE_OPTIONS)[number])
                ? suggestedType
                : 'video';
        assetForm.setData({
            scene_number: sceneNum,
            asset_type: normalizedType,
            source_url: '',
            creator: '',
            license_name: '',
            attribution: '',
            license_expires_at: '',
            notes: '',
        });
        const seedQuery = (visualBrief || '')
            .replace(/[^a-zA-Z0-9\s]/g, ' ')
            .trim()
            .split(/\s+/)
            .slice(0, 5)
            .join(' ');
        setAssetQuery(seedQuery);
        setAssetResults([]);
        setAssetSearchErr(null);
    }

    function openEditAsset(asset: Asset) {
        setEditingAsset(asset);
        setOpenSceneComposer(asset.scene_number);
        assetForm.clearErrors();
        assetForm.setData({
            scene_number: asset.scene_number,
            asset_type: asset.asset_type,
            source_url: asset.source_url,
            creator: asset.creator,
            license_name: asset.license_name,
            attribution: asset.attribution || '',
            license_expires_at: asset.license_expires_at ? asset.license_expires_at.slice(0, 10) : '',
            notes: asset.notes || '',
        });
        setAssetResults([]);
        setAssetSearchErr(null);
    }

    async function searchOpenAssets() {
        if (!assetQuery.trim()) return;
        setAssetSearching(true);
        setAssetSearchErr(null);
        try {
            const res = await fetch('/plugins/assets/search', {
                method: 'POST',
                headers: csrfHeaders(),
                body: JSON.stringify({
                    query: assetQuery.trim(),
                    asset_type: assetForm.data.asset_type,
                }),
            });
            const body = await res.json();
            if (!res.ok) {
                setAssetSearchErr(body.message || body.detail || 'Asset search failed');
                return;
            }
            setAssetResults(Array.isArray(body.results) ? body.results : []);
        } catch (err) {
            setAssetSearchErr(err instanceof Error ? err.message : 'Network error searching open assets');
        } finally {
            setAssetSearching(false);
        }
    }

    function handleSaveAsset(e: FormEvent) {
        e.preventDefault();
        if (!project) return;
        assetForm.transform((data) => ({
            ...data,
            license_expires_at: data.license_expires_at.trim() === '' ? null : data.license_expires_at.trim(),
        }));

        if (editingAsset) {
            assetForm.patch(`/assets/${editingAsset.id}`, {
                preserveScroll: true,
                onSuccess: () => {
                    setEditingAsset(null);
                    setOpenSceneComposer(null);
                },
            });
            return;
        }

        assetForm.post(`/video-projects/${project.id}/assets`, {
            preserveScroll: true,
            onSuccess: () => {
                assetForm.reset();
                setOpenSceneComposer(null);
                setAssetResults([]);
            },
        });
    }

    const assetErrors = Object.values(assetForm.errors).filter(Boolean);

    function renderInlineAssetComposer(sceneNum: number) {
        return (
            <form
                onSubmit={handleSaveAsset}
                className="mt-3 space-y-3 rounded-xl border border-forest/30 bg-surface p-4"
            >
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h5 className="text-[13px] font-bold text-ink">
                        {editingAsset ? `Edit asset for Scene ${sceneNum}` : `Add licensed asset for Scene ${sceneNum}`}
                    </h5>
                    <div className="flex items-center gap-2">
                        <span className="text-[11px] text-muted">Public web URLs only (https://)</span>
                        <button
                            type="button"
                            onClick={() => {
                                setOpenSceneComposer(null);
                                setEditingAsset(null);
                            }}
                            aria-label="Close asset form"
                            className="inline-flex size-8 items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-ink"
                        >
                            <X className="size-4" />
                        </button>
                    </div>
                </div>

                {assetErrors.length > 0 && (
                    <div
                        role="alert"
                        className="rounded-lg border border-crimson/30 bg-soft-crimson px-3 py-2 text-[12px] text-crimson"
                    >
                        {assetErrors.join(' ')}
                    </div>
                )}

                {!editingAsset && (
                    <div className="rounded-lg border border-line bg-surface-subtle p-2.5">
                        <div className="flex flex-wrap gap-2">
                            <input
                                type="text"
                                aria-label={`Search open-license media for Scene ${sceneNum}`}
                                value={assetQuery}
                                onChange={(e) => setAssetQuery(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        void searchOpenAssets();
                                    }
                                }}
                                placeholder="Search Wikimedia Commons or Pexels…"
                                className="min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px]"
                            />
                            <button
                                type="button"
                                disabled={assetSearching || !assetQuery.trim()}
                                onClick={() => void searchOpenAssets()}
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-forest/30 bg-soft-forest px-3 py-1.5 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white disabled:opacity-50"
                            >
                                {assetSearching ? (
                                    <Loader2 className="size-3.5 animate-spin" />
                                ) : (
                                    <Search className="size-3.5" />
                                )}
                                {assetSearching ? 'Searching…' : 'Find stock media'}
                            </button>
                        </div>
                        {assetSearchErr && (
                            <p role="alert" className="mt-1.5 text-[12px] text-crimson">
                                {assetSearchErr}
                            </p>
                        )}
                        {assetResults.length > 0 && (
                            <div className="slim-scroll mt-2.5 grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2">
                                {assetResults.map((cand, i) => {
                                    const picked = assetForm.data.source_url === cand.source_url;
                                    return (
                                        <button
                                            key={i}
                                            type="button"
                                            aria-pressed={picked}
                                            onClick={() => {
                                                assetForm.setData((prev) => ({
                                                    ...prev,
                                                    asset_type: cand.asset_type || prev.asset_type,
                                                    source_url: cand.source_url,
                                                    creator: cand.creator,
                                                    license_name: cand.license_name,
                                                    attribution: cand.attribution,
                                                }));
                                            }}
                                            className={`flex items-start gap-2.5 rounded-lg border p-2 text-left text-[11px] transition-colors ${
                                                picked
                                                    ? 'border-forest bg-soft-forest/70 ring-1 ring-forest/25'
                                                    : 'border-line bg-surface hover:border-forest/50'
                                            }`}
                                        >
                                            <div className="flex aspect-video w-20 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-muted">
                                                {cand.preview_url ? (
                                                    <img
                                                        src={cand.preview_url}
                                                        alt={cand.title}
                                                        loading="lazy"
                                                        className="size-full object-cover"
                                                    />
                                                ) : (
                                                    <ImageIcon className="size-4 text-muted" />
                                                )}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <p className="line-clamp-2 font-semibold text-ink">{cand.title}</p>
                                                <p className="mt-0.5 truncate text-muted">
                                                    {cand.source} · {cand.license_name}
                                                </p>
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}

                <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                        <label
                            htmlFor={`asset-scene-${sceneNum}`}
                            className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                        >
                            Scene #
                        </label>
                        <input
                            id={`asset-scene-${sceneNum}`}
                            type="number"
                            min={1}
                            max={shots.length}
                            required
                            value={assetForm.data.scene_number}
                            onChange={(e) => assetForm.setData('scene_number', Number(e.target.value))}
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 font-mono text-[13px] tabular-nums"
                        />
                        {assetForm.errors.scene_number && (
                            <p role="alert" className="mt-1 text-[12px] text-crimson">
                                {assetForm.errors.scene_number}
                            </p>
                        )}
                    </div>
                    <div>
                        <label
                            htmlFor={`asset-type-${sceneNum}`}
                            className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                        >
                            Media type
                        </label>
                        <select
                            id={`asset-type-${sceneNum}`}
                            value={assetForm.data.asset_type}
                            onChange={(e) => assetForm.setData('asset_type', e.target.value)}
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[13px]"
                        >
                            {ASSET_TYPE_OPTIONS.map((t) => (
                                <option key={t} value={t}>
                                    {formatAssetType(t)}
                                </option>
                            ))}
                        </select>
                        {assetForm.errors.asset_type && (
                            <p role="alert" className="mt-1 text-[12px] text-crimson">
                                {assetForm.errors.asset_type}
                            </p>
                        )}
                    </div>
                    <div>
                        <label
                            htmlFor={`asset-expires-${sceneNum}`}
                            className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                        >
                            License expiry (optional)
                        </label>
                        <input
                            id={`asset-expires-${sceneNum}`}
                            type="date"
                            value={assetForm.data.license_expires_at}
                            onChange={(e) => assetForm.setData('license_expires_at', e.target.value)}
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 font-mono text-[13px]"
                        />
                        {assetForm.errors.license_expires_at && (
                            <p role="alert" className="mt-1 text-[12px] text-crimson">
                                {assetForm.errors.license_expires_at}
                            </p>
                        )}
                    </div>
                </div>

                <div>
                    <label
                        htmlFor={`asset-url-${sceneNum}`}
                        className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                    >
                        Source URL
                    </label>
                    <input
                        id={`asset-url-${sceneNum}`}
                        type="url"
                        required
                        value={assetForm.data.source_url}
                        onChange={(e) => assetForm.setData('source_url', e.target.value)}
                        placeholder="https://pexels.com/video/..."
                        className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 font-mono text-[12px]"
                    />
                    {assetForm.errors.source_url && (
                        <p role="alert" className="mt-1 text-[12px] text-crimson">
                            {assetForm.errors.source_url}
                        </p>
                    )}
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                        <label
                            htmlFor={`asset-creator-${sceneNum}`}
                            className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                        >
                            Creator / Studio
                        </label>
                        <input
                            id={`asset-creator-${sceneNum}`}
                            required
                            value={assetForm.data.creator}
                            onChange={(e) => assetForm.setData('creator', e.target.value)}
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[13px]"
                        />
                        {assetForm.errors.creator && (
                            <p role="alert" className="mt-1 text-[12px] text-crimson">
                                {assetForm.errors.creator}
                            </p>
                        )}
                    </div>
                    <div>
                        <label
                            htmlFor={`asset-license-${sceneNum}`}
                            className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                        >
                            License name
                        </label>
                        <input
                            id={`asset-license-${sceneNum}`}
                            required
                            value={assetForm.data.license_name}
                            onChange={(e) => assetForm.setData('license_name', e.target.value)}
                            placeholder="CC BY 4.0 / Pexels License"
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[13px]"
                        />
                        {assetForm.errors.license_name && (
                            <p role="alert" className="mt-1 text-[12px] text-crimson">
                                {assetForm.errors.license_name}
                            </p>
                        )}
                    </div>
                    <div>
                        <label
                            htmlFor={`asset-attr-${sceneNum}`}
                            className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                        >
                            Attribution text
                        </label>
                        <input
                            id={`asset-attr-${sceneNum}`}
                            value={assetForm.data.attribution}
                            onChange={(e) => assetForm.setData('attribution', e.target.value)}
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[13px]"
                        />
                        {assetForm.errors.attribution && (
                            <p role="alert" className="mt-1 text-[12px] text-crimson">
                                {assetForm.errors.attribution}
                            </p>
                        )}
                    </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                        type="button"
                        onClick={() => {
                            setOpenSceneComposer(null);
                            setEditingAsset(null);
                        }}
                        className="min-h-9 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink-secondary hover:text-ink"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={assetForm.processing}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-forest px-4 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                    >
                        {assetForm.processing ? (
                            <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                            <Plus className="size-3.5" />
                        )}
                        {assetForm.processing ? 'Saving…' : editingAsset ? 'Save asset changes' : 'Record asset source'}
                    </button>
                </div>
            </form>
        );
    }

    return (
        <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[15px] font-bold text-ink">Production Studio</h3>
                    <StatusChip status={project.status} />
                    {totalDurationSec > 0 && (
                        <span className="rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[11px] tabular-nums text-ink-secondary">
                            {shots.length} scenes · {formatDurationCompact(totalDurationSec)}
                        </span>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {shots.length === 0 && canEdit && (
                        <button
                            type="button"
                            disabled={isPending('gen-plan')}
                            onClick={() =>
                                router.post(
                                    `/video-projects/${project.id}/plan`,
                                    { provider_config_id: selectedProviderId || null },
                                    {
                                        preserveScroll: true,
                                        ...track('gen-plan'),
                                    },
                                )
                            }
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-forest px-3.5 py-2 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                        >
                            {isPending('gen-plan') ? (
                                <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                                <Clapperboard className="size-3.5" />
                            )}
                            {isPending('gen-plan') ? 'Planning…' : 'Generate shot plan'}
                        </button>
                    )}

                    {shots.length > 0 && canReview && (
                        <div className="inline-flex items-center gap-1">
                            <button
                                type="button"
                                disabled={isPending('run-qc')}
                                onClick={() =>
                                    router.post(
                                        `/video-projects/${project.id}/qc`,
                                        {},
                                        {
                                            preserveScroll: true,
                                            ...track('run-qc'),
                                        },
                                    )
                                }
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-forest/30 bg-soft-forest px-3 py-1.5 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white disabled:opacity-60"
                            >
                                {isPending('run-qc') ? (
                                    <Loader2 className="size-3.5 animate-spin" />
                                ) : (
                                    <ShieldCheck className="size-3.5" />
                                )}
                                {isPending('run-qc') ? 'Checking QC…' : 'Run preflight QC'}
                            </button>
                            <HelpTip
                                align="right"
                                label="About Preflight QC"
                                title="Preflight Quality Control"
                                body="QC verifies that every storyboard scene has at least one verified, unexpired media license before public YouTube publishing."
                            />
                        </div>
                    )}

                    <a
                        href={`/video-projects/${project.id}/manifest?format=csv`}
                        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                    >
                        <Download className="size-3.5" />
                        Manifest .csv
                    </a>
                    <a
                        href={`/video-projects/${project.id}/manifest?format=json`}
                        aria-label="Download manifest as JSON"
                        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                    >
                        .json
                    </a>
                </div>
            </div>

            {/* Video Render & Publish Deck */}
            {shots.length > 0 && (
                <div className="space-y-3 rounded-xl border border-line bg-surface-subtle p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <Film className="size-4 text-forest" />
                            <h4 className="text-[13px] font-bold text-ink">Video Render &amp; Preview</h4>
                        </div>
                        <div className="flex items-center gap-2">
                            {canEdit && renderPlugins.length > 0 && (
                                <button
                                    type="button"
                                    aria-expanded={showRenderSettings}
                                    onClick={() => setShowRenderSettings((prev) => !prev)}
                                    className={`inline-flex min-h-8 items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                                        showRenderSettings
                                            ? 'border-forest/30 bg-soft-forest text-forest-dark'
                                            : 'border-line bg-surface text-ink-secondary hover:text-ink'
                                    }`}
                                >
                                    <Settings2 className="size-3.5" />
                                    Render settings
                                </button>
                            )}
                            {project.output_path && (
                                <a
                                    href={`/video-projects/${project.id}/media`}
                                    className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-forest/30 bg-soft-forest px-2.5 py-1 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white"
                                >
                                    <Download className="size-3.5" />
                                    Download .mp4
                                </a>
                            )}
                        </div>
                    </div>

                    {canEdit && (
                        <>
                            {renderPlugins.length > 0 ? (
                                <div className="space-y-2.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <select
                                            aria-label="Aspect format"
                                            value={renderFormat}
                                            onChange={(e) =>
                                                setRenderFormat(e.target.value as 'landscape' | 'vertical' | 'square')
                                            }
                                            className="min-h-9 rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px] font-medium"
                                        >
                                            <option value="landscape">16:9 Landscape</option>
                                            <option value="vertical">9:16 Shorts</option>
                                            <option value="square">1:1 Square</option>
                                        </select>
                                        <select
                                            aria-label="Visual style"
                                            value={renderTone}
                                            onChange={(e) => setRenderTone(e.target.value)}
                                            className="min-h-9 rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px] font-medium"
                                        >
                                            <option value="cartoon">Illustrated Story</option>
                                            <option value="polished">Polished Editorial</option>
                                            <option value="cinematic">Cinematic Documentary</option>
                                            <option value="chaotic">High-Energy Fast Cuts</option>
                                            <option value="default">Clean Minimal</option>
                                        </select>
                                        <button
                                            type="button"
                                            disabled={isPending('render')}
                                            onClick={() =>
                                                router.post(
                                                    `/video-projects/${project.id}/render`,
                                                    {
                                                        plugin_id: renderPluginId || renderPlugins[0]?.id || null,
                                                        tts_plugin_id: ttsPlugins.length > 0 ? ttsPluginId : null,
                                                        provider_config_id: selectedProviderId || null,
                                                        format: renderFormat,
                                                        tone: renderTone,
                                                        regenerate_visuals: false,
                                                    },
                                                    {
                                                        preserveScroll: true,
                                                        ...track('render'),
                                                    },
                                                )
                                            }
                                            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-forest px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60 max-sm:min-h-11 max-sm:flex-1"
                                        >
                                            {isPending('render') ? (
                                                <Loader2 className="size-3.5 animate-spin" />
                                            ) : (
                                                <Film className="size-3.5" />
                                            )}
                                            {isPending('render')
                                                ? 'Queueing render…'
                                                : isResumable
                                                  ? isColabRender
                                                      ? `Continue Colab Render (${savedVisualsMatching}/${shots.length} clips)`
                                                      : `Continue Render (${savedVisualsMatching}/${shots.length} saved)`
                                                  : isColabRender
                                                    ? project.output_path
                                                        ? 'Re-render with Colab GPU'
                                                        : 'Render with Colab GPU'
                                                    : project.output_path
                                                      ? 'Re-render MP4'
                                                      : 'Render Draft MP4'}
                                        </button>
                                        {(project.output_path || savedVisualsAny > 0) && (
                                            <button
                                                type="button"
                                                disabled={isPending('render-new-art')}
                                                onClick={() => setShowNewArtConfirm(true)}
                                                className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink-secondary hover:border-forest hover:text-forest-dark disabled:opacity-60 max-sm:min-h-11"
                                            >
                                                <Sparkles className="size-3.5" />
                                                {isColabRender ? 'Regenerate Colab Clips' : 'Regenerate AI Art'}
                                            </button>
                                        )}
                                    </div>

                                    {isColabRender && selectedRenderPlugin && (
                                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-forest/25 bg-soft-forest/50 px-3 py-2 text-[11.5px] text-forest-dark">
                                            <span>
                                                Remote Colab GPU:{' '}
                                                <strong className="font-mono">
                                                    {typeof selectedRenderPlugin.config?.model_name === 'string' &&
                                                    selectedRenderPlugin.config.model_name
                                                        ? selectedRenderPlugin.config.model_name
                                                        : 'HunyuanVideo'}
                                                </strong>{' '}
                                                · clips are saved after each scene so you can resume anytime.
                                            </span>
                                            <a href="/plugins" className="font-semibold underline hover:text-ink">
                                                Update tunnel URL →
                                            </a>
                                        </div>
                                    )}

                                    {showRenderSettings && (
                                        <div className="grid gap-3 rounded-lg border border-line bg-surface p-3 sm:grid-cols-2">
                                            <div>
                                                <label
                                                    htmlFor="render-engine-select"
                                                    className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                >
                                                    Render runner
                                                </label>
                                                <select
                                                    id="render-engine-select"
                                                    value={renderPluginId || renderPlugins[0]?.id || ''}
                                                    onChange={(e) => setRenderPluginId(e.target.value)}
                                                    className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px]"
                                                >
                                                    {renderPlugins.map((p) => (
                                                        <option key={p.id} value={p.id}>
                                                            {p.name}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div>
                                                <label
                                                    htmlFor="tts-voice-select"
                                                    className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                                                >
                                                    Voiceover engine
                                                </label>
                                                <select
                                                    id="tts-voice-select"
                                                    value={ttsPluginId}
                                                    onChange={(e) => setTtsPluginId(e.target.value)}
                                                    className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px]"
                                                >
                                                    {ttsPlugins.map((p) => (
                                                        <option key={p.id} value={p.id}>
                                                            {p.name}
                                                        </option>
                                                    ))}
                                                    <option value="builtin">Built-in Neural Voice (Edge TTS)</option>
                                                </select>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <p className="text-[12px] text-muted">
                                    Install a video renderer in <strong>Plugins</strong> to render MP4 previews directly
                                    from your storyboard.
                                </p>
                            )}
                        </>
                    )}

                    {isResumable && (
                        <div className="space-y-1.5 rounded-lg border border-forest/25 bg-soft-forest/60 px-3 py-2.5 text-[12px] text-forest-dark">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold">
                                    {isColabRender ? 'Saved Colab AI video clips: ' : 'Saved AI scene art checkpoint: '}
                                    <span className="font-mono tabular-nums">
                                        {savedVisualsMatching} / {shots.length}
                                    </span>{' '}
                                    scenes ready
                                </span>
                                <span className="font-mono text-[11px] tabular-nums">{savedPct}%</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-forest/15">
                                <div
                                    className="h-full rounded-full bg-forest transition-all duration-300"
                                    style={{ width: `${savedPct}%` }}
                                />
                            </div>
                            <p className="text-[12px]">
                                Progress is saved automatically after every batch. Click{' '}
                                <strong>Continue Render</strong> to resume from Scene {nextPendingScene} without
                                regenerating completed scenes.
                            </p>
                        </div>
                    )}

                    {allVisualsSaved && !project.output_path && (
                        <div className="rounded-lg border border-forest/25 bg-soft-forest/60 px-3 py-2 text-[12px] text-forest-dark">
                            All{' '}
                            <span className="font-mono font-semibold tabular-nums">
                                {savedVisualsMatching} / {shots.length}
                            </span>{' '}
                            AI scenes are saved. Click <strong>Render Draft MP4</strong> to compose the video without
                            spending additional AI quota.
                        </div>
                    )}

                    {hasMismatchedSaved && firstSavedVisual && (
                        <div className="rounded-lg border border-amber/30 bg-soft-amber/60 px-3 py-2 text-[12px] text-amber">
                            <span className="font-semibold">
                                {savedVisualsAny} / {shots.length} AI scenes saved
                            </span>{' '}
                            for{' '}
                            <span className="font-mono">
                                {firstSavedVisual.visual_format} · {firstSavedVisual.visual_tone}
                            </span>
                            . Switch back to resume from your checkpoint, or render fresh art for the new settings.
                        </div>
                    )}

                    {project.output_path && (
                        <div className="space-y-2">
                            <div className="overflow-hidden rounded-xl border border-line bg-ink">
                                <video
                                    key={project.updated_at}
                                    controls
                                    preload="metadata"
                                    src={`/video-projects/${project.id}/media?v=${encodeURIComponent(project.updated_at || '')}`}
                                    className="mx-auto block max-h-[60vh] min-h-[200px] w-full object-contain sm:max-h-[520px]"
                                />
                            </div>
                            <p className="text-[12px] text-muted">
                                Rendered with scene artwork, neural voiceover, word-synced captions, ambient bed, and
                                -14 LUFS loudness mastering.
                            </p>
                        </div>
                    )}

                    {/* YouTube Publish (guarded by QC check + Confirmation Modal) */}
                    {canEdit && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                            <div className="flex flex-wrap items-center gap-2 text-[12px]">
                                <Upload className="size-3.5 text-forest" />
                                <span className="font-semibold text-ink">YouTube Publish</span>
                                {youtubeBinding?.youtube_handle && (
                                    <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-ink-secondary">
                                        {youtubeBinding.youtube_handle}
                                    </span>
                                )}
                                {!youtubeBinding?.n8n_publish_webhook_url && (
                                    <span className="text-muted">Connect your YouTube webhook in Channels first</span>
                                )}
                            </div>
                            {youtubeBinding?.n8n_publish_webhook_url && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <select
                                        aria-label="YouTube privacy"
                                        value={publishPrivacy}
                                        onChange={(e) => setPublishPrivacy(e.target.value as YouTubePrivacy)}
                                        className="min-h-9 rounded-lg border border-line-strong bg-surface px-2.5 py-1 text-[12px]"
                                    >
                                        <option value="private">Private draft</option>
                                        <option value="unlisted">Unlisted</option>
                                        <option value="public">Public</option>
                                    </select>
                                    <button
                                        type="button"
                                        disabled={!canPublishToYouTube || isPending('publish-yt')}
                                        onClick={() => setShowPublishConfirm(true)}
                                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-forest px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        {isPending('publish-yt') ? (
                                            <Loader2 className="size-3.5 animate-spin" />
                                        ) : (
                                            <Upload className="size-3.5" />
                                        )}
                                        {isPending('publish-yt') ? 'Sending…' : 'Send to YouTube…'}
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    {youtubeVideos.filter((v) => v.project_id === project.id).length > 0 && (
                        <div className="space-y-1.5 border-t border-line pt-2.5 text-[12px]">
                            {youtubeVideos
                                .filter((v) => v.project_id === project.id)
                                .map((v) => (
                                    <div key={v.id} className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <StatusChip status={v.publish_status} />
                                            <span className="text-ink-secondary">
                                                YouTube upload ({v.privacy_status})
                                            </span>
                                        </div>
                                        {v.url && (
                                            <a
                                                href={v.url}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="font-mono font-semibold text-forest hover:underline"
                                            >
                                                Watch on YouTube ↗
                                            </a>
                                        )}
                                    </div>
                                ))}
                        </div>
                    )}
                </div>
            )}

            {/* Proportional Storyboard Timeline Strip + License Coverage */}
            {shots.length > 0 && (
                <div className="space-y-2.5 rounded-xl border border-line bg-surface-subtle p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <span className="font-semibold text-ink">
                            Storyboard Timeline &amp; License Coverage:{' '}
                            <span className="font-mono tabular-nums">
                                {verifiedScenes.size} / {shots.length}
                            </span>{' '}
                            scenes verified ({coveragePct}%)
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[11px] tabular-nums text-muted">
                                Total {formatDurationCompact(totalDurationSec)}
                            </span>
                            {canReview && pendingAssetsCount > 0 && (
                                <button
                                    type="button"
                                    disabled={isPending('verify-all')}
                                    onClick={() => setShowVerifyAllConfirm(true)}
                                    className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-forest/30 bg-soft-forest px-2.5 py-1 text-[11px] font-semibold text-forest-dark hover:bg-forest hover:text-white disabled:opacity-60"
                                >
                                    {isPending('verify-all') ? (
                                        <Loader2 className="size-3 animate-spin" />
                                    ) : (
                                        <CheckCheck className="size-3.5" />
                                    )}
                                    Verify all pending ({pendingAssetsCount})
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Proportional clickable scene segments */}
                    <div
                        className="flex h-7 w-full gap-1 overflow-hidden rounded-lg bg-surface-muted p-1"
                        role="group"
                        aria-label="Scene timeline"
                    >
                        {shots.map((shot, idx) => {
                            const sceneNum = idx + 1;
                            const sceneAssets = assets.filter((a) => a.scene_number === sceneNum);
                            const isVerified = verifiedScenes.has(sceneNum);
                            const hasPending = !isVerified && sceneAssets.length > 0;
                            const weight = Math.max(1, shot.duration_seconds || 1);
                            const segTone = isVerified
                                ? 'bg-forest text-white hover:bg-forest-dark'
                                : hasPending
                                  ? 'bg-soft-amber text-amber ring-1 ring-amber/30 hover:bg-amber/20'
                                  : 'bg-surface text-ink-secondary ring-1 ring-line hover:ring-forest/50';
                            return (
                                <button
                                    key={sceneNum}
                                    type="button"
                                    style={{ flexGrow: weight }}
                                    title={`Scene ${sceneNum}: ${shot.section} (${shot.duration_seconds}s) — ${
                                        isVerified
                                            ? 'License verified'
                                            : hasPending
                                              ? 'Pending review'
                                              : 'No asset recorded'
                                    }`}
                                    onClick={() =>
                                        document
                                            .getElementById(`scene-card-${sceneNum}`)
                                            ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                                    }
                                    className={`flex min-w-[26px] items-center justify-center rounded px-1 font-mono text-[11px] font-semibold tabular-nums transition-colors ${segTone}`}
                                >
                                    S{sceneNum}
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
                        <span className="inline-flex items-center gap-1.5">
                            <span aria-hidden="true" className="size-2.5 rounded-xs bg-forest" />
                            Verified
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                            <span
                                aria-hidden="true"
                                className="size-2.5 rounded-xs bg-soft-amber ring-1 ring-amber/40"
                            />
                            Needs license check
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                            <span
                                aria-hidden="true"
                                className="size-2.5 rounded-xs bg-surface ring-1 ring-line-strong"
                            />
                            Missing asset
                        </span>
                    </div>
                </div>
            )}

            {project.qc_report?.checked_at && (
                <div
                    className={`rounded-xl border p-4 text-[13px] ${
                        project.qc_report.passed
                            ? 'border-forest/30 bg-soft-forest text-forest-dark'
                            : 'border-crimson/30 bg-soft-crimson text-crimson'
                    }`}
                >
                    <div className="flex items-center gap-2 font-bold">
                        {project.qc_report.passed ? (
                            <CheckCircle2 className="size-4" />
                        ) : (
                            <AlertTriangle className="size-4" />
                        )}
                        <span>
                            {project.qc_report.passed ? 'Preflight QC Passed' : 'Preflight QC Blocked'} ·{' '}
                            {formatDurationCompact(project.qc_report.total_duration_seconds)} total
                        </span>
                    </div>
                    {project.qc_report.blocking_reasons?.length > 0 && (
                        <ul className="mt-2 list-disc space-y-1 pl-5 text-[12px]">
                            {project.qc_report.blocking_reasons.map((r, i) => (
                                <li key={i}>{r}</li>
                            ))}
                        </ul>
                    )}
                    {project.qc_report.warnings?.length > 0 && (
                        <ul className="mt-2 list-disc space-y-1 pl-5 text-[12px] text-amber">
                            {project.qc_report.warnings.map((w, i) => (
                                <li key={i}>{w}</li>
                            ))}
                        </ul>
                    )}
                </div>
            )}

            {/* Visual Storyboard Scene Cards */}
            {shots.length > 0 && (
                <div className="space-y-3">
                    {shots.map((shot, idx) => {
                        const sceneNum = idx + 1;
                        const sceneAssets = assets.filter((a) => a.scene_number === sceneNum);
                        const safeSvg = sanitizeVisualSvg(shot.visual_svg);
                        const hasColabClip = Boolean(shot.visual_clip_path?.trim());
                        const bgTop = shot.visual_bg_top || '#134e4a';
                        const bgBottom = shot.visual_bg_bottom || '#0f172a';
                        const isComposerOpen = openSceneComposer === sceneNum;
                        const clipGenKey = `colab-clip-${sceneNum}`;

                        return (
                            <article
                                id={`scene-card-${sceneNum}`}
                                key={sceneNum}
                                className="rounded-xl border border-line bg-surface-subtle p-4"
                            >
                                <div className="grid gap-4 md:grid-cols-[200px_minmax(0,1fr)]">
                                    {/* Scene Visual Frame */}
                                    <div className="space-y-1.5">
                                        <div
                                            className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-line bg-ink"
                                            style={
                                                !hasColabClip && !safeSvg
                                                    ? {
                                                          background: `linear-gradient(155deg, ${bgTop}, ${bgBottom})`,
                                                      }
                                                    : undefined
                                            }
                                        >
                                            {hasColabClip ? (
                                                <video
                                                    key={shot.visual_clip_updated_at || shot.visual_clip_path}
                                                    src={`/video-projects/${project.id}/scenes/${sceneNum}/clip?v=${encodeURIComponent(shot.visual_clip_updated_at || '')}`}
                                                    muted
                                                    loop
                                                    autoPlay
                                                    playsInline
                                                    className="size-full object-cover"
                                                />
                                            ) : safeSvg ? (
                                                <div
                                                    aria-label={`AI visual storyboard for Scene ${sceneNum}`}
                                                    className="size-full [&>svg]:size-full [&>svg]:object-cover"
                                                    dangerouslySetInnerHTML={{ __html: safeSvg }}
                                                />
                                            ) : (
                                                <div className="flex flex-col items-center justify-center p-3 text-center text-white">
                                                    <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-white/80">
                                                        Scene {sceneNum}
                                                    </span>
                                                    {shot.on_screen_text?.[0] ? (
                                                        <span className="mt-1 line-clamp-2 text-[12px] font-bold leading-snug">
                                                            {shot.on_screen_text[0]}
                                                        </span>
                                                    ) : (
                                                        <span className="mt-1 text-[11px] text-white/75">
                                                            {formatAssetType(shot.suggested_asset_type)}
                                                        </span>
                                                    )}
                                                </div>
                                            )}
                                            <span className="absolute right-1.5 bottom-1.5 rounded bg-ink/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white tabular-nums">
                                                {shot.duration_seconds}s
                                            </span>
                                        </div>
                                        {shot.visual_summary && (
                                            <p className="line-clamp-2 text-[11px] text-muted">{shot.visual_summary}</p>
                                        )}
                                    </div>

                                    {/* Scene Metadata & Actions */}
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-start justify-between gap-2">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-semibold text-white tabular-nums">
                                                    Scene {sceneNum}
                                                </span>
                                                <span className="font-bold text-ink">{shot.section}</span>
                                                <span className="rounded bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
                                                    {formatAssetType(shot.suggested_asset_type)}
                                                </span>
                                                {hasColabClip && (
                                                    <span
                                                        title={shot.visual_clip_model || 'Google Colab GPU'}
                                                        className="rounded bg-soft-forest px-2 py-0.5 text-[11px] font-semibold text-forest-dark"
                                                    >
                                                        Colab clip ready
                                                    </span>
                                                )}
                                                {!hasColabClip && safeSvg && (
                                                    <span className="rounded bg-soft-forest px-2 py-0.5 text-[11px] font-semibold text-forest-dark">
                                                        AI art ready
                                                    </span>
                                                )}
                                            </div>

                                            <div className="flex flex-wrap items-center gap-1.5">
                                                {canEdit && colabVideoPlugin && (
                                                    <button
                                                        type="button"
                                                        disabled={isPending(clipGenKey)}
                                                        onClick={() =>
                                                            router.post(
                                                                `/video-projects/${project.id}/scenes/${sceneNum}/generate-clip`,
                                                                {
                                                                    plugin_id: colabVideoPlugin.id,
                                                                    format: renderFormat,
                                                                    tone: renderTone,
                                                                },
                                                                {
                                                                    preserveScroll: true,
                                                                    ...track(clipGenKey),
                                                                },
                                                            )
                                                        }
                                                        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-forest/30 bg-soft-forest px-2.5 py-1.5 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white disabled:opacity-60 max-sm:min-h-11"
                                                    >
                                                        {isPending(clipGenKey) ? (
                                                            <Loader2 className="size-3.5 animate-spin" />
                                                        ) : (
                                                            <Film className="size-3.5" />
                                                        )}
                                                        {isPending(clipGenKey)
                                                            ? 'Queueing…'
                                                            : hasColabClip
                                                              ? 'Regenerate clip'
                                                              : 'Generate clip'}
                                                    </button>
                                                )}
                                                {canEdit && assetsEditable && (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            isComposerOpen && !editingAsset
                                                                ? setOpenSceneComposer(null)
                                                                : openAddAssetForScene(
                                                                      sceneNum,
                                                                      shot.suggested_asset_type,
                                                                      shot.visual_brief,
                                                                  )
                                                        }
                                                        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12px] font-semibold text-forest hover:border-forest max-sm:min-h-11"
                                                    >
                                                        <Plus className="size-3.5" />
                                                        {isComposerOpen && !editingAsset ? 'Close form' : 'Add asset'}
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        <p className="mt-1.5 text-[13px] leading-relaxed text-ink-secondary">
                                            {shot.visual_brief}
                                        </p>
                                        <p className="mt-1 text-[12px] text-muted">
                                            Narration cue: &ldquo;{shot.narration_cue}&rdquo;
                                        </p>

                                        {shot.on_screen_text && shot.on_screen_text.length > 0 && (
                                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                                <span className="text-[11px] font-semibold text-muted">On-screen:</span>
                                                {shot.on_screen_text.map((line, lineIdx) => (
                                                    <span
                                                        key={lineIdx}
                                                        className="rounded-md border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink"
                                                    >
                                                        {line}
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {sceneAssets.length > 0 && (
                                    <div className="mt-3 space-y-2 border-t border-line pt-3">
                                        {sceneAssets.map((asset) => {
                                            const verifyKey = `verify-${asset.id}`;
                                            const rejectKey = `reject-${asset.id}`;
                                            const reopenKey = `reopen-${asset.id}`;
                                            return (
                                                <div
                                                    key={asset.id}
                                                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[12px]"
                                                >
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <StatusChip status={asset.license_status} />
                                                            <span className="font-semibold text-ink">
                                                                {asset.creator}
                                                            </span>
                                                            <span className="text-muted">
                                                                {formatAssetType(asset.asset_type)} ·{' '}
                                                                {asset.license_name}
                                                            </span>
                                                            {asset.license_expires_at && (
                                                                <span className="font-mono text-[11px] text-amber">
                                                                    Expires {asset.license_expires_at.slice(0, 10)}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <a
                                                            href={asset.source_url}
                                                            target="_blank"
                                                            rel="noreferrer"
                                                            className="mt-0.5 block truncate font-mono text-[11px] text-forest underline"
                                                        >
                                                            {asset.source_url}
                                                        </a>
                                                    </div>

                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        {canReview && asset.license_status !== 'verified' && (
                                                            <button
                                                                type="button"
                                                                disabled={isPending(verifyKey)}
                                                                onClick={() =>
                                                                    router.post(
                                                                        `/assets/${asset.id}/verify-license`,
                                                                        {},
                                                                        {
                                                                            preserveScroll: true,
                                                                            ...track(verifyKey),
                                                                        },
                                                                    )
                                                                }
                                                                className="inline-flex min-h-8 items-center gap-1 rounded-md border border-forest/30 bg-soft-forest px-2.5 py-1 text-[11px] font-semibold text-forest-dark hover:bg-forest hover:text-white disabled:opacity-60 max-sm:min-h-11"
                                                            >
                                                                {isPending(verifyKey) ? (
                                                                    <Loader2 className="size-3 animate-spin" />
                                                                ) : (
                                                                    <CheckCircle2 className="size-3" />
                                                                )}
                                                                Verify
                                                            </button>
                                                        )}
                                                        {canReview && asset.license_status !== 'rejected' && (
                                                            <button
                                                                type="button"
                                                                disabled={isPending(rejectKey)}
                                                                onClick={() =>
                                                                    router.post(
                                                                        `/assets/${asset.id}/reject-license`,
                                                                        {},
                                                                        {
                                                                            preserveScroll: true,
                                                                            ...track(rejectKey),
                                                                        },
                                                                    )
                                                                }
                                                                className="inline-flex min-h-8 items-center gap-1 rounded-md border border-crimson/30 bg-soft-crimson px-2.5 py-1 text-[11px] font-semibold text-crimson hover:bg-crimson hover:text-white disabled:opacity-60 max-sm:min-h-11"
                                                            >
                                                                {isPending(rejectKey) ? (
                                                                    <Loader2 className="size-3 animate-spin" />
                                                                ) : (
                                                                    <XCircle className="size-3" />
                                                                )}
                                                                Reject
                                                            </button>
                                                        )}
                                                        {canReview && asset.license_status !== 'needs_review' && (
                                                            <button
                                                                type="button"
                                                                disabled={isPending(reopenKey)}
                                                                onClick={() =>
                                                                    router.post(
                                                                        `/assets/${asset.id}/reopen-license`,
                                                                        {},
                                                                        {
                                                                            preserveScroll: true,
                                                                            ...track(reopenKey),
                                                                        },
                                                                    )
                                                                }
                                                                aria-label={`Reopen license review for ${asset.creator}`}
                                                                title="Reopen license review"
                                                                className="inline-flex size-8 items-center justify-center rounded-md border border-line text-muted hover:bg-surface-muted hover:text-ink disabled:opacity-60 max-sm:size-11"
                                                            >
                                                                {isPending(reopenKey) ? (
                                                                    <Loader2 className="size-3.5 animate-spin" />
                                                                ) : (
                                                                    <RotateCcw className="size-3.5" />
                                                                )}
                                                            </button>
                                                        )}
                                                        {canEdit && assetsEditable && (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => openEditAsset(asset)}
                                                                    aria-label={`Edit asset by ${asset.creator}`}
                                                                    title="Edit asset"
                                                                    className="inline-flex size-8 items-center justify-center rounded-md border border-line text-ink-secondary hover:bg-surface-muted hover:text-ink max-sm:size-11"
                                                                >
                                                                    <Pencil className="size-3.5" />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setDeleteAssetTarget(asset)}
                                                                    aria-label={`Delete asset by ${asset.creator}`}
                                                                    title="Delete asset"
                                                                    className="inline-flex size-8 items-center justify-center rounded-md border border-line text-crimson hover:bg-soft-crimson max-sm:size-11"
                                                                >
                                                                    <Trash2 className="size-3.5" />
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}

                                {canEdit && assetsEditable && isComposerOpen && renderInlineAssetComposer(sceneNum)}
                            </article>
                        );
                    })}
                </div>
            )}

            {/* Confirmation Dialogs */}
            <ConfirmDialog
                open={Boolean(deleteAssetTarget)}
                tone="danger"
                title="Delete asset license record?"
                description={
                    deleteAssetTarget
                        ? `This permanently removes the ${deleteAssetTarget.license_name} record by ${deleteAssetTarget.creator} from Scene ${deleteAssetTarget.scene_number} and may mark Preflight QC incomplete.`
                        : ''
                }
                confirmLabel={isPending('delete-asset') ? 'Deleting…' : 'Delete asset'}
                loading={isPending('delete-asset')}
                onCancel={() => setDeleteAssetTarget(null)}
                onConfirm={() => {
                    if (!deleteAssetTarget) return;
                    const id = deleteAssetTarget.id;
                    router.delete(`/assets/${id}`, {
                        preserveScroll: true,
                        ...track('delete-asset', {
                            onFinish: () => setDeleteAssetTarget(null),
                        }),
                    });
                }}
            />

            <ConfirmDialog
                open={showNewArtConfirm}
                tone="warning"
                title={
                    isColabRender
                        ? 'Regenerate Colab GPU video clips for all scenes?'
                        : 'Regenerate AI artwork for all scenes?'
                }
                description={
                    isColabRender
                        ? `This will regenerate all ${shots.length} scene clips on your Google Colab GPU and overwrite ${savedVisualsAny} saved clip(s).`
                        : `This will overwrite ${savedVisualsAny} saved scene illustration(s) and spend AI generation quota for all ${shots.length} scenes.`
                }
                confirmLabel={isPending('render-new-art') ? 'Queueing…' : 'Overwrite & regenerate'}
                loading={isPending('render-new-art')}
                onCancel={() => setShowNewArtConfirm(false)}
                onConfirm={() => {
                    router.post(
                        `/video-projects/${project.id}/render`,
                        {
                            plugin_id: renderPluginId || renderPlugins[0]?.id || null,
                            tts_plugin_id: ttsPlugins.length > 0 ? ttsPluginId : null,
                            provider_config_id: selectedProviderId || null,
                            format: renderFormat,
                            tone: renderTone,
                            regenerate_visuals: true,
                        },
                        {
                            preserveScroll: true,
                            ...track('render-new-art', {
                                onFinish: () => setShowNewArtConfirm(false),
                            }),
                        },
                    );
                }}
            />

            <ConfirmDialog
                open={showVerifyAllConfirm}
                tone="primary"
                title={`Verify all ${pendingAssetsCount} pending asset(s)?`}
                description="Confirm that you have checked the source URL, creator credit, and commercial reuse license for every pending asset in this project."
                confirmLabel={isPending('verify-all') ? 'Verifying…' : `Verify ${pendingAssetsCount} asset(s)`}
                loading={isPending('verify-all')}
                onCancel={() => setShowVerifyAllConfirm(false)}
                onConfirm={() => {
                    router.post(
                        `/video-projects/${project.id}/assets/verify-all`,
                        {},
                        {
                            preserveScroll: true,
                            ...track('verify-all', {
                                onFinish: () => setShowVerifyAllConfirm(false),
                            }),
                        },
                    );
                }}
            />

            <ConfirmDialog
                open={showPublishConfirm}
                tone={publishPrivacy === 'public' ? 'danger' : 'warning'}
                title={
                    publicBlockedByQc
                        ? 'Public publishing requires passing Preflight QC'
                        : `Send video to YouTube as ${publishPrivacy}?`
                }
                description={
                    publicBlockedByQc
                        ? 'This project has not passed Preflight QC yet. Run Preflight QC and verify all scene licenses before publishing publicly, or switch privacy to Private draft.'
                        : 'Review the channel, title, privacy level, and QC status below before dispatching the upload.'
                }
                details={
                    <div className="space-y-2 rounded-xl border border-line bg-surface-subtle p-3 text-[12px]">
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-muted">Channel</span>
                            <span className="font-semibold text-ink">
                                {youtubeBinding?.youtube_handle ||
                                    youtubeBinding?.youtube_channel_id ||
                                    'Linked channel'}
                            </span>
                        </div>
                        {topicTitle && (
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-muted">Video title</span>
                                <span className="max-w-[240px] truncate font-medium text-ink">{topicTitle}</span>
                            </div>
                        )}
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-muted">Visibility</span>
                            <span
                                className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold uppercase ${
                                    publishPrivacy === 'public'
                                        ? 'bg-soft-crimson text-crimson'
                                        : 'bg-surface-muted text-ink'
                                }`}
                            >
                                {publishPrivacy}
                            </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-muted">Preflight QC</span>
                            <StatusChip status={qcPassed ? 'qc_passed' : 'qc_failed'} />
                        </div>
                        {!qcPassed && publishPrivacy !== 'public' && (
                            <p className="rounded-lg border border-amber/30 bg-soft-amber px-2.5 py-1.5 text-[11px] text-amber">
                                QC has not passed yet. Proceeding will upload only as a {publishPrivacy} review draft.
                            </p>
                        )}
                    </div>
                }
                confirmLabel={
                    publicBlockedByQc
                        ? 'Blocked until QC passes'
                        : isPending('publish-yt')
                          ? 'Dispatching…'
                          : `Upload as ${publishPrivacy}`
                }
                confirmDisabled={publicBlockedByQc}
                loading={isPending('publish-yt')}
                onCancel={() => setShowPublishConfirm(false)}
                onConfirm={() => {
                    if (publicBlockedByQc) return;
                    router.post(
                        `/video-projects/${project.id}/publish-youtube`,
                        { privacy: publishPrivacy },
                        {
                            preserveScroll: true,
                            ...track('publish-yt', {
                                onFinish: () => setShowPublishConfirm(false),
                            }),
                        },
                    );
                }}
            />
        </section>
    );
}
