import { Head, router, useForm, usePage } from '@inertiajs/react';
import { Activity, Ban, Check, Copy, Cpu, Key, Shield, Users } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import StudioLayout from '../../layouts/StudioLayout';
import type { APIKey, AgentRun, AuditLog, CreatorJob, Role, SharedPageProps, User } from '../../types/creatoros';

interface Props {
    jobs: CreatorJob[];
    agent_runs: AgentRun[];
    audit_logs: AuditLog[];
    users: User[] | null;
    api_keys: APIKey[] | null;
}

export default function OpsIndex({ jobs, agent_runs, audit_logs, users, api_keys }: Props) {
    const page = usePage<SharedPageProps>();
    const currentUser = page.props.auth.user;
    const isAdmin = currentUser?.role === 'admin';
    const createdApiKey = typeof page.flash?.created_api_key === 'string' ? page.flash.created_api_key : null;

    const [tab, setTab] = useState<'jobs' | 'runs' | 'audit' | 'users' | 'keys'>('jobs');
    const [copied, setCopied] = useState(false);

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

    const tabs: { key: typeof tab; label: string; icon: typeof Activity; adminOnly?: boolean }[] = [
        { key: 'jobs', label: `Jobs (${jobs.length})`, icon: Activity },
        { key: 'runs', label: `Agent Runs (${agent_runs.length})`, icon: Cpu },
        { key: 'audit', label: `Audit Logs (${audit_logs.length})`, icon: Shield },
        { key: 'users', label: `Team (${users?.length ?? 0})`, icon: Users, adminOnly: true },
        { key: 'keys', label: `API Keys (${api_keys?.length ?? 0})`, icon: Key, adminOnly: true },
    ];

    return (
        <StudioLayout activeNav="ops">
            <Head title="Ops & Admin — CreatorOS" />

            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-[20px] font-bold tracking-tight">Operations, Telemetry &amp; Admin</h1>
                    <p className="text-[13px] text-muted">
                        Inspect PostgreSQL queue jobs, AI token/latency runs, audit events, and workspace access.
                    </p>
                </div>
                <button
                    type="button"
                    onClick={() => router.reload()}
                    className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink-secondary hover:bg-surface-subtle hover:text-ink"
                >
                    Refresh telemetry
                </button>
            </div>

            {createdApiKey && (
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-forest/30 bg-soft-forest p-4">
                    <div>
                        <p className="text-[13px] font-bold text-forest-dark">
                            New API key generated — copy it now, it is stored hashed and cannot be retrieved again:
                        </p>
                        <code className="mt-1 inline-block rounded bg-white px-2.5 py-1 font-mono text-[12px] text-ink">
                            {createdApiKey}
                        </code>
                    </div>
                    <button
                        type="button"
                        onClick={() => copyKey(createdApiKey)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-forest px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-forest-dark"
                    >
                        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        {copied ? 'Copied' : 'Copy key'}
                    </button>
                </div>
            )}

            <div className="mb-4 flex flex-wrap gap-1.5 rounded-xl border border-line bg-surface p-1.5">
                {tabs
                    .filter((t) => !t.adminOnly || isAdmin)
                    .map((t) => {
                        const Icon = t.icon;
                        const active = tab === t.key;
                        return (
                            <button
                                key={t.key}
                                type="button"
                                onClick={() => setTab(t.key)}
                                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                                    active
                                        ? 'bg-ink text-white'
                                        : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
                                }`}
                            >
                                <Icon className="size-3.5" />
                                <span>{t.label}</span>
                            </button>
                        );
                    })}
            </div>

            {tab === 'jobs' && (
                <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
                    <table className="w-full border-collapse text-left text-[13px]">
                        <thead className="border-b border-line bg-surface-subtle text-[11px] font-semibold uppercase tracking-wider text-muted">
                            <tr>
                                <th className="px-4 py-3">Type</th>
                                <th className="px-4 py-3">Status</th>
                                <th className="px-4 py-3">Provider</th>
                                <th className="px-4 py-3">Attempts</th>
                                <th className="px-4 py-3">Created by</th>
                                <th className="px-4 py-3">Created</th>
                                <th className="px-4 py-3 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {jobs.map((job) => (
                                <tr key={job.id} className="hover:bg-surface-subtle/60">
                                    <td className="px-4 py-3 font-mono text-[12px] font-medium">{job.job_type}</td>
                                    <td className="px-4 py-3">
                                        <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-medium">
                                            {job.status}
                                        </span>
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
                                    <td className="px-4 py-3 font-mono text-[12px] text-muted">
                                        {new Date(job.created_at).toLocaleString()}
                                    </td>
                                    <td className="px-4 py-3 text-right">
                                        {(job.status === 'queued' || job.status === 'running') && (
                                            <button
                                                type="button"
                                                onClick={() => router.post(`/jobs/${job.id}/cancel`)}
                                                className="inline-flex items-center gap-1 rounded border border-crimson/30 px-2 py-1 text-[11px] font-semibold text-crimson hover:bg-soft-crimson"
                                            >
                                                <Ban className="size-3" />
                                                Cancel
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {tab === 'runs' && (
                <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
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
                            {agent_runs.map((run) => (
                                <tr key={run.id} className="hover:bg-surface-subtle/60">
                                    <td className="px-4 py-3 font-medium">{run.agent_name}</td>
                                    <td className="px-4 py-3 font-mono text-[12px] text-ink-secondary">
                                        {run.provider_name ?? '—'} · {run.model_name ?? '—'}
                                    </td>
                                    <td className="px-4 py-3 font-mono text-[12px]">{run.status}</td>
                                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                                        {run.total_tokens ?? '—'}
                                    </td>
                                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                                        {run.duration_ms != null ? `${run.duration_ms}ms` : '—'}
                                    </td>
                                    <td className="px-4 py-3 font-mono text-[12px] text-muted">
                                        {new Date(run.started_at).toLocaleString()}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {tab === 'audit' && (
                <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
                    <table className="w-full border-collapse text-left text-[13px]">
                        <thead className="border-b border-line bg-surface-subtle text-[11px] font-semibold uppercase tracking-wider text-muted">
                            <tr>
                                <th className="px-4 py-3">Action</th>
                                <th className="px-4 py-3">Actor</th>
                                <th className="px-4 py-3">Entity</th>
                                <th className="px-4 py-3">IP</th>
                                <th className="px-4 py-3">Time</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {audit_logs.map((log) => (
                                <tr key={log.id} className="hover:bg-surface-subtle/60">
                                    <td className="px-4 py-3 font-mono text-[12px] font-medium">{log.action}</td>
                                    <td className="px-4 py-3 text-ink-secondary">
                                        <span className="mr-1.5 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px]">
                                            {log.actor_type}
                                        </span>
                                        {log.actor_label}
                                    </td>
                                    <td className="px-4 py-3 font-mono text-[12px] text-muted">
                                        {log.entity_type ? `${log.entity_type}:${log.entity_id ?? ''}` : '—'}
                                    </td>
                                    <td className="px-4 py-3 font-mono text-[12px] text-muted">
                                        {log.ip_address ?? '—'}
                                    </td>
                                    <td className="px-4 py-3 font-mono text-[12px] text-muted">
                                        {new Date(log.created_at).toLocaleString()}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {tab === 'users' && isAdmin && (
                <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
                    <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
                        <table className="w-full border-collapse text-left text-[13px]">
                            <thead className="border-b border-line bg-surface-subtle text-[11px] font-semibold uppercase tracking-wider text-muted">
                                <tr>
                                    <th className="px-4 py-3">User</th>
                                    <th className="px-4 py-3">Role</th>
                                    <th className="px-4 py-3">Status</th>
                                    <th className="px-4 py-3 text-right">Toggle</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {(users ?? []).map((u) => (
                                    <tr key={u.id}>
                                        <td className="px-4 py-3">
                                            <div className="font-semibold">{u.full_name || u.email}</div>
                                            <div className="font-mono text-[11px] text-muted">{u.email}</div>
                                        </td>
                                        <td className="px-4 py-3 font-mono text-[12px]">{u.role}</td>
                                        <td className="px-4 py-3">
                                            <span
                                                className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                                                    u.is_active
                                                        ? 'bg-soft-forest text-forest-dark'
                                                        : 'bg-soft-crimson text-crimson'
                                                }`}
                                            >
                                                {u.is_active ? 'Active' : 'Inactive'}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3 text-right">
                                            {u.id !== currentUser?.id && (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        router.patch(`/admin/users/${u.id}`, {
                                                            is_active: !u.is_active,
                                                        })
                                                    }
                                                    className="rounded border border-line px-2.5 py-1 text-[12px] font-medium hover:bg-surface-subtle"
                                                >
                                                    {u.is_active ? 'Deactivate' : 'Activate'}
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <form
                        onSubmit={handleCreateUser}
                        className="h-fit space-y-3.5 rounded-2xl border border-line bg-surface p-5"
                    >
                        <h2 className="text-[15px] font-bold">Add team member</h2>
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
                                    <option value="editor">editor</option>
                                    <option value="reviewer">reviewer</option>
                                    <option value="admin">admin</option>
                                </select>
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
                            className="w-full rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                        >
                            {userForm.processing ? 'Creating…' : 'Create team user'}
                        </button>
                    </form>
                </div>
            )}

            {tab === 'keys' && isAdmin && (
                <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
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
                                {(api_keys ?? []).map((k) => (
                                    <tr key={k.id}>
                                        <td className="px-4 py-3 font-medium">{k.name}</td>
                                        <td className="px-4 py-3 font-mono text-[12px]">{k.key_prefix}…</td>
                                        <td className="px-4 py-3 font-mono text-[12px]">{k.role}</td>
                                        <td className="px-4 py-3">
                                            {k.revoked_at ? (
                                                <span className="rounded bg-soft-crimson px-2 py-0.5 text-[11px] font-semibold text-crimson">
                                                    Revoked
                                                </span>
                                            ) : (
                                                <span className="rounded bg-soft-forest px-2 py-0.5 text-[11px] font-semibold text-forest-dark">
                                                    Active
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-4 py-3 text-right">
                                            {!k.revoked_at && (
                                                <button
                                                    type="button"
                                                    onClick={() => router.delete(`/admin/api-keys/${k.id}`)}
                                                    className="rounded border border-crimson/30 px-2.5 py-1 text-[11px] font-semibold text-crimson hover:bg-soft-crimson"
                                                >
                                                    Revoke
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <form
                        onSubmit={handleCreateKey}
                        className="h-fit space-y-3.5 rounded-2xl border border-line bg-surface p-5"
                    >
                        <h2 className="text-[15px] font-bold">Create n8n / Automation API key</h2>
                        <div>
                            <label htmlFor="k-name" className="mb-1 block text-[12px] font-semibold text-ink-secondary">
                                Key name
                            </label>
                            <input
                                id="k-name"
                                required
                                value={keyForm.data.name}
                                onChange={(e) => keyForm.setData('name', e.target.value)}
                                placeholder="n8n-prod"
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
                                <option value="editor">editor</option>
                                <option value="reviewer">reviewer</option>
                                <option value="admin">admin</option>
                            </select>
                        </div>
                        <button
                            type="submit"
                            disabled={keyForm.processing}
                            className="w-full rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                        >
                            {keyForm.processing ? 'Generating…' : 'Generate API key'}
                        </button>
                    </form>
                </div>
            )}
        </StudioLayout>
    );
}
