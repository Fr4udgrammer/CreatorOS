import { Head, useForm } from '@inertiajs/react';
import { Eye, EyeOff, Loader2, Lock } from 'lucide-react';
import { type FormEvent, useState } from 'react';

export default function Login() {
    const [showPassword, setShowPassword] = useState(false);
    const { data, setData, post, processing, errors } = useForm({
        email: '',
        password: '',
        remember: true,
    });

    function handleSubmit(e: FormEvent) {
        e.preventDefault();
        post('/login', {
            preserveScroll: true,
        });
    }

    return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-12 text-ink">
            <Head title="Sign in — CreatorOS Studio" />

            <main className="w-full max-w-[420px] rounded-2xl border border-line bg-surface p-7 shadow-xs">
                <div className="mb-6 flex items-center gap-3">
                    <img src="/logo.png" alt="" aria-hidden="true" className="size-11 object-contain" />
                    <div>
                        <h1 className="text-[20px] font-bold tracking-tight text-ink">
                            Creator<span className="font-normal text-muted">OS</span> Studio
                        </h1>
                        <p className="text-[12px] text-muted">Editorial &amp; video production workspace</p>
                    </div>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                    <div>
                        <label
                            htmlFor="login-email"
                            className="mb-1.5 block text-[12px] font-semibold text-ink-secondary"
                        >
                            Workspace email
                        </label>
                        <input
                            id="login-email"
                            type="email"
                            autoComplete="username"
                            value={data.email}
                            onChange={(e) => setData('email', e.target.value)}
                            placeholder="you@studio.com"
                            required
                            className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-[14px] text-ink placeholder:text-muted focus-visible:border-forest"
                        />
                        {errors.email && (
                            <p role="alert" className="mt-1.5 text-[12px] font-medium text-crimson">
                                {errors.email}
                            </p>
                        )}
                    </div>

                    <div>
                        <label
                            htmlFor="login-password"
                            className="mb-1.5 block text-[12px] font-semibold text-ink-secondary"
                        >
                            Password
                        </label>
                        <div className="relative flex items-center">
                            <input
                                id="login-password"
                                type={showPassword ? 'text' : 'password'}
                                autoComplete="current-password"
                                value={data.password}
                                onChange={(e) => setData('password', e.target.value)}
                                placeholder="Enter your password"
                                required
                                className="w-full rounded-lg border border-line-strong bg-surface py-2.5 pr-11 pl-3 text-[14px] text-ink placeholder:text-muted focus-visible:border-forest"
                            />
                            <button
                                type="button"
                                onClick={() => setShowPassword((prev) => !prev)}
                                aria-label={showPassword ? 'Hide password' : 'Show password'}
                                aria-pressed={showPassword}
                                className="absolute right-1.5 inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-ink"
                            >
                                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                            </button>
                        </div>
                        {errors.password && (
                            <p role="alert" className="mt-1.5 text-[12px] font-medium text-crimson">
                                {errors.password}
                            </p>
                        )}
                    </div>

                    <label className="flex items-center gap-2 text-[13px] text-ink-secondary">
                        <input
                            type="checkbox"
                            checked={data.remember}
                            onChange={(e) => setData('remember', e.target.checked)}
                            className="size-4 rounded border-line-strong accent-forest"
                        />
                        <span>Keep me signed in on this device</span>
                    </label>

                    <button
                        type="submit"
                        disabled={processing}
                        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-forest px-4 py-2.5 text-[14px] font-semibold text-white transition hover:bg-forest-dark disabled:opacity-60"
                    >
                        {processing ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}
                        <span>{processing ? 'Signing in…' : 'Sign in'}</span>
                    </button>
                </form>

                <p className="mt-5 border-t border-line pt-4 text-[12px] text-muted">
                    Need an account or password reset? Contact your workspace administrator.
                </p>
            </main>
        </div>
    );
}
