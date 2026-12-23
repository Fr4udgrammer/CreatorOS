import { router, useForm } from '@inertiajs/react';
import { Check, Clock, Download, Eye, GitCompare, Loader2, MessageSquareWarning, Pencil, Sparkles } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { estimateSpokenStats, formatDurationCompact } from '../lib/labels';
import { useActionPending } from '../lib/useActionPending';
import type { Script } from '../types/creatoros';
import { ConfirmDialog } from './ConfirmDialog';
import { StatusChip } from './StatusChip';

interface DiffLine {
    kind: 'equal' | 'add' | 'remove';
    text: string;
}

interface ScriptDiff {
    base_version: number;
    target_version: number;
    title_changed: boolean;
    hook_changed: boolean;
    narration_lines: DiffLine[];
}

interface ScriptPanelProps {
    scripts: Script[];
    selectedProviderId: string;
    canEdit: boolean;
    canReview: boolean;
    isProductionActive: boolean;
}

export function ScriptPanel({ scripts, selectedProviderId, canEdit, canReview, isProductionActive }: ScriptPanelProps) {
    const [activeScriptId, setActiveScriptId] = useState<string>(scripts[0]?.id ?? '');
    const [isEditing, setIsEditing] = useState(false);
    const [showChangesDrawer, setShowChangesDrawer] = useState(false);
    const [showDiff, setShowDiff] = useState(false);
    const [diffData, setDiffData] = useState<ScriptDiff | null>(null);
    const [diffError, setDiffError] = useState<string | null>(null);
    const [showApproveConfirm, setShowApproveConfirm] = useState(false);
    const [pendingDiscardAction, setPendingDiscardAction] = useState<(() => void) | null>(null);

    const { isPending, track } = useActionPending();

    const activeScript = scripts.find((s) => s.id === activeScriptId) ?? scripts[0];
    const isLatest = Boolean(activeScript && scripts[0]?.id === activeScript.id);

    useEffect(() => {
        if (scripts.length > 0 && !scripts.some((s) => s.id === activeScriptId)) {
            setActiveScriptId(scripts[0].id);
        }
    }, [scripts, activeScriptId]);

    const editForm = useForm({
        title: activeScript?.title ?? '',
        hook: activeScript?.hook ?? '',
        narration: activeScript?.narration ?? '',
        estimated_duration_seconds: activeScript?.estimated_duration_seconds ?? 540,
    });

    const changeForm = useForm({
        notes: '',
    });

    const isDirty = (isEditing && editForm.isDirty) || (showChangesDrawer && changeForm.data.notes.trim() !== '');

    const requestGuardedTransition = useCallback(
        (action: () => void) => {
            if (isDirty) {
                setPendingDiscardAction(() => action);
            } else {
                action();
            }
        },
        [isDirty],
    );

    useEffect(() => {
        if (activeScript) {
            editForm.setData({
                title: activeScript.title,
                hook: activeScript.hook,
                narration: activeScript.narration,
                estimated_duration_seconds: activeScript.estimated_duration_seconds ?? 540,
            });
            editForm.setDefaults({
                title: activeScript.title,
                hook: activeScript.hook,
                narration: activeScript.narration,
                estimated_duration_seconds: activeScript.estimated_duration_seconds ?? 540,
            });
            setShowDiff(false);
            setDiffData(null);
        }
    }, [activeScript?.id]);

    // Warn before closing/reloading browser tab while edits are unsaved.
    useEffect(() => {
        if (!isDirty) return;
        function handleBeforeUnload(e: BeforeUnloadEvent) {
            e.preventDefault();
            e.returnValue = '';
        }
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [isDirty]);

    const submitEditProgrammatic = useCallback(() => {
        if (!activeScript || editForm.processing) return;
        editForm.patch(`/scripts/${activeScript.id}`, {
            preserveScroll: true,
            onSuccess: () => setIsEditing(false),
        });
    }, [activeScript, editForm]);

    // Keyboard shortcuts: Esc prompts when dirty; Cmd/Ctrl+S saves in edit mode.
    useEffect(() => {
        function onKeyDown(e: KeyboardEvent) {
            if (isEditing && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                submitEditProgrammatic();
                return;
            }
            if (
                e.key === 'Escape' &&
                (isEditing || showChangesDrawer) &&
                !showApproveConfirm &&
                !pendingDiscardAction
            ) {
                e.preventDefault();
                requestGuardedTransition(() => {
                    setShowChangesDrawer(false);
                    setIsEditing(false);
                });
            }
        }
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [
        isEditing,
        showChangesDrawer,
        showApproveConfirm,
        pendingDiscardAction,
        requestGuardedTransition,
        submitEditProgrammatic,
    ]);

    if (!activeScript) {
        return null;
    }

    const livePacing = estimateSpokenStats(isEditing ? editForm.data.narration : activeScript.narration);

    async function toggleDiff() {
        if (showDiff) {
            setShowDiff(false);
            return;
        }
        setShowDiff(true);
        setDiffError(null);
        try {
            const res = await fetch(`/scripts/${activeScript.id}/diff`, {
                headers: { Accept: 'application/json' },
            });
            const body = await res.json();
            if (!res.ok) {
                setDiffError(body.message || 'Could not compute version comparison');
                return;
            }
            setDiffData(body.diff);
        } catch (err) {
            setDiffError(err instanceof Error ? err.message : 'Failed to load diff');
        }
    }

    function submitEdit(e: FormEvent) {
        e.preventDefault();
        submitEditProgrammatic();
    }

    function submitChanges(e: FormEvent) {
        e.preventDefault();
        changeForm.post(`/scripts/${activeScript.id}/request-changes`, {
            preserveScroll: true,
            onSuccess: () => {
                changeForm.reset();
                setShowChangesDrawer(false);
            },
        });
    }

    const editable =
        canEdit &&
        (activeScript.status === 'draft' ||
            activeScript.status === 'pending_review' ||
            activeScript.status === 'changes_requested');

    const editErrors = Object.values(editForm.errors).filter(Boolean);

    return (
        <section className="rounded-2xl border border-line bg-surface p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[15px] font-bold text-ink">Script Desk</h3>
                    <StatusChip status={activeScript.status} />
                    <span
                        className="inline-flex items-center gap-1 rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[11px] tabular-nums text-ink-secondary"
                        title="Estimated spoken duration at 150 words per minute"
                    >
                        <Clock className="size-3 text-muted" />~{formatDurationCompact(livePacing.seconds)} (
                        {livePacing.words.toLocaleString()} words)
                    </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    {scripts.length > 1 && (
                        <div
                            role="tablist"
                            aria-label="Script versions"
                            className="flex items-center gap-1 rounded-lg bg-surface-muted p-0.5"
                        >
                            {scripts.map((s) => {
                                const active = s.id === activeScript.id;
                                return (
                                    <button
                                        key={s.id}
                                        type="button"
                                        role="tab"
                                        aria-selected={active}
                                        onClick={() => {
                                            if (s.id === activeScript.id) return;
                                            requestGuardedTransition(() => {
                                                setIsEditing(false);
                                                setShowChangesDrawer(false);
                                                setActiveScriptId(s.id);
                                            });
                                        }}
                                        className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold transition max-sm:min-h-9 ${
                                            active ? 'bg-surface text-ink shadow-2xs' : 'text-muted hover:text-ink'
                                        }`}
                                    >
                                        v{s.version_number}
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {activeScript.parent_script_id && (
                        <button
                            type="button"
                            onClick={() => void toggleDiff()}
                            aria-pressed={showDiff}
                            className={`inline-flex min-h-9 items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] font-medium max-sm:min-h-11 ${
                                showDiff
                                    ? 'border-indigo bg-soft-indigo text-indigo'
                                    : 'border-line text-ink-secondary hover:bg-surface-subtle'
                            }`}
                        >
                            <GitCompare className="size-3.5" />
                            Diff
                        </button>
                    )}

                    {editable && (
                        <button
                            type="button"
                            onClick={() => {
                                if (isEditing) {
                                    requestGuardedTransition(() => setIsEditing(false));
                                } else {
                                    setIsEditing(true);
                                }
                            }}
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink max-sm:min-h-11"
                        >
                            <Pencil className="size-3.5" />
                            {isEditing ? 'Close editor' : 'Edit script'}
                        </button>
                    )}

                    <a
                        href={`/scripts/${activeScript.id}/export?format=md`}
                        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink max-sm:min-h-11"
                    >
                        <Download className="size-3.5" />
                        .md
                    </a>
                    <a
                        href={`/scripts/${activeScript.id}/export?format=json`}
                        aria-label="Export script as JSON"
                        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink max-sm:min-h-11"
                    >
                        .json
                    </a>
                </div>
            </div>

            {activeScript.revision_notes && (
                <div className="mb-4 rounded-xl border border-amber/25 bg-soft-amber p-3.5 text-[13px] text-amber">
                    <span className="font-bold">Reviewer notes:</span> {activeScript.revision_notes}
                </div>
            )}

            {showDiff && (
                <div className="mb-4 rounded-xl border border-indigo/25 bg-surface-subtle p-4">
                    <div className="mb-2 flex items-center justify-between">
                        <span className="font-mono text-[12px] font-semibold text-indigo">
                            {diffData
                                ? `Narration diff: v${diffData.base_version} → v${diffData.target_version}`
                                : 'Loading version diff…'}
                        </span>
                        <button
                            type="button"
                            onClick={() => setShowDiff(false)}
                            className="text-[12px] font-medium text-muted hover:text-ink"
                        >
                            Close
                        </button>
                    </div>
                    {diffError && (
                        <p role="alert" className="text-[12px] text-crimson">
                            {diffError}
                        </p>
                    )}
                    {diffData && (
                        <div className="slim-scroll max-h-72 overflow-y-auto rounded-lg border border-line bg-surface p-2 font-mono text-[12px] leading-relaxed">
                            {diffData.narration_lines.map((line, i) => (
                                <div
                                    key={i}
                                    className={`px-2 py-0.5 whitespace-pre-wrap ${
                                        line.kind === 'add'
                                            ? 'bg-soft-forest text-forest-dark'
                                            : line.kind === 'remove'
                                              ? 'bg-soft-crimson text-crimson line-through'
                                              : 'text-ink-secondary'
                                    }`}
                                >
                                    {line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '- ' : '  '}
                                    {line.text}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {isEditing ? (
                <form onSubmit={submitEdit} className="space-y-3.5 rounded-xl border border-line bg-surface-subtle p-4">
                    {editErrors.length > 0 && (
                        <div
                            role="alert"
                            className="rounded-lg border border-crimson/30 bg-soft-crimson px-3 py-2 text-[12px] text-crimson"
                        >
                            Please fix the highlighted script fields before saving.
                        </div>
                    )}

                    <div>
                        <label
                            htmlFor={`edit-title-${activeScript.id}`}
                            className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                        >
                            Title
                        </label>
                        <input
                            id={`edit-title-${activeScript.id}`}
                            required
                            value={editForm.data.title}
                            onChange={(e) => editForm.setData('title', e.target.value)}
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px]"
                        />
                        {editForm.errors.title && (
                            <p role="alert" className="mt-1 text-[12px] text-crimson">
                                {editForm.errors.title}
                            </p>
                        )}
                    </div>
                    <div>
                        <label
                            htmlFor={`edit-hook-${activeScript.id}`}
                            className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                        >
                            Opening hook
                        </label>
                        <textarea
                            id={`edit-hook-${activeScript.id}`}
                            rows={2}
                            required
                            value={editForm.data.hook}
                            onChange={(e) => editForm.setData('hook', e.target.value)}
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px]"
                        />
                        {editForm.errors.hook && (
                            <p role="alert" className="mt-1 text-[12px] text-crimson">
                                {editForm.errors.hook}
                            </p>
                        )}
                    </div>
                    <div>
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                            <label
                                htmlFor={`edit-narration-${activeScript.id}`}
                                className="text-[12px] font-semibold text-ink-secondary"
                            >
                                Narration script
                            </label>
                            <div className="flex items-center gap-2 text-[11px] text-muted">
                                <span className="font-mono tabular-nums">
                                    {livePacing.words.toLocaleString()} words · ~
                                    {formatDurationCompact(livePacing.seconds)} at 150 wpm
                                </span>
                                {livePacing.seconds > 0 && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            editForm.setData('estimated_duration_seconds', livePacing.seconds)
                                        }
                                        className="font-semibold text-forest hover:underline"
                                    >
                                        Sync duration
                                    </button>
                                )}
                            </div>
                        </div>
                        <textarea
                            id={`edit-narration-${activeScript.id}`}
                            rows={12}
                            required
                            value={editForm.data.narration}
                            onChange={(e) => editForm.setData('narration', e.target.value)}
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-[14px] leading-relaxed"
                        />
                        {editForm.errors.narration && (
                            <p role="alert" className="mt-1 text-[12px] text-crimson">
                                {editForm.errors.narration}
                            </p>
                        )}
                    </div>
                    <div className="flex flex-wrap items-end justify-between gap-3">
                        <div className="w-48">
                            <label
                                htmlFor={`edit-dur-${activeScript.id}`}
                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                            >
                                Target runtime (seconds)
                            </label>
                            <input
                                id={`edit-dur-${activeScript.id}`}
                                type="number"
                                min={1}
                                max={86400}
                                value={editForm.data.estimated_duration_seconds}
                                onChange={(e) => editForm.setData('estimated_duration_seconds', Number(e.target.value))}
                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 font-mono text-[13px] tabular-nums"
                            />
                            {editForm.errors.estimated_duration_seconds && (
                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                    {editForm.errors.estimated_duration_seconds}
                                </p>
                            )}
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="hidden text-[11px] text-muted sm:inline">Tip: Ctrl/⌘+S to save</span>
                            <button
                                type="button"
                                onClick={() => requestGuardedTransition(() => setIsEditing(false))}
                                className="min-h-10 rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-[12px] font-semibold text-ink-secondary hover:text-ink"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={editForm.processing}
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[12px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                            >
                                {editForm.processing && <Loader2 className="size-3.5 animate-spin" />}
                                <span>{editForm.processing ? 'Saving…' : 'Save draft'}</span>
                            </button>
                        </div>
                    </div>
                </form>
            ) : (
                <div className="space-y-4">
                    <div>
                        <h4 className="text-[16px] font-bold tracking-tight text-ink">{activeScript.title}</h4>
                        <div className="mt-2 rounded-xl border border-line bg-surface-subtle p-3.5 text-[14px] leading-relaxed text-ink">
                            <span className="mr-2 rounded bg-soft-forest px-1.5 py-0.5 text-[11px] font-semibold text-forest-dark">
                                Hook
                            </span>
                            {activeScript.hook}
                        </div>
                    </div>

                    {/* A/V Beat Sheet: pairs outline structure with visual directions */}
                    {(activeScript.outline?.length > 0 || activeScript.visual_directions?.length > 0) && (
                        <div>
                            <h5 className="mb-2 text-[13px] font-semibold text-ink">
                                A/V Beat Sheet ({activeScript.outline?.length || activeScript.visual_directions?.length}{' '}
                                beats)
                            </h5>
                            <div className="overflow-hidden rounded-xl border border-line">
                                <div className="hidden grid-cols-[1.1fr_1fr] border-b border-line bg-surface-subtle px-3.5 py-2 text-[11px] font-semibold text-muted sm:grid">
                                    <span>Audio &amp; Narrative Beat</span>
                                    <span className="inline-flex items-center gap-1">
                                        <Eye className="size-3" />
                                        Visual Direction
                                    </span>
                                </div>
                                <ol className="divide-y divide-line text-[13px]">
                                    {(activeScript.outline?.length
                                        ? activeScript.outline
                                        : activeScript.visual_directions.map((vd) => ({
                                              heading: vd.section,
                                              purpose: '',
                                          }))
                                    ).map((sec, idx) => {
                                        const matchedVisual =
                                            activeScript.visual_directions?.find(
                                                (v) => v.section.toLowerCase() === sec.heading.toLowerCase(),
                                            ) ?? activeScript.visual_directions?.[idx];
                                        return (
                                            <li
                                                key={idx}
                                                className="grid gap-2 bg-surface px-3.5 py-2.5 sm:grid-cols-[1.1fr_1fr] sm:gap-4"
                                            >
                                                <div>
                                                    <span className="font-mono text-[11px] text-muted">
                                                        {String(idx + 1).padStart(2, '0')}.{' '}
                                                    </span>
                                                    <span className="font-semibold text-ink">{sec.heading}</span>
                                                    {sec.purpose && (
                                                        <p className="mt-0.5 text-[12px] text-muted">{sec.purpose}</p>
                                                    )}
                                                </div>
                                                <div className="text-[12px] text-ink-secondary">
                                                    {matchedVisual?.visual ? (
                                                        matchedVisual.visual
                                                    ) : (
                                                        <span className="text-muted">No visual cue recorded</span>
                                                    )}
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ol>
                            </div>
                        </div>
                    )}

                    <details open={!isProductionActive}>
                        <summary className="cursor-pointer text-[13px] font-semibold text-forest hover:text-forest-dark">
                            Full narration ({livePacing.words.toLocaleString()} words · ~
                            {formatDurationCompact(livePacing.seconds)} spoken)
                        </summary>
                        <div className="mt-2 max-w-[68ch] rounded-xl border border-line bg-surface-subtle p-4 text-[14px] leading-relaxed whitespace-pre-wrap text-ink">
                            {activeScript.narration}
                        </div>
                    </details>
                </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                {canReview && activeScript.status === 'pending_review' && (
                    <>
                        <button
                            type="button"
                            disabled={isPending('approve')}
                            onClick={() => setShowApproveConfirm(true)}
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-forest px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                        >
                            {isPending('approve') ? (
                                <Loader2 className="size-4 animate-spin" />
                            ) : (
                                <Check className="size-4" />
                            )}
                            {isPending('approve') ? 'Approving…' : 'Approve for production'}
                        </button>
                        <button
                            type="button"
                            aria-expanded={showChangesDrawer}
                            onClick={() => setShowChangesDrawer((prev) => !prev)}
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-amber/40 bg-soft-amber px-3.5 py-2 text-[13px] font-semibold text-amber hover:bg-amber/15"
                        >
                            <MessageSquareWarning className="size-4" />
                            Request changes
                        </button>
                    </>
                )}

                {canEdit && isLatest && activeScript.status === 'changes_requested' && (
                    <button
                        type="button"
                        disabled={isPending('revise')}
                        onClick={() =>
                            router.post(
                                `/scripts/${activeScript.id}/revise`,
                                { provider_config_id: selectedProviderId || null },
                                {
                                    preserveScroll: true,
                                    ...track('revise'),
                                },
                            )
                        }
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-forest px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                    >
                        {isPending('revise') ? (
                            <Loader2 className="size-4 animate-spin" />
                        ) : (
                            <Sparkles className="size-4" />
                        )}
                        {isPending('revise') ? 'Queueing revision…' : 'Draft AI revision from feedback'}
                    </button>
                )}

                {activeScript.approved_by && (
                    <span className="ml-auto text-[12px] font-medium text-forest-dark">
                        Approved by {activeScript.approved_by}
                    </span>
                )}
            </div>

            {showChangesDrawer && (
                <form
                    onSubmit={submitChanges}
                    className="mt-3 space-y-2.5 rounded-xl border border-amber/30 bg-soft-amber/50 p-4"
                >
                    <label
                        htmlFor={`revision-notes-${activeScript.id}`}
                        className="block text-[12px] font-semibold text-ink"
                    >
                        Revision notes for writer
                    </label>
                    <textarea
                        id={`revision-notes-${activeScript.id}`}
                        rows={3}
                        required
                        value={changeForm.data.notes}
                        onChange={(e) => changeForm.setData('notes', e.target.value)}
                        placeholder="Clarify the manufacturing bottleneck and trim the intro…"
                        className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px]"
                    />
                    {changeForm.errors.notes && (
                        <p role="alert" className="text-[12px] text-crimson">
                            {changeForm.errors.notes}
                        </p>
                    )}
                    <div className="flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => requestGuardedTransition(() => setShowChangesDrawer(false))}
                            className="min-h-9 rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-secondary hover:text-ink"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={changeForm.processing}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-amber px-3.5 py-1.5 text-[12px] font-semibold text-white disabled:opacity-60"
                        >
                            {changeForm.processing && <Loader2 className="size-3.5 animate-spin" />}
                            <span>{changeForm.processing ? 'Sending…' : 'Send revision request'}</span>
                        </button>
                    </div>
                </form>
            )}

            <ConfirmDialog
                open={showApproveConfirm}
                tone="primary"
                title={`Approve Script v${activeScript.version_number} for production?`}
                description="Approving locks this version from further text edits and unlocks shot planning, asset licensing, and video rendering."
                confirmLabel={isPending('approve') ? 'Approving…' : 'Approve & lock script'}
                loading={isPending('approve')}
                onCancel={() => setShowApproveConfirm(false)}
                onConfirm={() => {
                    router.post(
                        `/scripts/${activeScript.id}/approve`,
                        {},
                        {
                            preserveScroll: true,
                            ...track('approve', {
                                onFinish: () => setShowApproveConfirm(false),
                            }),
                        },
                    );
                }}
            />

            <ConfirmDialog
                open={Boolean(pendingDiscardAction)}
                tone="warning"
                title="Discard unsaved script changes?"
                description="You have unsaved edits in the Script Desk. Leaving now will discard those changes."
                confirmLabel="Discard changes"
                cancelLabel="Keep editing"
                onCancel={() => setPendingDiscardAction(null)}
                onConfirm={() => {
                    const action = pendingDiscardAction;
                    setPendingDiscardAction(null);
                    action?.();
                }}
            />
        </section>
    );
}
