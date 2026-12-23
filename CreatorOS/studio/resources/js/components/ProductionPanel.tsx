import { router, useForm } from '@inertiajs/react';
import {
    AlertTriangle,
    CheckCircle2,
    Clapperboard,
    Download,
    Film,
    Plus,
    RotateCcw,
    Search,
    ShieldCheck,
    Trash2,
    Upload,
    XCircle,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { csrfHeaders } from '../lib/csrf';
import type {
    OpenAssetCandidate,
    PublicPlugin,
    PublicYouTubeBinding,
    Script,
    VideoProject,
    YouTubePrivacy,
    YouTubeVideo,
} from '../types/creatoros';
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
}

export function ProductionPanel({
    approvedScript,
    project,
    selectedProviderId,
    plugins,
    youtubeBinding,
    youtubeVideos,
    canEdit,
    canReview,
}: ProductionPanelProps) {
    const [activeSceneBanner, setActiveSceneBanner] = useState<number | null>(null);
    const renderPlugins = plugins.filter((p) => p.category === 'video_renderer' && p.is_enabled);
    const ttsPlugins = plugins.filter((p) => p.category === 'tts_voice' && p.is_enabled);
    const defaultTtsPlugin = ttsPlugins.find((p) => p.is_default) ?? ttsPlugins[0];
    const [renderPluginId, setRenderPluginId] = useState<string>(renderPlugins[0]?.id ?? '');
    const [ttsPluginId, setTtsPluginId] = useState<string>(defaultTtsPlugin?.id ?? 'builtin');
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
                        <h3 className="text-[15px] font-bold text-ink">Phase 2 · Production Handoff</h3>
                        <p className="text-[13px] text-muted">
                            Script approved. Initialize a production project to generate a scene shot plan and verify
                            media licenses.
                        </p>
                    </div>
                    {canEdit && (
                        <button
                            type="button"
                            onClick={() =>
                                router.post(
                                    `/scripts/${approvedScript.id}/production-project`,
                                    {},
                                    { preserveScroll: true },
                                )
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark"
                        >
                            <Clapperboard className="size-4" />
                            Start production project
                        </button>
                    )}
                </div>
            </section>
        );
    }

    const shots = project.shot_plan ?? [];
    const assets = project.assets ?? [];
    const verifiedScenes = new Set(assets.filter((a) => a.license_status === 'verified').map((a) => a.scene_number));
    const coveragePct = shots.length > 0 ? Math.round((verifiedScenes.size / shots.length) * 100) : 0;

    const savedVisualsMatching = shots.filter(
        (s) => Boolean(s.visual_svg?.trim()) && s.visual_format === renderFormat && s.visual_tone === renderTone,
    ).length;
    const savedVisualsAny = shots.filter((s) => Boolean(s.visual_svg?.trim())).length;
    const nextPendingScene =
        shots.findIndex(
            (s) => !s.visual_svg?.trim() || s.visual_format !== renderFormat || s.visual_tone !== renderTone,
        ) + 1;
    const isResumable = savedVisualsMatching > 0 && savedVisualsMatching < shots.length;
    const allVisualsSaved = shots.length > 0 && savedVisualsMatching === shots.length;
    const hasMismatchedSaved = savedVisualsAny > 0 && savedVisualsMatching === 0;
    const savedPct = shots.length > 0 ? Math.round((savedVisualsMatching / shots.length) * 100) : 0;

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

    function handleAddAsset(e: FormEvent) {
        e.preventDefault();
        if (!project) return;
        assetForm.transform((data) => ({
            ...data,
            license_expires_at: data.license_expires_at.trim() === '' ? null : data.license_expires_at.trim(),
        }));
        assetForm.post(`/video-projects/${project.id}/assets`, {
            preserveScroll: true,
            onSuccess: () => {
                assetForm.setData({
                    scene_number: assetForm.data.scene_number,
                    asset_type: assetForm.data.asset_type,
                    source_url: '',
                    creator: '',
                    license_name: '',
                    attribution: '',
                    license_expires_at: '',
                    notes: '',
                });
                setActiveSceneBanner(null);
            },
        });
    }

    return (
        <section className="space-y-4 rounded-2xl border border-line bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[15px] font-bold text-ink">Phase 2 · Production Handoff</h3>
                    <StatusChip status={project.status} />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {shots.length === 0 && canEdit && (
                        <button
                            type="button"
                            onClick={() =>
                                router.post(
                                    `/video-projects/${project.id}/plan`,
                                    { provider_config_id: selectedProviderId || null },
                                    { preserveScroll: true },
                                )
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg bg-forest px-3.5 py-2 text-[12px] font-semibold text-white hover:bg-forest-dark"
                        >
                            <Clapperboard className="size-3.5" />
                            Generate shot plan
                        </button>
                    )}

                    {shots.length > 0 && canReview && (
                        <button
                            type="button"
                            onClick={() =>
                                router.post(`/video-projects/${project.id}/qc`, {}, { preserveScroll: true })
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg border border-forest/30 bg-soft-forest px-3 py-1.5 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white"
                        >
                            <ShieldCheck className="size-3.5" />
                            Run preflight QC
                        </button>
                    )}

                    <a
                        href={`/video-projects/${project.id}/manifest?format=csv`}
                        className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle"
                    >
                        <Download className="size-3.5" />
                        Manifest .csv
                    </a>
                    <a
                        href={`/video-projects/${project.id}/manifest?format=json`}
                        className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle"
                    >
                        .json
                    </a>
                </div>
            </div>

            {/* Open-Source Video Rendering (HyperFrames / Brag / FFmpeg) */}
            {shots.length > 0 && (
                <div className="space-y-3 rounded-xl border border-line bg-surface-subtle p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <Film className="size-4 text-forest" />
                            <h4 className="text-[13px] font-bold text-ink">
                                Open-Source Render Engine (HyperFrames / Brag)
                            </h4>
                        </div>
                        {project.output_path && (
                            <a
                                href={`/video-projects/${project.id}/media`}
                                className="inline-flex items-center gap-1 rounded-lg border border-forest/30 bg-soft-forest px-2.5 py-1 text-[11px] font-semibold text-forest-dark hover:bg-forest hover:text-white"
                            >
                                <Download className="size-3" />
                                Download .mp4
                            </a>
                        )}
                    </div>

                    {canEdit && (
                        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
                            {renderPlugins.length > 0 ? (
                                <>
                                    <select
                                        aria-label="Render plugin"
                                        value={renderPluginId || renderPlugins[0]?.id || ''}
                                        onChange={(e) => setRenderPluginId(e.target.value)}
                                        className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-2 text-[12px] sm:w-auto sm:py-1.5"
                                    >
                                        {renderPlugins.map((p) => (
                                            <option key={p.id} value={p.id}>
                                                {p.name}
                                            </option>
                                        ))}
                                    </select>
                                    <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                                        <select
                                            aria-label="Aspect format"
                                            value={renderFormat}
                                            onChange={(e) =>
                                                setRenderFormat(e.target.value as 'landscape' | 'vertical' | 'square')
                                            }
                                            className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-2 text-[12px] sm:w-auto sm:py-1.5"
                                        >
                                            <option value="landscape">16:9 Landscape</option>
                                            <option value="vertical">9:16 Shorts</option>
                                            <option value="square">1:1 Square</option>
                                        </select>
                                        <select
                                            aria-label="Brag tone"
                                            value={renderTone}
                                            onChange={(e) => setRenderTone(e.target.value)}
                                            className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-2 text-[12px] sm:w-auto sm:py-1.5"
                                        >
                                            <option value="cartoon">Style: Cartoon Story</option>
                                            <option value="polished">Tone: Polished</option>
                                            <option value="cinematic">Tone: Cinematic</option>
                                            <option value="chaotic">Tone: Chaotic</option>
                                            <option value="default">Tone: Minimal</option>
                                        </select>
                                    </div>
                                    {ttsPlugins.length > 0 && (
                                        <select
                                            aria-label="Voice / TTS plugin"
                                            value={ttsPluginId}
                                            onChange={(e) => setTtsPluginId(e.target.value)}
                                            className="w-full rounded-lg border border-line-strong bg-surface px-2.5 py-2 text-[12px] sm:w-auto sm:py-1.5"
                                        >
                                            {ttsPlugins.map((p) => (
                                                <option key={p.id} value={p.id}>
                                                    Voice: {p.name}
                                                </option>
                                            ))}
                                            <option value="builtin">Voice: Built-in Edge TTS</option>
                                        </select>
                                    )}
                                    <button
                                        type="button"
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
                                                { preserveScroll: true },
                                            )
                                        }
                                        className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-forest px-3.5 py-2 text-[12px] font-semibold text-white hover:bg-forest-dark sm:min-h-0 sm:w-auto sm:py-1.5"
                                    >
                                        <Film className="size-3.5" />
                                        {isResumable
                                            ? `Continue Render (${savedVisualsMatching}/${shots.length} saved)`
                                            : project.output_path
                                              ? 'Re-render MP4'
                                              : 'Render Draft MP4'}
                                    </button>
                                    {(project.output_path || savedVisualsAny > 0) && (
                                        <button
                                            type="button"
                                            title="Ask the AI Visual Art Director to draw brand-new custom characters, props, and diagrams for every scene"
                                            onClick={() =>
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
                                                    { preserveScroll: true },
                                                )
                                            }
                                            className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-forest/30 bg-soft-forest px-3 py-2 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white sm:min-h-0 sm:w-auto sm:py-1.5"
                                        >
                                            New AI Art
                                        </button>
                                    )}
                                </>
                            ) : (
                                <p className="text-[12px] text-muted">
                                    Install <strong>HyperFrames / Brag Renderer</strong> in <strong>Plugins</strong> to
                                    render MP4 videos directly from shot plans.
                                </p>
                            )}
                        </div>
                    )}

                    {isResumable && (
                        <div className="space-y-1.5 rounded-lg border border-forest/25 bg-soft-forest/60 px-3 py-2 text-[12px] text-forest-dark">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold">
                                    Saved AI scene art checkpoint:{' '}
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
                            <p className="text-[11px] opacity-90">
                                Progress is saved automatically after every batch. Click{' '}
                                <strong>Continue Render</strong> later (or switch AI provider) to resume from Scene{' '}
                                {nextPendingScene} without regenerating completed scenes.
                            </p>
                        </div>
                    )}

                    {allVisualsSaved && !project.output_path && (
                        <div className="rounded-lg border border-forest/25 bg-soft-forest/60 px-3 py-2 text-[12px] text-forest-dark">
                            All{' '}
                            <span className="font-mono font-semibold tabular-nums">
                                {savedVisualsMatching} / {shots.length}
                            </span>{' '}
                            AI scenes are saved. Click <strong>Render Draft MP4</strong> to finish rendering the video
                            without using additional AI quota.
                        </div>
                    )}

                    {hasMismatchedSaved && firstSavedVisual && (
                        <div className="rounded-lg border border-amber/30 bg-amber/10 px-3 py-2 text-[11px] text-ink-secondary">
                            <span className="font-semibold text-ink">
                                {savedVisualsAny} / {shots.length} AI scenes saved
                            </span>{' '}
                            for{' '}
                            <span className="font-mono">
                                {firstSavedVisual.visual_format} · {firstSavedVisual.visual_tone}
                            </span>
                            . Switch back to those settings to resume from your saved checkpoint, or click Render to
                            generate fresh art for the new selection.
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
                            <p className="text-[11px] text-muted">
                                Rendered with AI-generated scene characters, props &amp; diagrams at 24fps in Chromium,
                                neural voiceover, synced word-by-word captions, ambient music bed, and -14 LUFS mastering.
                            </p>
                        </div>
                    )}

                    {/* YouTube Draft Publish via n8n */}
                    {canEdit && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                            <div className="flex items-center gap-2 text-[12px]">
                                <Upload className="size-3.5 text-rose" />
                                <span className="font-semibold text-ink">YouTube Publish (via n8n)</span>
                                {!youtubeBinding?.n8n_publish_webhook_url && (
                                    <span className="text-muted">Configure n8n webhook under Channels first</span>
                                )}
                            </div>
                            {youtubeBinding?.n8n_publish_webhook_url && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <select
                                        aria-label="YouTube privacy"
                                        value={publishPrivacy}
                                        onChange={(e) => setPublishPrivacy(e.target.value as YouTubePrivacy)}
                                        className="rounded-lg border border-line-strong bg-surface px-2.5 py-1 text-[12px]"
                                    >
                                        <option value="private">Private draft</option>
                                        <option value="unlisted">Unlisted</option>
                                        <option value="public">Public</option>
                                    </select>
                                    <button
                                        type="button"
                                        disabled={project.status !== 'qc_passed' && project.status !== 'draft_rendered'}
                                        onClick={() =>
                                            router.post(
                                                `/video-projects/${project.id}/publish-youtube`,
                                                { privacy: publishPrivacy },
                                                { preserveScroll: true },
                                            )
                                        }
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-ink-secondary disabled:opacity-50"
                                    >
                                        <Upload className="size-3.5" />
                                        Send to YouTube
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    {youtubeVideos.filter((v) => v.project_id === project.id).length > 0 && (
                        <div className="space-y-1 border-t border-line pt-2 text-[12px]">
                            {youtubeVideos
                                .filter((v) => v.project_id === project.id)
                                .map((v) => (
                                    <div key={v.id} className="flex items-center justify-between">
                                        <span>
                                            YouTube upload ({v.privacy_status}):{' '}
                                            <span className="font-mono font-semibold">{v.publish_status}</span>
                                        </span>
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

            {shots.length > 0 && (
                <div className="rounded-xl border border-line bg-surface-subtle p-3.5">
                    <div className="mb-1.5 flex items-center justify-between text-[12px]">
                        <span className="font-semibold text-ink">
                            Scene license coverage:{' '}
                            <span className="font-mono tabular-nums">
                                {verifiedScenes.size} / {shots.length}
                            </span>{' '}
                            scenes verified
                        </span>
                        <span className="font-mono tabular-nums text-muted">{coveragePct}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                        <div
                            className="h-full rounded-full bg-forest transition-all duration-300"
                            style={{ width: `${coveragePct}%` }}
                        />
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
                            {project.qc_report.total_duration_seconds}s total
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

            {shots.length > 0 && (
                <div className="space-y-3">
                    {shots.map((shot, idx) => {
                        const sceneNum = idx + 1;
                        const sceneAssets = assets.filter((a) => a.scene_number === sceneNum);
                        return (
                            <article key={sceneNum} className="rounded-xl border border-line bg-surface-subtle p-4">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-medium text-white tabular-nums">
                                                Scene {sceneNum}
                                            </span>
                                            <span className="font-bold text-ink">{shot.section}</span>
                                            <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-muted">
                                                {shot.suggested_asset_type} · {shot.duration_seconds}s
                                            </span>
                                        </div>
                                        <p className="mt-1.5 text-[13px] text-ink-secondary">{shot.visual_brief}</p>
                                        <p className="mt-1 text-[12px] text-muted">
                                            Cue: &ldquo;{shot.narration_cue}&rdquo;
                                        </p>
                                        {shot.visual_svg && (
                                            <p className="mt-1.5 rounded-lg border border-forest/20 bg-soft-forest/50 px-2.5 py-1 text-[11px] text-forest-dark">
                                                <span className="font-semibold">AI scene art</span>
                                                {shot.visual_model ? (
                                                    <span className="font-mono text-[10px] opacity-75">
                                                        {' '}
                                                        ({shot.visual_model})
                                                    </span>
                                                ) : null}
                                                {shot.visual_summary ? `: ${shot.visual_summary}` : ' ready'}
                                            </p>
                                        )}
                                    </div>

                                    {canEdit && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                assetForm.setData('scene_number', sceneNum);
                                                setActiveSceneBanner(sceneNum);
                                            }}
                                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12px] font-medium text-forest hover:border-forest"
                                        >
                                            <Plus className="size-3.5" />
                                            Add asset for Scene {sceneNum}
                                        </button>
                                    )}
                                </div>

                                {sceneAssets.length > 0 && (
                                    <div className="mt-3 space-y-2 border-t border-line pt-3">
                                        {sceneAssets.map((asset) => (
                                            <div
                                                key={asset.id}
                                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[12px]"
                                            >
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <StatusChip status={asset.license_status} />
                                                        <span className="font-semibold text-ink">{asset.creator}</span>
                                                        <span className="font-mono text-muted">
                                                            {asset.license_name}
                                                        </span>
                                                        {asset.license_expires_at && (
                                                            <span className="font-mono text-[11px] text-amber">
                                                                Expires {asset.license_expires_at}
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

                                                <div className="flex items-center gap-1.5">
                                                    {canReview && asset.license_status !== 'verified' && (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                router.post(
                                                                    `/assets/${asset.id}/verify-license`,
                                                                    {},
                                                                    { preserveScroll: true },
                                                                )
                                                            }
                                                            className="inline-flex items-center gap-1 rounded border border-forest/30 bg-soft-forest px-2 py-1 text-[11px] font-semibold text-forest-dark"
                                                        >
                                                            <CheckCircle2 className="size-3" />
                                                            Verify
                                                        </button>
                                                    )}
                                                    {canReview && asset.license_status !== 'rejected' && (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                router.post(
                                                                    `/assets/${asset.id}/reject-license`,
                                                                    {},
                                                                    { preserveScroll: true },
                                                                )
                                                            }
                                                            className="inline-flex items-center gap-1 rounded border border-crimson/30 bg-soft-crimson px-2 py-1 text-[11px] font-semibold text-crimson"
                                                        >
                                                            <XCircle className="size-3" />
                                                            Reject
                                                        </button>
                                                    )}
                                                    {canReview && asset.license_status !== 'needs_review' && (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                router.post(
                                                                    `/assets/${asset.id}/reopen-license`,
                                                                    {},
                                                                    { preserveScroll: true },
                                                                )
                                                            }
                                                            title="Reopen license review"
                                                            className="rounded border border-line p-1 text-muted hover:text-ink"
                                                        >
                                                            <RotateCcw className="size-3" />
                                                        </button>
                                                    )}
                                                    {canEdit && (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                router.delete(`/assets/${asset.id}`, {
                                                                    preserveScroll: true,
                                                                })
                                                            }
                                                            aria-label="Delete asset"
                                                            className="rounded border border-line p-1 text-crimson hover:bg-soft-crimson"
                                                        >
                                                            <Trash2 className="size-3" />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </article>
                        );
                    })}
                </div>
            )}

            {shots.length > 0 && canEdit && (
                <form
                    onSubmit={handleAddAsset}
                    className="space-y-3 rounded-xl border border-line bg-surface-subtle p-4"
                >
                    <div className="flex items-center justify-between">
                        <h4 className="text-[13px] font-bold text-ink">
                            Record licensed asset source {activeSceneBanner ? `for Scene ${activeSceneBanner}` : ''}
                        </h4>
                        <span className="font-mono text-[11px] text-muted">SSRF-guarded public http/https only</span>
                    </div>

                    {/* Open-Source Wikimedia / Pexels Asset Lookup */}
                    <div className="rounded-lg border border-line bg-surface p-2.5">
                        <div className="flex flex-wrap gap-2">
                            <input
                                type="text"
                                value={assetQuery}
                                onChange={(e) => setAssetQuery(e.target.value)}
                                placeholder="Search open-license footage/images (Wikimedia Commons / Pexels)…"
                                className="min-w-0 flex-1 rounded-lg border border-line-strong px-2.5 py-1.5 text-[12px]"
                            />
                            <button
                                type="button"
                                disabled={assetSearching}
                                onClick={() => void searchOpenAssets()}
                                className="inline-flex items-center gap-1 rounded-lg border border-forest/30 bg-soft-forest px-3 py-1.5 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white disabled:opacity-50"
                            >
                                <Search className="size-3.5" />
                                {assetSearching ? 'Searching…' : 'Find Open Assets'}
                            </button>
                        </div>
                        {assetSearchErr && <p className="mt-1 text-[11px] text-crimson">{assetSearchErr}</p>}
                        {assetResults.length > 0 && (
                            <div className="mt-2 grid max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
                                {assetResults.map((cand, i) => (
                                    <button
                                        key={i}
                                        type="button"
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
                                        className="rounded-lg border border-line bg-surface-subtle p-2 text-left text-[11px] hover:border-forest"
                                    >
                                        <p className="truncate font-semibold text-ink">{cand.title}</p>
                                        <p className="truncate text-muted">
                                            {cand.source} · {cand.license_name}
                                        </p>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                        <div>
                            <label
                                htmlFor="asset-scene"
                                className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                            >
                                Scene #
                            </label>
                            <input
                                id="asset-scene"
                                type="number"
                                min={1}
                                max={shots.length}
                                required
                                value={assetForm.data.scene_number}
                                onChange={(e) => assetForm.setData('scene_number', Number(e.target.value))}
                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 font-mono text-[13px]"
                            />
                        </div>
                        <div>
                            <label
                                htmlFor="asset-type"
                                className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                            >
                                Asset type
                            </label>
                            <select
                                id="asset-type"
                                value={assetForm.data.asset_type}
                                onChange={(e) => assetForm.setData('asset_type', e.target.value)}
                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[13px]"
                            >
                                <option value="video">video</option>
                                <option value="image">image</option>
                                <option value="animation">animation</option>
                                <option value="graphic">graphic</option>
                                <option value="screen_recording">screen_recording</option>
                                <option value="audio">audio</option>
                                <option value="music">music</option>
                                <option value="other">other</option>
                            </select>
                        </div>
                        <div>
                            <label
                                htmlFor="asset-expires"
                                className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                            >
                                License expiry (optional)
                            </label>
                            <input
                                id="asset-expires"
                                type="date"
                                value={assetForm.data.license_expires_at}
                                onChange={(e) => assetForm.setData('license_expires_at', e.target.value)}
                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 font-mono text-[13px]"
                            />
                        </div>
                    </div>

                    <div>
                        <label htmlFor="asset-url" className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                            Source URL
                        </label>
                        <input
                            id="asset-url"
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
                                htmlFor="asset-creator"
                                className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                            >
                                Creator / Studio
                            </label>
                            <input
                                id="asset-creator"
                                required
                                value={assetForm.data.creator}
                                onChange={(e) => assetForm.setData('creator', e.target.value)}
                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[13px]"
                            />
                        </div>
                        <div>
                            <label
                                htmlFor="asset-license"
                                className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                            >
                                License name
                            </label>
                            <input
                                id="asset-license"
                                required
                                value={assetForm.data.license_name}
                                onChange={(e) => assetForm.setData('license_name', e.target.value)}
                                placeholder="CC BY 4.0 / Pexels License"
                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[13px]"
                            />
                        </div>
                        <div>
                            <label
                                htmlFor="asset-attr"
                                className="mb-1 block text-[11px] font-semibold text-ink-secondary"
                            >
                                Attribution text
                            </label>
                            <input
                                id="asset-attr"
                                value={assetForm.data.attribution}
                                onChange={(e) => assetForm.setData('attribution', e.target.value)}
                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[13px]"
                            />
                        </div>
                    </div>

                    <button
                        type="submit"
                        disabled={assetForm.processing}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                    >
                        <Plus className="size-3.5" />
                        {assetForm.processing ? 'Recording…' : 'Record asset source'}
                    </button>
                </form>
            )}
        </section>
    );
}
