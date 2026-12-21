import { Head, Link } from '@inertiajs/react';

interface Props {
    error: {
        status: number;
        message: string;
    };
}

export default function Error({ error }: Props) {
    return (
        <div className="flex min-h-screen items-center justify-center bg-canvas px-6 text-ink">
            <Head title={`${error.status} — CreatorOS`} />
            <main className="max-w-md rounded-2xl border border-line bg-surface p-7 shadow-xs">
                <div className="flex items-center gap-4">
                    <span className="border-r border-line pr-4 font-mono text-2xl font-medium text-ink">
                        {error.status}
                    </span>
                    <p className="text-[14px] text-ink-secondary">{error.message}</p>
                </div>
                <div className="mt-5">
                    <Link
                        href="/"
                        className="inline-flex items-center rounded-lg bg-ink px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-ink-secondary"
                    >
                        Return to Workbench
                    </Link>
                </div>
            </main>
        </div>
    );
}
