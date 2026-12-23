import { Head, router, useForm, usePage } from '@inertiajs/react';
import { Activity, Ban, Check, Copy, Cpu, Key, Loader2, RefreshCw, Search, Shield, Users } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { HelpTip } from '../../components/HelpTip';
import { StatusChip } from '../../components/StatusChip';
import StudioLayout from '../../layouts/StudioLayout';
import { formatJobType, formatRelativeTime, formatRoleLabel } from '../../lib/labels';
import { useActionPending } from '../../lib/useActionPending';
import type { APIKey, AgentRun, AuditLog, CreatorJob, Role, SharedPageProps, User } from '../../types/creatoros';

interface Props {
    jobs: CreatorJob[];
    agent_runs: AgentRun[];
    audit_logs: AuditLog[];
    users: User[] | null;
    api_keys: APIKey[] | null;
}

type OpsTab = 'jobs' | 'runs' | 'audit' | 'users' | 'keys';

export default function OpsIndex({ jobs, agent_runs, audit_logs, users, api_keys }: Props) {
    const page = usePage<SharedPageProps>();
    const currentUser = page.props.auth.user;
    const isAdmin = currentUser?.role === 'admin';
    const createdApiKey = typeof page.flash?.created_api_key === 'string' ? page.flash.created_api_key : null;
    const { isPending, track } = useActionPending();

    const [tab, setTab] = useState<OpsTab>('jobs');
    const [copied, setCopied] = useState(false);
    const [reloading, setReloading] = useState(false);
    const [filterText, setFilterText] = useState('');
    const [statusFilter, setStatusFilter] = useState<'all' | 'failed' | 'running' | 'succeeded'>('all');

    // Confirmation targets
    const [revokeKeyTarget, setRevokeKeyTarget] = useState<APIKey | null>(null);
    const [deactivateUserTarget, setDeactivateUserTarget] = useState<User | null>(null);

    const userForm = useForm<{
        email: string;
        full_name: string;
        password: string;
        role: Role;
    }>({
        email: '',
        full_name: '',
        password: '',
        role: 'editor',
    });

    const keyForm = useForm<{
        name: string;
        role: Role;
    }>({
        name: '',
        role: 'editor',
    });

    function handleCreateUser(e: FormEvent) {
        e.preventDefault();
        userForm.post('/admin/users', {
            onSuccess: () => userForm.reset(),
        });
    }

    function handleCreateKey(e: FormEvent) {
        e.preventDefault();
        keyForm.post('/admin/api-keys', {
            onSuccess: () => keyForm.reset(),
        });
    }

    function copyKey(val: string) {
        void navigator.clipboard.writeText(val);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
    }

    const q = filterText.trim().toLowerCase();

    const filteredJobs = useMemo(() => {
        return jobs.filter((job) => {
            if (statusFilter === 'failed' && job.status !== 'failed') return false;
            if (statusFilter === 'running' && job.status !== 'running' && job.status !== 'queued') return false;
            if (statusFilter === 'succeeded' && job.status !== 'succeeded') return false;
            if (!q) return true;
            return (
                job.job_type.toLowerCase().includes(q) ||
                formatJobType(job.job_type).toLowerCase().includes(q) ||
                (job.provider_name ?? '').toLowerCase().includes(q) ||
                job.created_by.toLowerCase().includes(q) ||
                (job.error_message ?? '').toLowerCase().includes(q)
            );
        });
    }, [jobs, statusFilter, q]);

    const filteredRuns = useMemo(() => {
        return agent_runs.filter((run) => {
            const st = run.status.toLowerCase();
            if (statusFilter === 'failed' && st !== 'failed' && st !== 'error') return false;
            if (statusFilter === 'running' && st !== 'running' && st !== 'queued') return false;
            if (statusFilter === 'succeeded' && st !== 'succeeded' && st !== 'ok') return false;
            if (!q) return true;
            return (
                run.agent_name.toLowerCase().includes(q) ||
                (run.provider_name ?? '').toLowerCase().includes(q) ||
                (run.model_name ?? '').toLowerCase().includes(q)
            );
        });
    }, [agent_runs, statusFilter, q]);

    const filteredLogs = useMemo(() => {
        if (!q) return audit_logs;
        return audit_logs.filter(
            (log) =>
                log.action.toLowerCase().includes(q) ||
                log.actor_label.toLowerCase().includes(q) ||
                (log.entity_type ?? '').toLowerCase().includes(q),
        );
    }, [audit_logs, q]);

    const telemetryTabs: { key: OpsTab; label: string; icon: typeof Activity }[] = [
        { key: 'jobs', label: `Jobs (${jobs.length})`, icon: Activity },
        { key: 'runs', label: `AI Runs (${agent_runs.length})`, icon: Cpu },
        { key: 'audit', label: `Audit Logs (${audit_logs.length})`, icon: Shield },
    ];

    const accessTabs: { key: OpsTab; label: string; icon: typeof Activity }[] = [
        { key: 'users', label: `Team (${users?.length ?? 0})`, icon: Users },
        { key: 'keys', label: `API Keys (${api_keys?.length ?? 0})`, icon: Key },
    ];

    const renderTabBtn = (t: { key: OpsTab; label: string; icon: typeof Activity }) => {
        const Icon = t.icon;
        const active = tab === t.key;
        return (
            <button
                key={t.key}
                type="button"
                role="tab"
                id={`ops-tab-${t.key}`}
                aria-selected={active}
                aria-controls={`ops-panel-${t.key}`}
                onClick={() => setTab(t.key)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-semibold transition max-sm:min-h-10 ${
                    active
                        ? 'bg-surface text-forest-dark shadow-2xs ring-1 ring-forest/20'
                        : 'text-muted hover:text-ink'
                }`}
            >
                <Icon className="size-3.5" />
                <span>{t.label}</span>
            </button>
        );
    };

    const isTelemetryTab = tab === 'jobs' || tab === 'runs' || tab === 'audit';

    return (
        <StudioLayout activeNav="ops">
            <Head title="Ops & Admin — CreatorOS" />

            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-[20px] font-bold tracking-tight text-ink">Operations &amp; Workspace Admin</h1>
                    <p className="text-[13px] text-muted">
                        Monitor background studio jobs, AI usage telemetry, audit activity, and team access.
                    </p>
                </div>
                <button
                    type="button"
                    disabled={reloading}
                    onClick={() => {
                        setReloading(true);
                        router.reload({
                            onFinish: () => setReloading(false),
                        });
                    }}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-60"
                >
                    <RefreshCw className={`size-3.5 ${reloading ? 'animate-spin' : ''}`} />
                    {reloading ? 'Refreshing…' : 'Refresh telemetry'}
                </button>
            </div>

            {createdApiKey && (
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-forest/30 bg-soft-forest p-4">
                    <div>
                        <p className="text-[13px] font-bold text-forest-dark">
                            New API key generated — copy it now; it is hashed and cannot be viewed again:
                        </p>
                        <code className="mt-1 inline-block rounded bg-white px-2.5 py-1 font-mono text-[12px] text-ink">
                            {createdApiKey}
                        </code>
                    </div>
                    <button
                        type="button"
                        onClick={() => copyKey(createdApiKey)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-forest px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark"
                    >
                        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        {copied ? 'Copied' : 'Copy key'}
                    </button>
                </div>
            )}

            {/* Grouped Navigation: Telemetry vs Access */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div role="tablist" aria-label="Operations sections" className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1 rounded-lg bg-surface-muted p-1">
                        {telemetryTabs.map(renderTabBtn)}
                    </div>
                    {isAdmin && (
                        <div className="flex items-center gap-1 rounded-lg bg-surface-muted p-1">
                            {accessTabs.map(renderTabBtn)}
                        </div>
                    )}
                </div>

                {isTelemetryTab && (
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex items-center">
                            <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted" />
                            <input
                                type="search"
                                aria-label="Filter telemetry records"
                                value={filterText}
                                onChange={(e) => setFilterText(e.target.value)}
                                placeholder="Filter logs…"
                                className="min-h-9 rounded-lg border border-line-strong bg-surface py-1 pr-3 pl-8 text-[12px]"
                            />
                        </div>
                        {(tab === 'jobs' || tab === 'runs') && (
                            <select
                                aria-label="Filter by status"
                                value={statusFilter}
                                onChange={(e) =>
                                    setStatusFilter(e.target.value as 'all' | 'failed' | 'running' | 'succeeded')
                                }
                                className="min-h-9 rounded-lg border border-line-strong bg-surface px-2.5 py-1 text-[12px]"
                            >
                                <option value="all">All statuses</option>
                                <option value="failed">Failed</option>
                                <option value="running">Queued / Running</option>
                                <option value="succeeded">Succeeded</option>
                            </select>
                        )}
                    </div>
                )}
            </div>

            {tab === 'jobs' && (
                <div
                    role="tabpanel"
                    id="ops-panel-jobs"
                    aria-labelledby="ops-tab-jobs"
                    className="overflow-x-auto rounded-2xl border border-line bg-surface"
                >
                    <table className="w-full border-collapse text-left text-[13px]">
                        <thead className="border-b border-line bg-surface-subtle text-[11px] font-semibold uppercase tracking-wider text-muted">
                            <tr>
                                <th className="px-4 py-3">Task</th>
                                <th className="px-4 py-3">Status</th>
                                <th className="px-4 py-3">Provider</th>
                                <th className="px-4 py-3">Attempts</th>
                                <th className="px-4 py-3">Triggered by</th>
                                <th className="px-4 py-3">Created</th>
                                <th className="px-4 py-3 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {filteredJobs.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="px-4 py-8 text-center text-[13px] text-muted">
                                        {jobs.length === 0
                                            ? 'No background jobs have run yet.'
                                            : 'No jobs match your current filter.'}
                                    </td>
                                </tr>
                            ) : (
                                filteredJobs.map((job) => {
                                    const cancelKey = `cancel-job-${job.id}`;
                                    return (
                                        <tr key={job.id} className="hover:bg-surface-subtle/60">
                                            <td className="px-4 py-3 font-medium text-ink">
                                                {formatJobType(job.job_type)}
                                            </td>
                                            <td className="px-4 py-3">
                                                <StatusChip status={job.status} />
                                                {job.error_message && (
                                                    <p
                                                        className="mt-1 max-w-xs truncate text-[11px] text-crimson"
                                                        title={job.error_message}
                                                    >
                                                        {job.error_message}
                                                    </p>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 font-mono text-[12px] text-muted">
                                                {job.provider_name ?? 'default'}
                                            </td>
                                            <td className="px-4 py-3 font-mono tabular-nums">
                                                {job.attempts}/{job.max_attempts}
                                            </td>
                                            <td className="px-4 py-3 text-ink-secondary">{job.created_by}</td>
                                            <td
                                                className="px-4 py-3 font-mono text-[12px] text-muted"
                                                title={new Date(job.created_at).toLocaleString()}
                                            >
                                                {formatRelativeTime(job.created_at)}
                                            </td>
                                            <td className="px-4 py-3 text-right">
                                                {(job.status === 'queued' || job.status === 'running') && (
                                                    <button
                                                        type="button"
                                                        disabled={isPending(cancelKey)}
                                                        onClick={() =>
                                                            router.post(
                                                                `/jobs/${job.id}/cancel`,
                                                                {},
                                                                {
                                                                    preserveScroll: true,
                                                                    ...track(cancelKey),
                                                                },
                                                            )
                                                        }
                                                        className="inline-flex min-h-8 items-center gap-1 rounded border border-crimson/30 px-2.5 py-1 text-[11px] font-semibold text-crimson hover:bg-soft-crimson disabled:opacity-50"
                                                    >
                                                        {isPending(cancelKey) ? (
                                                            <Loader2 className="size-3 animate-spin" />
                                                        ) : (
                                                            <Ban className="size-3" />
                                                        )}
                                                        Cancel
                                                    </button>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            )}

            {tab === 'runs' && (
                <div
                    role="tabpanel"
                    id="ops-panel-runs"
                    aria-labelledby="ops-tab-runs"
                    className="overflow-x-auto rounded-2xl border border-line bg-surface"
                >
                    <table className="w-full border-collapse text-left text-[13px]">
                        <thead className="border-b border-line bg-surface-subtle text-[11px] font-semibold uppercase tracking-wider text-muted">
                            <tr>
                                <th className="px-4 py-3">Agent</th>
                                <th className="px-4 py-3">Provider / Model</th>
                                <th className="px-4 py-3">Status</th>
                                <th className="px-4 py-3 text-right">Tokens</th>
                                <th className="px-4 py-3 text-right">Duration</th>
                                <th className="px-4 py-3">Started</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {filteredRuns.length === 0 ? (
                                <tr>
                                    <td colSpan={6} className="px-4 py-8 text-center text-[13px] text-muted">
                                        {agent_runs.length === 0
                                            ? 'No AI agent runs recorded yet.'
                                            : 'No AI runs match your current filter.'}
                                    </td>
                                </tr>
                            ) : (
                                filteredRuns.map((run) => (
                                    <tr key={run.id} className="hover:bg-surface-subtle/60">
                                        <td className="px-4 py-3 font-medium text-ink">
                                            {formatJobType(run.agent_name)}
                                        </td>
                                        <td className="px-4 py-3 font-mono text-[12px] text-ink-secondary">
                                            {run.provider_name ?? '—'} · {run.model_name ?? '—'}
                                        </td>
                                        <td className="px-4 py-3">
                                            <StatusChip status={run.status} />
                                        </td>
                                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                                            {run.total_tokens != null ? run.total_tokens.toLocaleString() : '—'}
                                        </td>
                                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                                            {run.duration_ms != null ? `${run.duration_ms}ms` : '—'}
                                        </td>
                                        <td
                                            className="px-4 py-3 font-mono text-[12px] text-muted"
                                            title={new Date(run.started_at).toLocaleString()}
                                        >
                                            {formatRelativeTime(run.started_at)}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            )}

            {tab === 'audit' && (
                <div
                    role="tabpanel"
                    id="ops-panel-audit"
                    aria-labelledby="ops-tab-audit"
                    className="overflow-x-auto rounded-2xl border border-line bg-surface"
                >
                    <table className="w-full border-collapse text-left text-[13px]">
                        <thead className="border-b border-line bg-surface-subtle text-[11px] font-semibold uppercase tracking-wider text-muted">
                            <tr>
                                <th className="px-4 py-3">Event</th>
                                <th className="px-4 py-3">Actor</th>
                                <th className="px-4 py-3">Resource</th>
                                <th className="px-4 py-3">IP</th>
                                <th className="px-4 py-3">Time</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {filteredLogs.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="px-4 py-8 text-center text-[13px] text-muted">
                                        {audit_logs.length === 0
                                            ? 'No audit events recorded yet.'
                                            : 'No audit events match your search.'}
                                    </td>
                                </tr>
                            ) : (
                                filteredLogs.map((log) => (
                                    <tr key={log.id} className="hover:bg-surface-subtle/60">
                                        <td className="px-4 py-3 font-mono text-[12px] font-medium text-ink">
                                            {log.action}
                                        </td>
                                        <td className="px-4 py-3 text-ink-secondary">
                                            <span className="mr-1.5 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px]">
                                                {log.actor_type}
                                            </span>
                                            {log.actor_label}
                                        </td>
                                        <td
                                            className="px-4 py-3 font-mono text-[12px] text-muted"
                                            title={log.entity_id ?? undefined}
                                        >
                                            {log.entity_type
                                                ? `${log.entity_type}${log.entity_id ? ` · ${log.entity_id.slice(0, 8)}…` : ''}`
                                                : '—'}
                                        </td>
                                        <td className="px-4 py-3 font-mono text-[12px] text-muted">
                                            {log.ip_address ?? '—'}
                                        </td>
                                        <td
                                            className="px-4 py-3 font-mono text-[12px] text-muted"
                                            title={new Date(log.created_at).toLocaleString()}
                                        >
                                            {formatRelativeTime(log.created_at)}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            )}

            {tab === 'users' && isAdmin && (
                <div
                    role="tabpanel"
                    id="ops-panel-users"
                    aria-labelledby="ops-tab-users"
                    className="grid gap-6 lg:grid-cols-[1.3fr_1fr]"
                >
                    <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
                        <table className="w-full border-collapse text-left text-[13px]">
                            <thead className="border-b border-line bg-surface-subtle text-[11px] font-semibold uppercase tracking-wider text-muted">
                                <tr>
                                    <th className="px-4 py-3">User</th>
                                    <th className="px-4 py-3">Role</th>
                                    <th className="px-4 py-3">Status</th>
                                    <th className="px-4 py-3 text-right">Access</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {(users ?? []).length === 0 ? (
                                    <tr>
                                        <td colSpan={4} className="px-4 py-8 text-center text-muted">
                                            No team members found.
                                        </td>
                                    </tr>
                                ) : (
                                    (users ?? []).map((u) => {
                                        const toggleKey = `toggle-user-${u.id}`;
                                        return (
                                            <tr key={u.id}>
                                                <td className="px-4 py-3">
                                                    <div className="font-semibold text-ink">
                                                        {u.full_name || u.email}
                                                    </div>
                                                    <div className="font-mono text-[11px] text-muted">{u.email}</div>
                                                </td>
                                                <td className="px-4 py-3 text-[12px] font-medium text-ink-secondary">
                                                    {formatRoleLabel(u.role)}
                                                </td>
                                                <td className="px-4 py-3">
                                                    <StatusChip status={u.is_active ? 'active' : 'inactive'} />
                                                </td>
                                                <td className="px-4 py-3 text-right">
                                                    {u.id !== currentUser?.id && (
                                                        <button
                                                            type="button"
                                                            disabled={isPending(toggleKey)}
                                                            onClick={() => {
                                                                if (u.is_active) {
                                                                    setDeactivateUserTarget(u);
                                                                } else {
                                                                    router.patch(
                                                                        `/admin/users/${u.id}`,
                                                                        { is_active: true },
                                                                        {
                                                                            preserveScroll: true,
                                                                            ...track(toggleKey),
                                                                        },
                                                                    );
                                                                }
                                                            }}
                                                            className="inline-flex min-h-8 items-center gap-1 rounded border border-line px-2.5 py-1 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
                                                        >
                                                            {isPending(toggleKey) && (
                                                                <Loader2 className="size-3 animate-spin" />
                                                            )}
                                                            {u.is_active ? 'Deactivate…' : 'Activate'}
                                                        </button>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>

                    <form
                        onSubmit={handleCreateUser}
                        className="h-fit space-y-3.5 rounded-2xl border border-line bg-surface p-5"
                    >
                        <div className="flex items-center gap-1.5">
                            <h2 className="text-[15px] font-bold text-ink">Add team member</h2>
                            <HelpTip
                                align="right"
                                label="About team roles"
                                title="Workspace Roles"
                                body="Admins manage users, keys, and settings. Editors create topics, scripts, and renders. Reviewers verify research, approve scripts, and run QC."
                            />
                        </div>
                        <div>
                            <label
                                htmlFor="u-email"
                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                            >
                                Email
                            </label>
                            <input
                                id="u-email"
                                type="email"
                                required
                                value={userForm.data.email}
                                onChange={(e) => userForm.setData('email', e.target.value)}
                                className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                            />
                            {userForm.errors.email && (
                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                    {userForm.errors.email}
                                </p>
                            )}
                        </div>
                        <div>
                            <label htmlFor="u-name" className="mb-1 block text-[12px] font-semibold text-ink-secondary">
                                Full name
                            </label>
                            <input
                                id="u-name"
                                value={userForm.data.full_name}
                                onChange={(e) => userForm.setData('full_name', e.target.value)}
                                className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                            />
                            {userForm.errors.full_name && (
                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                    {userForm.errors.full_name}
                                </p>
                            )}
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <label
                                    htmlFor="u-role"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Role
                                </label>
                                <select
                                    id="u-role"
                                    value={userForm.data.role}
                                    onChange={(e) => userForm.setData('role', e.target.value as Role)}
                                    className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px]"
                                >
                                    <option value="editor">Editor</option>
                                    <option value="reviewer">Reviewer</option>
                                    <option value="admin">Admin</option>
                                </select>
                                {userForm.errors.role && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {userForm.errors.role}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label
                                    htmlFor="u-pass"
                                    className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                                >
                                    Password (10+ chars)
                                </label>
                                <input
                                    id="u-pass"
                                    type="password"
                                    required
                                    minLength={10}
                                    value={userForm.data.password}
                                    onChange={(e) => userForm.setData('password', e.target.value)}
                                    className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                                />
                                {userForm.errors.password && (
                                    <p role="alert" className="mt-1 text-[12px] text-crimson">
                                        {userForm.errors.password}
                                    </p>
                                )}
                            </div>
                        </div>
                        <button
                            type="submit"
                            disabled={userForm.processing}
                            className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                        >
                            {userForm.processing && <Loader2 className="size-4 animate-spin" />}
                            {userForm.processing ? 'Creating…' : 'Create team user'}
                        </button>
                    </form>
                </div>
            )}

            {tab === 'keys' && isAdmin && (
                <div
                    role="tabpanel"
                    id="ops-panel-keys"
                    aria-labelledby="ops-tab-keys"
                    className="grid gap-6 lg:grid-cols-[1.3fr_1fr]"
                >
                    <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
                        <table className="w-full border-collapse text-left text-[13px]">
                            <thead className="border-b border-line bg-surface-subtle text-[11px] font-semibold uppercase tracking-wider text-muted">
                                <tr>
                                    <th className="px-4 py-3">Name</th>
                                    <th className="px-4 py-3">Prefix</th>
                                    <th className="px-4 py-3">Role</th>
                                    <th className="px-4 py-3">Status</th>
                                    <th className="px-4 py-3 text-right">Action</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {(api_keys ?? []).length === 0 ? (
                                    <tr>
                                        <td colSpan={5} className="px-4 py-8 text-center text-muted">
                                            No automation API keys created yet. Generate one on the right to connect
                                            n8n.
                                        </td>
                                    </tr>
                                ) : (
                                    (api_keys ?? []).map((k) => (
                                        <tr key={k.id}>
                                            <td className="px-4 py-3 font-medium text-ink">{k.name}</td>
                                            <td className="px-4 py-3 font-mono text-[12px]">{k.key_prefix}…</td>
                                            <td className="px-4 py-3 text-[12px] font-medium text-ink-secondary">
                                                {formatRoleLabel(k.role)}
                                            </td>
                                            <td className="px-4 py-3">
                                                <StatusChip status={k.revoked_at ? 'revoked' : 'active'} />
                                            </td>
                                            <td className="px-4 py-3 text-right">
                                                {!k.revoked_at && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setRevokeKeyTarget(k)}
                                                        className="min-h-8 rounded border border-crimson/30 px-2.5 py-1 text-[11px] font-semibold text-crimson hover:bg-soft-crimson"
                                                    >
                                                        Revoke…
                                                    </button>
                                                )}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>

                    <form
                        onSubmit={handleCreateKey}
                        className="h-fit space-y-3.5 rounded-2xl border border-line bg-surface p-5"
                    >
                        <h2 className="text-[15px] font-bold text-ink">Create n8n / Automation API key</h2>
                        <div>
                            <label htmlFor="k-name" className="mb-1 block text-[12px] font-semibold text-ink-secondary">
                                Key name
                            </label>
                            <input
                                id="k-name"
                                required
                                value={keyForm.data.name}
                                onChange={(e) => keyForm.setData('name', e.target.value)}
                                placeholder="n8n-production"
                                className="w-full rounded-lg border border-line-strong px-3 py-2 text-[13px]"
                            />
                            {keyForm.errors.name && (
                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                    {keyForm.errors.name}
                                </p>
                            )}
                        </div>
                        <div>
                            <label htmlFor="k-role" className="mb-1 block text-[12px] font-semibold text-ink-secondary">
                                Scoped role
                            </label>
                            <select
                                id="k-role"
                                value={keyForm.data.role}
                                onChange={(e) => keyForm.setData('role', e.target.value as Role)}
                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-[13px]"
                            >
                                <option value="editor">Editor</option>
                                <option value="reviewer">Reviewer</option>
                                <option value="admin">Admin</option>
                            </select>
                            {keyForm.errors.role && (
                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                    {keyForm.errors.role}
                                </p>
                            )}
                        </div>
                        <button
                            type="submit"
                            disabled={keyForm.processing}
                            className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                        >
                            {keyForm.processing && <Loader2 className="size-4 animate-spin" />}
                            {keyForm.processing ? 'Generating…' : 'Generate API key'}
                        </button>
                    </form>
                </div>
            )}

            <ConfirmDialog
                open={Boolean(revokeKeyTarget)}
                tone="danger"
                title={revokeKeyTarget ? `Revoke API key "${revokeKeyTarget.name}"?` : 'Revoke API key?'}
                description="Revoking this key immediately stops any n8n workflows or automation scripts authenticating with it. This cannot be undone."
                confirmLabel={isPending('revoke-key') ? 'Revoking…' : 'Revoke key'}
                loading={isPending('revoke-key')}
                onCancel={() => setRevokeKeyTarget(null)}
                onConfirm={() => {
                    if (!revokeKeyTarget) return;
                    router.delete(`/admin/api-keys/${revokeKeyTarget.id}`, {
                        preserveScroll: true,
                        ...track('revoke-key', {
                            onFinish: () => setRevokeKeyTarget(null),
                        }),
                    });
                }}
            />

            <ConfirmDialog
                open={Boolean(deactivateUserTarget)}
                tone="danger"
                title={
                    deactivateUserTarget
                        ? `Deactivate ${deactivateUserTarget.full_name || deactivateUserTarget.email}?`
                        : 'Deactivate team member?'
                }
                description="Deactivating immediately ends their active Studio sessions and blocks sign-in until an admin reactivates the account."
                confirmLabel={isPending('deactivate-user') ? 'Deactivating…' : 'Deactivate user'}
                loading={isPending('deactivate-user')}
                onCancel={() => setDeactivateUserTarget(null)}
                onConfirm={() => {
                    if (!deactivateUserTarget) return;
                    router.patch(
                        `/admin/users/${deactivateUserTarget.id}`,
                        { is_active: false },
                        {
                            preserveScroll: true,
                            ...track('deactivate-user', {
                                onFinish: () => setDeactivateUserTarget(null),
                            }),
                        },
                    );
                }}
            />
        </StudioLayout>
    );
}
