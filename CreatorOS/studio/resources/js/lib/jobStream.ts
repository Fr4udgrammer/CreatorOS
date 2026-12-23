import type { CreatorJob } from '../types/creatoros';
import { formatJobCompletionMessage } from './labels';

export interface JobCompletionNotice {
    id: string;
    jobType: string;
    entityType: string;
    entityId: string;
    status: 'succeeded' | 'failed' | 'cancelled';
    message: string;
    openProviders: boolean;
}

export interface JobStreamSnapshot {
    job: CreatorJob | null;
    elapsedSec: number;
    completion: JobCompletionNotice | null;
}

type Listener = () => void;

const listeners = new Set<Listener>();
const completedJobIds = new Set<string>();

let activeJobId: string | null = null;
let currentJob: CreatorJob | null = null;
let elapsedSec = 0;
let completion: JobCompletionNotice | null = null;
let eventSource: EventSource | null = null;
let tickerId: number | null = null;
let reconnectTimerId: number | null = null;
let visibilityBound = false;

let snapshot: JobStreamSnapshot = {
    job: null,
    elapsedSec: 0,
    completion: null,
};

function isTerminal(status: CreatorJob['status']): boolean {
    return status === 'succeeded' || status === 'failed' || status === 'cancelled';
}

function computeElapsedSeconds(job: CreatorJob | null): number {
    if (!job) return 0;
    const anchor = job.created_at || job.started_at;
    if (!anchor) return 0;
    const parsed = Date.parse(anchor);
    if (Number.isNaN(parsed)) return 0;
    return Math.max(0, Math.floor((Date.now() - parsed) / 1000));
}

function emit(): void {
    snapshot = {
        job: currentJob,
        elapsedSec,
        completion,
    };
    for (const listener of listeners) {
        listener();
    }
}

function clearTimers(): void {
    if (tickerId !== null && typeof window !== 'undefined') {
        window.clearInterval(tickerId);
        tickerId = null;
    }
    if (reconnectTimerId !== null && typeof window !== 'undefined') {
        window.clearTimeout(reconnectTimerId);
        reconnectTimerId = null;
    }
}

function closeStream(): void {
    if (eventSource) {
        eventSource.close();
        eventSource = null;
    }
    clearTimers();
}

function ensureVisibilityListener(): void {
    if (visibilityBound || typeof document === 'undefined') return;
    visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (!activeJobId) return;
        if (currentJob) {
            const nextElapsed = computeElapsedSeconds(currentJob);
            if (nextElapsed !== elapsedSec) {
                elapsedSec = nextElapsed;
                emit();
            }
        }
        if (!eventSource || eventSource.readyState === EventSource.CLOSED) {
            openStream(activeJobId);
        }
    });
}

function startTicker(): void {
    if (typeof window === 'undefined' || tickerId !== null) return;
    tickerId = window.setInterval(() => {
        if (!activeJobId) return;
        const nextElapsed = currentJob ? computeElapsedSeconds(currentJob) : elapsedSec + 1;
        if (nextElapsed !== elapsedSec) {
            elapsedSec = nextElapsed;
            emit();
        }
    }, 1000);
}

function openStream(jobId: string): void {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    if (eventSource) {
        eventSource.close();
        eventSource = null;
    }
    if (reconnectTimerId !== null) {
        window.clearTimeout(reconnectTimerId);
        reconnectTimerId = null;
    }

    ensureVisibilityListener();
    startTicker();

    const es = new EventSource(`/jobs/${jobId}/stream`);
    eventSource = es;

    es.addEventListener('job', (event) => {
        if (activeJobId !== jobId) return;
        try {
            const job: CreatorJob = JSON.parse((event as MessageEvent).data);
            currentJob = job;
            elapsedSec = computeElapsedSeconds(job);

            if (isTerminal(job.status)) {
                completedJobIds.add(job.id);
                closeStream();
                activeJobId = null;
                currentJob = null;
                elapsedSec = 0;

                const message = formatJobCompletionMessage(job);
                if (job.status === 'succeeded') {
                    completion = {
                        id: job.id,
                        jobType: job.job_type,
                        entityType: job.entity_type,
                        entityId: job.entity_id,
                        status: 'succeeded',
                        message,
                        openProviders: false,
                    };
                } else if (job.status === 'failed') {
                    completion = {
                        id: job.id,
                        jobType: job.job_type,
                        entityType: job.entity_type,
                        entityId: job.entity_id,
                        status: 'failed',
                        message,
                        openProviders: /quota|rate limit|api key|provider|ai keys/i.test(message),
                    };
                } else {
                    completion = {
                        id: job.id,
                        jobType: job.job_type,
                        entityType: job.entity_type,
                        entityId: job.entity_id,
                        status: 'cancelled',
                        message,
                        openProviders: false,
                    };
                }
            }
            emit();
        } catch {
            // Ignore malformed keepalive frames
        }
    });

    es.onerror = () => {
        if (activeJobId !== jobId) return;
        // Let native EventSource auto-reconnect when CONNECTING.
        // Only manually schedule reconnect if the browser closed the stream permanently.
        if (es.readyState === EventSource.CLOSED) {
            eventSource = null;
            if (reconnectTimerId === null) {
                reconnectTimerId = window.setTimeout(() => {
                    reconnectTimerId = null;
                    if (activeJobId === jobId && (!eventSource || eventSource.readyState === EventSource.CLOSED)) {
                        openStream(jobId);
                    }
                }, 2000);
            }
        }
    };
}

export function syncWatchedJob(watchedJobId: string | null, seedJob: CreatorJob | null): void {
    if (!watchedJobId) {
        return;
    }
    if (completedJobIds.has(watchedJobId)) {
        return;
    }
    if (activeJobId === watchedJobId) {
        if (!currentJob && seedJob && seedJob.id === watchedJobId) {
            currentJob = seedJob;
            elapsedSec = computeElapsedSeconds(seedJob);
            emit();
        }
        return;
    }

    closeStream();
    activeJobId = watchedJobId;
    currentJob = seedJob && seedJob.id === watchedJobId ? seedJob : null;
    elapsedSec = computeElapsedSeconds(currentJob);
    emit();
    openStream(watchedJobId);
}

export function clearJobCompletion(jobId: string): void {
    if (completion?.id === jobId) {
        completion = null;
        emit();
    }
}

export function resetJobStream(): void {
    closeStream();
    activeJobId = null;
    currentJob = null;
    elapsedSec = 0;
    completion = null;
    completedJobIds.clear();
    emit();
}

export function subscribeJobStream(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function getJobStreamSnapshot(): JobStreamSnapshot {
    return snapshot;
}
