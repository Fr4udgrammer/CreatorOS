import { Head, Link } from '@inertiajs/react';
import { AlertTriangle, ArrowLeft, LogIn, RefreshCw } from 'lucide-react';

interface Props {
    error: {
        status: number;
        message: string;
    };
}

function resolveErrorCopy(status: number, fallbackMessage: string) {
    if (status === 401 || status === 419) {
        return {
            title: 'Your session expired',
            guidance: 'Sign in again to continue working in CreatorOS Studio.',
            showLogin: true,
            showRetry: false,
        };
    }
    if (status === 403) {
        return {
            title: 'Access restricted',
            guidance:
                fallbackMessage ||
                'Your workspace role does not have permission for this action. Ask an admin if you need editor or admin access.',
            showLogin: false,
            showRetry: false,
        };
    }
    if (status === 404) {
        return {
            title: 'Page or resource not found',
            guidance: 'The topic, project, or route may have been moved or removed.',
            showLogin: false,
            showRetry: false,
        };
    }
    if (status === 429) {
        return {
            title: 'Too many requests',
            guidance: 'Wait a moment before trying again so AI and studio rate limits can reset.',
            showLogin: false,
            showRetry: true,
        };
    }
    return {
        title: 'Something went wrong',
        guidance: fallbackMessage || 'An unexpected server error occurred. Retry the request or return to Workbench.',
        showLogin: false,
        showRetry: true,
    };
}

export default function Error({ error }: Props) {
    const info = resolveErrorCopy(error.status, error.message);

    return (
        <div className="flex min-h-screen items-center justify-center bg-canvas px-6 text-ink">
            <Head title={`${error.status} ${info.title} — CreatorOS`} />
            <main className="w-full max-w-md rounded-2xl border border-line bg-surface p-7 shadow-xs">
                <div className="flex items-start gap-3.5">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-soft-crimson text-crimson">
                        <AlertTriangle className="size-5" />
                    </div>
                    <div>
                        <span className="font-mono text-[12px] font-semibold text-muted">HTTP {error.status}</span>
                        <h1 className="mt-0.5 text-[18px] font-bold tracking-tight text-ink">{info.title}</h1>
                        <p className="mt-1.5 text-[13px] leading-relaxed text-ink-secondary">{info.guidance}</p>
                    </div>
                </div>

                <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                    {info.showLogin ? (
                        <Link
                            href="/login"
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark"
                        >
                            <LogIn className="size-4" />
                            Sign in again
                        </Link>
                    ) : (
                        <Link
                            href="/"
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-forest px-4 py-2 text-[13px] font-semibold text-white hover:bg-forest-dark"
                        >
                            Return to Workbench
                        </Link>
                    )}
                    {info.showRetry && (
                        <button
                            type="button"
                            onClick={() => window.location.reload()}
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-[13px] font-semibold text-ink-secondary hover:text-ink"
                        >
                            <RefreshCw className="size-3.5" />
                            Retry
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => window.history.back()}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 py-2 text-[13px] font-medium text-muted hover:text-ink"
                    >
                        <ArrowLeft className="size-3.5" />
                        Go back
                    </button>
                </div>
            </main>
        </div>
    );
}
