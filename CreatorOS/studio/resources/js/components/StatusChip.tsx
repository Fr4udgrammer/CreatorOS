const LABELS: Record<string, string> = {
    idea: 'Idea',
    researching: 'Researching',
    researched: 'Researched',
    scripted: 'Scripted',
    archived: 'Archived',
    draft: 'Draft',
    pending_review: 'Pending review',
    changes_requested: 'Changes requested',
    approved: 'Approved',
    rejected: 'Rejected',
    planning: 'Planning',
    assets_pending: 'Assets pending',
    ready_to_render: 'Ready to render',
    rendering: 'Rendering',
    draft_rendered: 'Draft rendered',
    qc_failed: 'QC failed',
    qc_passed: 'QC passed',
    needs_review: 'Needs license check',
    verified: 'Verified',
    needs_human_verification: 'Needs verification',
    flagged: 'Flagged',
    queued: 'Queued',
    running: 'Running',
    succeeded: 'Succeeded',
    failed: 'Failed',
    cancelled: 'Cancelled',
    ok: 'Healthy',
    healthy: 'Healthy',
    error: 'Error',
    unknown: 'Untested',
    delivered: 'Delivered',
    sent: 'Delivered',
    uploaded: 'Uploaded',
    synced: 'Synced',
    pending: 'Pending',
    active: 'Active',
    inactive: 'Inactive',
    revoked: 'Revoked',
};

const STYLES: Record<string, string> = {
    idea: 'bg-surface-muted text-ink-secondary',
    researching: 'bg-soft-ocean text-ocean',
    researched: 'bg-soft-ocean text-ocean',
    scripted: 'bg-soft-indigo text-indigo',
    archived: 'bg-surface-muted text-muted',
    draft: 'bg-surface-muted text-ink-secondary',
    pending_review: 'bg-soft-amber text-amber',
    changes_requested: 'bg-soft-amber text-amber',
    approved: 'bg-soft-forest text-forest-dark',
    rejected: 'bg-soft-crimson text-crimson',
    planning: 'bg-surface-muted text-ink-secondary',
    assets_pending: 'bg-soft-amber text-amber',
    ready_to_render: 'bg-soft-forest text-forest-dark',
    rendering: 'bg-soft-indigo text-indigo',
    draft_rendered: 'bg-soft-ocean text-ocean',
    qc_passed: 'bg-soft-forest text-forest-dark',
    qc_failed: 'bg-soft-crimson text-crimson',
    needs_review: 'bg-soft-amber text-amber',
    verified: 'bg-soft-forest text-forest-dark',
    needs_human_verification: 'bg-soft-amber text-amber',
    flagged: 'bg-soft-crimson text-crimson',
    queued: 'bg-soft-ocean text-ocean',
    running: 'bg-soft-indigo text-indigo',
    succeeded: 'bg-soft-forest text-forest-dark',
    failed: 'bg-soft-crimson text-crimson',
    cancelled: 'bg-surface-muted text-muted',
    ok: 'bg-soft-forest text-forest-dark',
    healthy: 'bg-soft-forest text-forest-dark',
    error: 'bg-soft-crimson text-crimson',
    unknown: 'bg-soft-amber text-amber',
    delivered: 'bg-soft-forest text-forest-dark',
    sent: 'bg-soft-forest text-forest-dark',
    uploaded: 'bg-soft-forest text-forest-dark',
    synced: 'bg-soft-ocean text-ocean',
    pending: 'bg-soft-amber text-amber',
    active: 'bg-soft-forest text-forest-dark',
    inactive: 'bg-soft-crimson text-crimson',
    revoked: 'bg-soft-crimson text-crimson',
};

const PULSING_STATUSES = new Set(['rendering', 'running', 'researching']);

export function StatusChip({ status }: { status: string }) {
    const normalized = status.toLowerCase();
    const label = LABELS[normalized] ?? status;
    const style = STYLES[normalized] ?? 'bg-surface-muted text-ink-secondary';
    const pulsing = PULSING_STATUSES.has(normalized);
    return (
        <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold ${style}`}>
            {pulsing && <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-current" />}
            {label}
        </span>
    );
}
