import { Check, ExternalLink, RefreshCw, TrendingUp } from 'lucide-react';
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

    // Filter-only: browsing categories never silently overwrites typed niche/audience inputs.
    function handleCategoryChange(slug: string) {
        setSelectedCategory(slug);
        void loadTrending(slug, false);
    }

    const activeCategoryObj = categories.find((c) => c.slug === selectedCategory) ?? null;

    function handleSuggestionClick(item: TrendingSuggestion) {
        onApply({ niche: item.niche, audience: item.audience });
    }

    const categoryLabel = (slug: string) =>
        categories.find((c) => c.slug === slug)?.label ?? (slug === 'all' ? 'Trending' : slug);

    return (
        <div className="rounded-xl border border-line bg-surface-subtle p-3">
            <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                    <TrendingUp className="size-3.5 text-forest" />
                    <span className="text-[12px] font-semibold text-ink">Trending inspiration</span>
                </div>
                <button
                    type="button"
                    onClick={() => void loadTrending(selectedCategory, true)}
                    disabled={loading || refreshing}
                    aria-label="Refresh trending suggestions"
                    title="Refresh live trends"
                    className="inline-flex size-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-muted hover:text-ink disabled:opacity-50 max-sm:size-11"
                >
                    <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                </button>
            </div>

            <div className="mb-2.5 flex flex-wrap items-center gap-2">
                <label htmlFor="trending-category-filter" className="sr-only">
                    Filter trends by category
                </label>
                <select
                    id="trending-category-filter"
                    value={selectedCategory}
                    onChange={(e) => handleCategoryChange(e.target.value)}
                    className="min-h-9 flex-1 rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink"
                >
                    {categories.map((cat) => (
                        <option key={cat.slug} value={cat.slug}>
                            {cat.label}
                        </option>
                    ))}
                </select>
                {activeCategoryObj && activeCategoryObj.slug !== 'all' && (
                    <button
                        type="button"
                        onClick={() =>
                            onApply({ niche: activeCategoryObj.niche, audience: activeCategoryObj.audience })
                        }
                        className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-forest/30 bg-soft-forest px-2.5 py-1.5 text-[12px] font-semibold text-forest-dark hover:bg-forest hover:text-white"
                    >
                        <Check className="size-3.5" />
                        Use preset
                    </button>
                )}
            </div>

            {error && (
                <p role="alert" className="mb-2 text-[12px] text-crimson">
                    {error}
                </p>
            )}

            <div className="slim-scroll max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                {loading && suggestions.length === 0 ? (
                    <>
                        {[0, 1, 2].map((i) => (
                            <div
                                key={i}
                                className="h-[54px] animate-pulse rounded-lg border border-line bg-surface px-2.5 py-2"
                            />
                        ))}
                    </>
                ) : suggestions.length === 0 ? (
                    <p className="py-3 text-center text-[12px] text-muted">No suggestions available right now.</p>
                ) : (
                    suggestions.map((item) => {
                        const isSelected = currentNiche.trim() === item.niche.trim();
                        return (
                            <div
                                key={`${item.category}-${item.source}-${item.title}`}
                                className={`group flex items-start gap-1.5 rounded-lg border px-2.5 py-2 transition-colors ${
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
                                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                                        {item.live && (
                                            <span className="inline-flex items-center gap-1 rounded bg-soft-forest px-1.5 py-px font-semibold text-forest-dark">
                                                <span aria-hidden="true" className="size-1.5 rounded-full bg-forest" />
                                                Live
                                            </span>
                                        )}
                                        <span className={item.live ? 'font-medium text-ink-secondary' : ''}>
                                            {item.source}
                                        </span>
                                        {item.traffic && <span className="font-mono tabular-nums">{item.traffic}</span>}
                                        {!item.live && (
                                            <span className="rounded bg-surface-muted px-1.5 py-px text-ink-secondary">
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
                                        className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-muted hover:text-forest max-sm:size-11"
                                    >
                                        <ExternalLink className="size-3.5" />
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
