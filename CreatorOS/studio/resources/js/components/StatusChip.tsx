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
};

export function StatusChip({ status }: { status: string }) {
    const label = LABELS[status] ?? status;
    const style = STYLES[status] ?? 'bg-surface-muted text-ink-secondary';
    return (
        <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${style}`}>
            {label}
        </span>
    );
}
