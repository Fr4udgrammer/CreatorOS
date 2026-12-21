import { ExternalLink, RefreshCw, TrendingUp } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { FALLBACK_TRENDING_CATEGORIES } from '../lib/trendingCategories';
import type { TrendingCategory, TrendingFeed, TrendingSuggestion } from '../types/creatoros';

interface TrendingIdeasPickerProps {
    currentNiche: string;
    onApply: (selection: { niche: string; audience: string }) => void;
}

export function TrendingIdeasPicker({ currentNiche, onApply }: TrendingIdeasPickerProps) {
    const [categories, setCategories] = useState<TrendingCategory[]>(FALLBACK_TRENDING_CATEGORIES);
    const [selectedCategory, setSelectedCategory] = useState<string>('all');
    const [suggestions, setSuggestions] = useState<TrendingSuggestion[]>([]);
    const [liveCount, setLiveCount] = useState<number>(0);
    const [loading, setLoading] = useState<boolean>(true);
    const [refreshing, setRefreshing] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);

    const loadTrending = useCallback(async (category: string, forceRefresh = false) => {
        if (forceRefresh) {
            setRefreshing(true);
        } else {
            setLoading(true);
        }
        setError(null);
        try {
            const params = new URLSearchParams({
                category,
                limit: '6',
            });
            if (forceRefresh) {
                params.set('refresh', '1');
            }
            const res = await fetch(`/topics/trending?${params.toString()}`, {
                headers: { Accept: 'application/json' },
            });
            if (!res.ok) {
                throw new Error('Could not load trending topics');
            }
            const data: TrendingFeed = await res.json();
            if (Array.isArray(data.categories) && data.categories.length > 0) {
                setCategories(data.categories);
            }
            setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
            setLiveCount(typeof data.live_count === 'number' ? data.live_count : 0);
        } catch {
            setError('Unable to refresh live trends.');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        void loadTrending('all', false);
    }, [loadTrending]);

    function handleCategoryClick(cat: TrendingCategory) {
        setSelectedCategory(cat.slug);
        if (cat.slug !== 'all') {
            onApply({ niche: cat.niche, audience: cat.audience });
        }
        void loadTrending(cat.slug, false);
    }

    function handleSuggestionClick(item: TrendingSuggestion) {
        onApply({ niche: item.niche, audience: item.audience });
    }

    const categoryLabel = (slug: string) =>
        categories.find((c) => c.slug === slug)?.label ?? (slug === 'all' ? 'Trending' : slug);

    return (
        <div className="rounded-xl border border-line bg-surface-subtle p-2.5">
            <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                    <TrendingUp className="size-3.5 text-forest" />
                    <span className="text-[12px] font-semibold text-ink">Trending content</span>
                    {liveCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-soft-forest px-1.5 py-0.5 font-mono text-[10px] font-medium text-forest-dark tabular-nums">
                            <span className="size-1.5 rounded-full bg-forest" />
                            {liveCount} live
                        </span>
                    )}
                </div>
                <button
                    type="button"
                    onClick={() => void loadTrending(selectedCategory, true)}
                    disabled={loading || refreshing}
                    aria-label="Refresh trending suggestions"
                    title="Refresh live trends"
                    className="inline-flex size-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-50"
                >
                    <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                </button>
            </div>

            <div className="mb-2 flex flex-wrap gap-1" role="group" aria-label="Trending categories">
                {categories.map((cat) => {
                    const active = selectedCategory === cat.slug;
                    return (
                        <button
                            key={cat.slug}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleCategoryClick(cat)}
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                                active
                                    ? 'bg-soft-forest font-semibold text-forest-dark ring-1 ring-forest/25'
                                    : 'bg-surface text-ink-secondary ring-1 ring-line hover:border-line-strong hover:text-ink'
                            }`}
                        >
                            {cat.label}
                        </button>
                    );
                })}
            </div>

            {error && (
                <p role="alert" className="mb-2 text-[11px] text-crimson">
                    {error}
                </p>
            )}

            <div className="slim-scroll max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
                {loading && suggestions.length === 0 ? (
                    <>
                        {[0, 1, 2].map((i) => (
                            <div
                                key={i}
                                className="h-[52px] animate-pulse rounded-lg border border-line bg-surface px-2.5 py-2"
                            />
                        ))}
                    </>
                ) : suggestions.length === 0 ? (
                    <p className="py-2 text-center text-[11px] text-muted">No suggestions right now.</p>
                ) : (
                    suggestions.map((item) => {
                        const isSelected = currentNiche.trim() === item.niche.trim();
                        return (
                            <div
                                key={`${item.category}-${item.source}-${item.title}`}
                                className={`group flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 transition-colors ${
                                    isSelected
                                        ? 'border-forest/40 bg-soft-forest/70'
                                        : 'border-line bg-surface hover:border-forest/30 hover:bg-soft-forest/30'
                                }`}
                            >
                                <button
                                    type="button"
                                    onClick={() => handleSuggestionClick(item)}
                                    className="min-w-0 flex-1 text-left"
                                >
                                    <span className="line-clamp-2 block text-[12px] leading-snug font-medium text-ink">
                                        {item.title}
                                    </span>
                                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted">
                                        {item.live && <span className="size-1.5 rounded-full bg-forest" />}
                                        <span className={item.live ? 'font-medium text-forest-dark' : ''}>
                                            {item.source}
                                        </span>
                                        {item.traffic && (
                                            <span className="font-mono tabular-nums">{item.traffic}</span>
                                        )}
                                        {!item.live && (
                                            <span className="rounded bg-surface-muted px-1 py-px text-ink-secondary">
                                                {categoryLabel(item.category)}
                                            </span>
                                        )}
                                    </span>
                                </button>
                                {item.url && (
                                    <a
                                        href={item.url}
                                        target="_blank"
                                        rel="noreferrer noopener"
                                        aria-label={`Open source for ${item.title}`}
                                        title="View trend source"
                                        onClick={(e) => e.stopPropagation()}
                                        className="mt-0.5 shrink-0 rounded p-0.5 text-muted opacity-70 transition-opacity hover:text-forest hover:opacity-100"
                                    >
                                        <ExternalLink className="size-3" />
                                    </a>
                                )}
                            </div>
                        );
                    })
                )}
            </div>
        </div>
    );
}
