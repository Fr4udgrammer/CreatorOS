import { useCallback, useState } from 'react';

export interface ActionLifecycle {
    onStart?: () => void;
    onFinish?: () => void;
}

export function useActionPending() {
    const [pendingKeys, setPendingKeys] = useState<Set<string>>(() => new Set());

    const start = useCallback((key: string) => {
        setPendingKeys((prev) => {
            const next = new Set(prev);
            next.add(key);
            return next;
        });
    }, []);

    const finish = useCallback((key: string) => {
        setPendingKeys((prev) => {
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
        });
    }, []);

    const isPending = useCallback((key: string) => pendingKeys.has(key), [pendingKeys]);

    const track = useCallback(
        (key: string, extra?: ActionLifecycle): ActionLifecycle => ({
            onStart: () => {
                start(key);
                extra?.onStart?.();
            },
            onFinish: () => {
                finish(key);
                extra?.onFinish?.();
            },
        }),
        [start, finish],
    );

    return {
        isPending,
        anyPending: pendingKeys.size > 0,
        track,
    };
}
