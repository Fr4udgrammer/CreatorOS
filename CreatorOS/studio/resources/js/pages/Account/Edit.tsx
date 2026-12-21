import { Head, useForm } from '@inertiajs/react';
import { KeyRound } from 'lucide-react';
import { type FormEvent } from 'react';
import StudioLayout from '../../layouts/StudioLayout';

export default function EditAccount() {
    const { data, setData, post, processing, errors, reset } = useForm({
        current_password: '',
        password: '',
    });

    function handleSubmit(e: FormEvent) {
        e.preventDefault();
        post('/account/password', {
            onSuccess: () => reset(),
        });
    }

    return (
        <StudioLayout activeNav="account">
            <Head title="Account Security — CreatorOS" />

            <div className="mx-auto max-w-lg rounded-2xl border border-line bg-surface p-6">
                <div className="mb-5 flex items-center gap-2.5">
                    <KeyRound className="size-5 text-forest" />
                    <div>
                        <h1 className="text-[18px] font-bold tracking-tight">Change Password</h1>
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
                        <input
                            id="current-password"
                            type="password"
                            required
                            value={data.current_password}
                            onChange={(e) => setData('current_password', e.target.value)}
                            className="w-full rounded-lg border border-line-strong px-3 py-2 text-[14px] focus:border-forest focus:outline-none"
                        />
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
                        <input
                            id="new-password"
                            type="password"
                            required
                            minLength={10}
                            value={data.password}
                            onChange={(e) => setData('password', e.target.value)}
                            className="w-full rounded-lg border border-line-strong px-3 py-2 text-[14px] focus:border-forest focus:outline-none"
                        />
                        {errors.password && (
                            <p role="alert" className="mt-1 text-[12px] text-crimson">
                                {errors.password}
                            </p>
                        )}
                    </div>

                    <button
                        type="submit"
                        disabled={processing}
                        className="inline-flex min-h-10 items-center justify-center rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark disabled:opacity-60"
                    >
                        {processing ? 'Updating…' : 'Update password'}
                    </button>
                </form>
            </div>
        </StudioLayout>
    );
}
