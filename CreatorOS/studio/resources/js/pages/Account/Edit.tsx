import { Head, useForm, usePage } from '@inertiajs/react';
import { Eye, EyeOff, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import StudioLayout from '../../layouts/StudioLayout';
import { formatRoleLabel } from '../../lib/labels';
import type { SharedPageProps } from '../../types/creatoros';

const ROLE_DESCRIPTIONS: Record<string, string> = {
    admin: 'Full studio access, including team management, API keys, AI providers, plugins, and publishing.',
    editor: 'Create and edit channels, topics, research briefs, scripts, production assets, and video renders.',
    reviewer: 'Verify research claims, review/approve scripts, check asset licenses, and run Preflight QC.',
};

export default function EditAccount() {
    const user = usePage<SharedPageProps>().props.auth.user;
    const [showCurrent, setShowCurrent] = useState(false);
    const [showNew, setShowNew] = useState(false);
    const [confirmPassword, setConfirmPassword] = useState('');
    const [confirmError, setConfirmError] = useState<string | null>(null);

    const { data, setData, post, processing, errors, reset } = useForm({
        current_password: '',
        password: '',
    });

    function handleSubmit(e: FormEvent) {
        e.preventDefault();
        if (data.password !== confirmPassword) {
            setConfirmError('New password and confirmation do not match.');
            return;
        }
        setConfirmError(null);
        post('/account/password', {
            onSuccess: () => {
                reset();
                setConfirmPassword('');
            },
        });
    }

    return (
        <StudioLayout activeNav="account">
            <Head title="Account & Security — CreatorOS" />

            <div className="mx-auto max-w-xl space-y-5">
                <div>
                    <h1 className="text-[20px] font-bold tracking-tight text-ink">Account &amp; Security</h1>
                    <p className="text-[13px] text-muted">
                        Review your workspace permissions and update your sign-in password.
                    </p>
                </div>

                {user && (
                    <section className="rounded-2xl border border-line bg-surface p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                                <h2 className="text-[15px] font-bold text-ink">{user.full_name || user.email}</h2>
                                <p className="font-mono text-[12px] text-muted">{user.email}</p>
                            </div>
                            <span className="inline-flex items-center gap-1.5 rounded-md bg-soft-forest px-2.5 py-1 text-[12px] font-semibold text-forest-dark">
                                <ShieldCheck className="size-3.5" />
                                {formatRoleLabel(user.role)}
                            </span>
                        </div>
                        <p className="mt-2.5 rounded-xl bg-surface-subtle p-3 text-[12px] leading-relaxed text-ink-secondary">
                            {ROLE_DESCRIPTIONS[user.role] ?? 'Standard workspace access.'}
                        </p>
                    </section>
                )}

                <section className="rounded-2xl border border-line bg-surface p-6">
                    <div className="mb-5 flex items-center gap-2.5">
                        <KeyRound className="size-5 text-forest" />
                        <div>
                            <h2 className="text-[16px] font-bold tracking-tight text-ink">Change Password</h2>
                            <p className="text-[13px] text-muted">
                                Updating your password signs out all other active sessions.
                            </p>
                        </div>
                    </div>

                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div>
                            <label
                                htmlFor="current-password"
                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                            >
                                Current password
                            </label>
                            <div className="relative flex items-center">
                                <input
                                    id="current-password"
                                    type={showCurrent ? 'text' : 'password'}
                                    autoComplete="current-password"
                                    required
                                    value={data.current_password}
                                    onChange={(e) => setData('current_password', e.target.value)}
                                    className="w-full rounded-lg border border-line-strong py-2 pr-11 pl-3 text-[14px]"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowCurrent((prev) => !prev)}
                                    aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
                                    aria-pressed={showCurrent}
                                    className="absolute right-1.5 inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-ink"
                                >
                                    {showCurrent ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                                </button>
                            </div>
                            {errors.current_password && (
                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                    {errors.current_password}
                                </p>
                            )}
                        </div>

                        <div>
                            <label
                                htmlFor="new-password"
                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                            >
                                New password (min 10 characters)
                            </label>
                            <div className="relative flex items-center">
                                <input
                                    id="new-password"
                                    type={showNew ? 'text' : 'password'}
                                    autoComplete="new-password"
                                    required
                                    minLength={10}
                                    value={data.password}
                                    onChange={(e) => {
                                        setData('password', e.target.value);
                                        setConfirmError(null);
                                    }}
                                    className="w-full rounded-lg border border-line-strong py-2 pr-11 pl-3 text-[14px]"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowNew((prev) => !prev)}
                                    aria-label={showNew ? 'Hide new password' : 'Show new password'}
                                    aria-pressed={showNew}
                                    className="absolute right-1.5 inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-ink"
                                >
                                    {showNew ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                                </button>
                            </div>
                            {errors.password && (
                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                    {errors.password}
                                </p>
                            )}
                        </div>

                        <div>
                            <label
                                htmlFor="confirm-password"
                                className="mb-1 block text-[12px] font-semibold text-ink-secondary"
                            >
                                Confirm new password
                            </label>
                            <input
                                id="confirm-password"
                                type={showNew ? 'text' : 'password'}
                                autoComplete="new-password"
                                required
                                minLength={10}
                                value={confirmPassword}
                                onChange={(e) => {
                                    setConfirmPassword(e.target.value);
                                    setConfirmError(null);
                                }}
                                className="w-full rounded-lg border border-line-strong px-3 py-2 text-[14px]"
                            />
                            {confirmError && (
                                <p role="alert" className="mt-1 text-[12px] text-crimson">
                                    {confirmError}
                                </p>
                            )}
                        </div>

                        <button
                            type="submit"
                            disabled={processing}
                            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                        >
                            {processing && <Loader2 className="size-4 animate-spin" />}
                            <span>{processing ? 'Updating…' : 'Update password'}</span>
                        </button>
                    </form>
                </section>
            </div>
        </StudioLayout>
    );
}
