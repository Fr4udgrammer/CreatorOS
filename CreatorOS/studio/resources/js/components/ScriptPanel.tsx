import { router, useForm } from '@inertiajs/react';
import { Check, Download, GitCompare, MessageSquareWarning, Pencil, Sparkles } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import type { Script } from '../types/creatoros';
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

    const activeScript = scripts.find((s) => s.id === activeScriptId) ?? scripts[0];
    const isLatest = Boolean(activeScript && scripts[0]?.id === activeScript.id);

    useEffect(() => {
        if (scripts.length > 0 && !scripts.some((s) => s.id === activeScriptId)) {
            setActiveScriptId(scripts[0].id);
        }
    }, [scripts, activeScriptId]);

    useEffect(() => {
        function onKeyDown(e: KeyboardEvent) {
            if (e.key === 'Escape') {
                setShowChangesDrawer(false);
                setIsEditing(false);
            }
        }
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    const editForm = useForm({
        title: activeScript?.title ?? '',
        hook: activeScript?.hook ?? '',
        narration: activeScript?.narration ?? '',
        estimated_duration_seconds: activeScript?.estimated_duration_seconds ?? 540,
    });

    const changeForm = useForm({
        notes: '',
    });

    useEffect(() => {
        if (activeScript) {
            editForm.setData({
                title: activeScript.title,
                hook: activeScript.hook,
                narration: activeScript.narration,
                estimated_duration_seconds: activeScript.estimated_duration_seconds ?? 540,
            });
            setShowDiff(false);
            setDiffData(null);
        }
    }, [activeScript?.id]);

    if (!activeScript) {
        return null;
    }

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
                setDiffError(body.message || 'Could not compute diff');
                return;
            }
            setDiffData(body.diff);
        } catch (err) {
            setDiffError(err instanceof Error ? err.message : 'Failed to load diff');
        }
    }

    function submitEdit(e: FormEvent) {
        e.preventDefault();
        editForm.patch(`/scripts/${activeScript.id}`, {
            preserveScroll: true,
            onSuccess: () => setIsEditing(false),
        });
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

    return (
        <section className="rounded-2xl border border-line bg-surface p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[15px] font-bold text-ink">Script Studio</h3>
                    <StatusChip status={activeScript.status} />
                    {activeScript.estimated_duration_seconds && (
                        <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted">
                            ~{Math.round(activeScript.estimated_duration_seconds / 60)}m (
                            {activeScript.estimated_duration_seconds}s)
                        </span>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    {scripts.length > 1 && (
                        <div className="flex items-center gap-1 rounded-lg bg-surface-muted p-0.5">
                            {scripts.map((s) => (
                                <button
                                    key={s.id}
                                    type="button"
                                    onClick={() => setActiveScriptId(s.id)}
                                    className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                                        s.id === activeScript.id
                                            ? 'bg-surface text-ink shadow-xs'
                                            : 'text-muted hover:text-ink'
                                    }`}
                                >
                                    v{s.version_number}
                                </button>
                            ))}
                        </div>
                    )}

                    {activeScript.parent_script_id && (
                        <button
                            type="button"
                            onClick={() => void toggleDiff()}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] font-medium ${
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
                            onClick={() => setIsEditing((prev) => !prev)}
                            className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle"
                        >
                            <Pencil className="size-3.5" />
                            {isEditing ? 'Close editor' : 'Edit'}
                        </button>
                    )}

                    <a
                        href={`/scripts/${activeScript.id}/export?format=md`}
                        className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle"
                    >
                        <Download className="size-3.5" />
                        .md
                    </a>
                    <a
                        href={`/scripts/${activeScript.id}/export?format=json`}
                        className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle"
                    >
                        .json
                    </a>
                </div>
            </div>

            {activeScript.revision_notes && (
                <div className="mb-4 rounded-xl border border-amber/25 bg-soft-amber p-3 text-[13px] text-amber">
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
                            className="text-[12px] text-muted hover:text-ink"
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
                        <div className="max-h-72 overflow-y-auto rounded-lg border border-line bg-surface p-2 font-mono text-[12px] leading-relaxed">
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
                <form onSubmit={submitEdit} className="space-y-3 rounded-xl border border-line bg-surface-subtle p-4">
                    <div>
                        <label
                            htmlFor={`edit-title-${activeScript.id}`}
                            className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                        >
                            Title
                        </label>
                        <input
                            id={`edit-title-${activeScript.id}`}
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
                            Hook
                        </label>
                        <textarea
                            id={`edit-hook-${activeScript.id}`}
                            rows={2}
                            value={editForm.data.hook}
                            onChange={(e) => editForm.setData('hook', e.target.value)}
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px]"
                        />
                    </div>
                    <div>
                        <label
                            htmlFor={`edit-narration-${activeScript.id}`}
                            className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                        >
                            Narration
                        </label>
                        <textarea
                            id={`edit-narration-${activeScript.id}`}
                            rows={10}
                            value={editForm.data.narration}
                            onChange={(e) => editForm.setData('narration', e.target.value)}
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px] leading-relaxed"
                        />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                        <div className="w-44">
                            <label
                                htmlFor={`edit-dur-${activeScript.id}`}
                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                            >
                                Est. duration (sec)
                            </label>
                            <input
                                id={`edit-dur-${activeScript.id}`}
                                type="number"
                                min={1}
                                max={86400}
                                value={editForm.data.estimated_duration_seconds}
                                onChange={(e) => editForm.setData('estimated_duration_seconds', Number(e.target.value))}
                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-1.5 font-mono text-[13px]"
                            />
                        </div>
                        <div className="flex gap-2">
                            <button
                                type="button"
                                onClick={() => setIsEditing(false)}
                                className="rounded-lg border border-line px-3 py-2 text-[12px] font-semibold text-ink-secondary"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={editForm.processing}
                                className="rounded-lg bg-forest px-4 py-2 text-[12px] font-semibold text-white hover:bg-forest-dark"
                            >
                                {editForm.processing ? 'Saving…' : 'Save draft'}
                            </button>
                        </div>
                    </div>
                </form>
            ) : (
                <div className="space-y-4">
                    <div>
                        <h4 className="text-[16px] font-bold text-ink">{activeScript.title}</h4>
                        <div className="mt-2 rounded-xl bg-surface-subtle p-3.5 text-[14px] text-ink-secondary">
                            <span className="mr-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted">
                                Hook
                            </span>
                            {activeScript.hook}
                        </div>
                    </div>

                    {activeScript.outline?.length > 0 && (
                        <div>
                            <h5 className="mb-1.5 text-[12px] font-bold uppercase tracking-wider text-muted">
                                Structure ({activeScript.outline.length} sections)
                            </h5>
                            <ol className="space-y-1.5 text-[13px]">
                                {activeScript.outline.map((sec, idx) => (
                                    <li key={idx} className="rounded-lg border border-line px-3 py-2">
                                        <span className="font-mono text-[11px] text-muted">0{idx + 1}. </span>
                                        <span className="font-semibold text-ink">{sec.heading}</span>
                                        <span className="text-muted"> — {sec.purpose}</span>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    )}

                    <details open={!isProductionActive}>
                        <summary className="cursor-pointer text-[13px] font-semibold text-forest hover:text-forest-dark">
                            Read full narration ({activeScript.narration.split(/\s+/).filter(Boolean).length} words)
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
                            onClick={() =>
                                router.post(`/scripts/${activeScript.id}/approve`, {}, { preserveScroll: true })
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg bg-forest px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark"
                        >
                            <Check className="size-4" />
                            Approve for production
                        </button>
                        <button
                            type="button"
                            aria-expanded={showChangesDrawer}
                            onClick={() => setShowChangesDrawer((prev) => !prev)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-amber/40 bg-soft-amber px-3.5 py-2 text-[13px] font-semibold text-amber hover:bg-amber/15"
                        >
                            <MessageSquareWarning className="size-4" />
                            Request changes
                        </button>
                    </>
                )}

                {canEdit && isLatest && activeScript.status === 'changes_requested' && (
                    <button
                        type="button"
                        onClick={() =>
                            router.post(
                                `/scripts/${activeScript.id}/revise`,
                                { provider_config_id: selectedProviderId || null },
                                { preserveScroll: true },
                            )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90"
                    >
                        <Sparkles className="size-4" />
                        Draft AI revision from feedback
                    </button>
                )}

                {activeScript.approved_by && (
                    <span className="ml-auto font-mono text-[11px] text-forest-dark">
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
                        Revision notes for Scriptwriter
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
                            onClick={() => setShowChangesDrawer(false)}
                            className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-medium"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={changeForm.processing}
                            className="rounded-lg bg-amber px-3.5 py-1.5 text-[12px] font-semibold text-white"
                        >
                            {changeForm.processing ? 'Sending…' : 'Send revision request'}
                        </button>
                    </div>
                </form>
            )}
        </section>
    );
}
