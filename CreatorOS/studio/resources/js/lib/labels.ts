import type { CreatorJob, PluginCategory, PluginDriver } from '../types/creatoros';

const JOB_TYPE_LABELS: Record<string, string> = {
    topic_generate: 'Generate topic ideas',
    generate_topics: 'Generate topic ideas',
    topic_research: 'Web research',
    research_topic: 'Web research',
    script_create: 'Draft script',
    draft_script: 'Draft script',
    script_revise: 'Revise script',
    production_plan: 'Generate shot plan',
    video_render: 'Render draft video',
    render_video: 'Render draft video',
    plugin_render: 'Render draft video',
    colab_scene_clip: 'Generate Colab GPU scene clip',
    youtube_publish: 'Publish to YouTube',
    youtube_sync: 'Sync YouTube analytics',
    youtube_research_ingest: 'Import YouTube transcript',
};

const JOB_COMPLETION_LABELS: Record<string, string> = {
    topic_generate: 'New topic ideas are ready.',
    generate_topics: 'New topic ideas are ready.',
    topic_research: 'Research brief and citations are ready.',
    research_topic: 'Research brief and citations are ready.',
    script_create: 'Script draft is ready for review.',
    draft_script: 'Script draft is ready for review.',
    script_revise: 'Revised script version is ready.',
    production_plan: 'Scene-by-scene shot plan is ready.',
    video_render: 'Draft MP4 video finished rendering.',
    render_video: 'Draft MP4 video finished rendering.',
    plugin_render: 'Draft MP4 video finished rendering.',
    colab_scene_clip: 'Colab GPU scene clip is ready.',
    youtube_publish: 'Video upload sent to YouTube.',
    youtube_sync: 'YouTube channel analytics synced.',
    youtube_research_ingest: 'YouTube transcript imported into Research.',
};

const ASSET_TYPE_LABELS: Record<string, string> = {
    video: 'Video clip',
    image: 'Still image',
    animation: 'Motion graphic',
    graphic: 'Graphic / diagram',
    screen_recording: 'Screen recording',
    audio: 'Sound effect / audio',
    music: 'Music track',
    other: 'Other media',
};

const PLUGIN_DRIVER_LABELS: Record<PluginDriver, string> = {
    hyperframes_brag: 'HyperFrames Studio',
    yt_dlp: 'YouTube Transcripts',
    ffmpeg: 'FFmpeg Packager',
    open_assets: 'Open Media Search',
    elevenlabs: 'ElevenLabs Voice',
    colab_video: 'Colab GPU Video',
    http_webhook: 'Custom Webhook',
};

const PLUGIN_CATEGORY_LABELS: Record<PluginCategory, string> = {
    video_renderer: 'Video Renderer',
    research_enrichment: 'Research Enrichment',
    asset_sourcing: 'Asset Sourcing',
    tts_voice: 'Voice / Narration',
    post_publish: 'Post-Publish',
};

const CAPABILITY_LABELS: Record<string, string> = {
    render_mp4: 'MP4 Video Render',
    ai_visuals: 'AI Scene Artwork',
    captions: 'Word Captions',
    tts: 'Voiceover',
    youtube_transcript: 'YouTube Transcripts',
    channel_stats: 'Channel Stats',
    stock_search: 'Stock Media Search',
    wikimedia: 'Wikimedia Commons',
    pexels: 'Pexels Library',
    audio_mastering: 'Loudness Mastering',
    webhook: 'Custom Automation',
    colab_gpu: 'Colab Cloud GPU',
    hunyuan_video: 'HunyuanVideo / Diffusers',
    text_to_video: 'Text-to-Video',
    scene_checkpointing: 'Resume Checkpoints',
    captions_and_tts: 'Voiceover + Captions',
};

export function formatJobType(jobType: string): string {
    return JOB_TYPE_LABELS[jobType] ?? jobType.replaceAll('_', ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

export function formatJobCompletionMessage(job: Pick<CreatorJob, 'job_type' | 'status' | 'error_message'>): string {
    if (job.status === 'failed') {
        return job.error_message || `${formatJobType(job.job_type)} failed.`;
    }
    if (job.status === 'cancelled') {
        return `${formatJobType(job.job_type)} was cancelled.`;
    }
    return JOB_COMPLETION_LABELS[job.job_type] ?? `${formatJobType(job.job_type)} completed.`;
}

export function formatAssetType(assetType: string): string {
    return ASSET_TYPE_LABELS[assetType] ?? assetType.replaceAll('_', ' ');
}

export function formatPluginDriver(driver: string): string {
    return (PLUGIN_DRIVER_LABELS as Record<string, string>)[driver] ?? driver.replaceAll('_', ' ');
}

export function formatPluginCategory(category: PluginCategory): string {
    return PLUGIN_CATEGORY_LABELS[category] ?? category;
}

export function formatCapability(capability: string): string {
    return CAPABILITY_LABELS[capability] ?? capability.replaceAll('_', ' ');
}

export function formatRelativeTime(iso: string | null | undefined): string {
    if (!iso) return 'Never';
    const ts = Date.parse(iso);
    if (Number.isNaN(ts)) return iso;
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    if (diffDays < 30) return `${diffDays}d ago`;
    return new Date(ts).toLocaleDateString();
}

export function formatDurationCompact(totalSeconds: number): string {
    const sec = Math.max(0, Math.round(totalSeconds));
    const minutes = Math.floor(sec / 60);
    const rem = sec % 60;
    if (minutes === 0) return `${rem}s`;
    return `${minutes}m ${String(rem).padStart(2, '0')}s`;
}

export function estimateSpokenStats(text: string, wordsPerMinute = 150): { words: number; seconds: number } {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const seconds = words > 0 ? Math.max(1, Math.round((words / wordsPerMinute) * 60)) : 0;
    return { words, seconds };
}

export function sanitizeVisualSvg(rawSvg: string | undefined | null): string | null {
    if (!rawSvg) return null;
    const trimmed = rawSvg.trim();
    if (!trimmed.toLowerCase().includes('<svg')) return null;

    // Strip dangerous elements and event/script payloads so preview renders strictly as static vector artwork.
    const cleaned = trimmed
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
        .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
        .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/(?:href|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '');

    if (!/^<svg[\s>]/i.test(cleaned)) {
        const startIdx = cleaned.search(/<svg[\s>]/i);
        if (startIdx === -1) return null;
        return cleaned.slice(startIdx);
    }
    return cleaned;
}

export function formatRoleLabel(role: string): string {
    if (role === 'admin') return 'Admin';
    if (role === 'editor') return 'Editor';
    if (role === 'reviewer') return 'Reviewer';
    return role;
}
