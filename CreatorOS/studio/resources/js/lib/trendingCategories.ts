import type { TrendingCategory } from '../types/creatoros';

export const FALLBACK_TRENDING_CATEGORIES: TrendingCategory[] = [
    {
        slug: 'all',
        label: 'All',
        niche: 'Trending explainers, finance, history, comedy, and tech',
        audience: 'Curious English-speaking adults',
    },
    {
        slug: 'finance',
        label: 'Finance',
        niche: 'Personal finance, investing, and money explainers',
        audience: 'Young adults and everyday earners',
        style_guide:
            'Plain-English money math, concrete real-world examples, balanced risk notes, zero get-rich-quick hype.',
        suggested_name: 'Money Made Clear',
    },
    {
        slug: 'jokes',
        label: 'Jokes',
        niche: 'Comedy, sharp jokes, and relatable humor shorts',
        audience: 'English-speaking comedy fans',
        style_guide:
            'Tight setup-punchline pacing, relatable everyday hooks, clean witty tone, strong visual timing.',
        suggested_name: 'Daily Punchline',
    },
    {
        slug: 'history',
        label: 'History',
        niche: 'Untold history, empires, and turning-point stories',
        audience: 'History buffs and curious adults',
        style_guide:
            'Narrative-first storytelling, primary historical sources, clear timelines, grounded maps and visuals.',
        suggested_name: 'Hidden History',
    },
    {
        slug: 'tech',
        label: 'Tech & AI',
        niche: 'AI tools, software, and future tech explainers',
        audience: 'Tech enthusiasts and builders',
        style_guide:
            'Clear visual metaphors, hands-on demos and benchmarks, hype-free takeaways, accurate terminology.',
        suggested_name: 'Tech Decoded',
    },
    {
        slug: 'science',
        label: 'Science',
        niche: 'Space, physics, and surprising science breakthroughs',
        audience: 'Curious English-speaking adults',
        style_guide:
            'Primary papers first, intuitive analogies, honest uncertainty notes, crisp diagrams and animations.',
        suggested_name: 'Curious Science',
    },
    {
        slug: 'psychology',
        label: 'Psychology',
        niche: 'Human behavior, habits, and cognitive biases',
        audience: 'Self-improvement and psychology readers',
        style_guide:
            'Evidence-based behavioral insights, relatable daily scenarios, empathetic tone, no pop-psych myths.',
        suggested_name: 'Mind Patterns',
    },
    {
        slug: 'business',
        label: 'Business',
        niche: 'Startup stories, business models, and market shifts',
        audience: 'Founders, professionals, and curious viewers',
        style_guide:
            'Sharp unit-economics breakdowns, clear cause-and-effect arcs, verified numbers, neutral analysis.',
        suggested_name: 'Business Unpacked',
    },
    {
        slug: 'mystery',
        label: 'Mystery',
        niche: 'Unsolved mysteries, strange events, and deep dives',
        audience: 'Documentary and storytelling fans',
        style_guide:
            'Measured documentary pacing, clearly separate facts from theories, respectful sourcing, atmospheric hooks.',
        suggested_name: 'Archive Mysteries',
    },
    {
        slug: 'health',
        label: 'Health',
        niche: 'Sleep, nutrition, and evidence-based wellness tips',
        audience: 'Health-conscious adults',
        style_guide:
            'Peer-reviewed health guidance, practical daily habits, transparent caveats, zero miracle-cure claims.',
        suggested_name: 'Everyday Health Lab',
    },
];
