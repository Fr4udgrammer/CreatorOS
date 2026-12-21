/**
 * Full-bleed daylight 2D Cartoon Story explainer stage for CreatorOS media-runner.
 * Clean sky-blue storybook backdrop, original hand-inked cel-shaded characters,
 * tactile paper documents, wooden signposts, sweeping metaphor arrows,
 * bright vertical light-flare scene wipes, and bold yellow outlined word captions.
 *
 * 100% original characters & offline deterministic SVG (zero copyrighted IP,
 * zero external fetches, renders cleanly via window.__seekTo(t) at 24fps).
 */

function escHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ARCHETYPES = [
  'commuter_problem',
  'document_closeup',
  'crowd_path',
  'lightbulb_aha',
  'document_reveal',
  'signpost_duo',
];

function extractNumbers(text) {
  const matches = String(text || '').match(/(?:[$£€₱]\s?\d[\d,.]*(?:[kKmMbB])?|\d[\d,.]*%|\b\d{1,3}(?:,\d{3})+\b|\b\d+\s*(?:sec|secs|second|seconds|min|mins|years?|months?|days?)\b)/g);
  return matches ? matches.slice(0, 3) : [];
}

function shortenPhrase(raw, maxLen = 22) {
  const s = String(raw || '')
    .replace(/->|→|=>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  if (s.length <= maxLen) return s;
  const words = s.split(' ');
  let out = '';
  for (const w of words) {
    if ((out + ' ' + w).trim().length > maxLen) break;
    out = (out + ' ' + w).trim();
  }
  return out || s.slice(0, maxLen);
}

function detectCartoonNiche(text) {
  const low = String(text || '').toLowerCase();
  if (/\b(finance|money|rent|invest|stock|saving|savings|debt|tax|salary|paycheck|budget|bank|inflation|cost|price|loan|credit|asset|wealth|dollar|pound|peso|mortgage|compound)\b/.test(low)) return 'finance';
  if (/\b(joke|jokes|comedy|funny|laugh|punchline|humor|humour|stand-?up|skit|pun|roast)\b/.test(low)) return 'comedy';
  if (/\b(history|ancient|empire|war|king|queen|roman|egypt|treaty|century|historical)\b/.test(low)) return 'history';
  if (/\b(tech|ai|software|app|phone|battery|code|computer|chip|robot|cyber|data)\b/.test(low)) return 'tech';
  if (/\b(science|physics|space|atom|lab|energy|winter|cold|planet|chemistry)\b/.test(low)) return 'science';
  return 'general';
}

function pickArchetype(scene, idx, prevArchetype, totalScenes) {
  const text = `${scene.section || ''} ${(scene.on_screen_text || []).join(' ')} ${scene.spokenText || ''}`.toLowerCase();

  let picked = '';
  if (idx === 0) {
    picked = 'commuter_problem';
  } else if (idx === totalScenes - 1 && totalScenes >= 2) {
    picked = 'signpost_duo';
  } else if (/\b(rent|agreement|contract|bill|budget|tax|salary|cost|price|debt|loan|document|sheet|ledger|report|certificate|frozen|units|borrower|lender|terms)\b/.test(text) || /[$£€₱]\s?\d/.test(text)) {
    picked = prevArchetype === 'document_closeup' ? 'document_reveal' : 'document_closeup';
  } else if (/\b(idea|secret|realize|realise|trick|insight|why|smart|solution|answer|aha|think|brain|actually|understand|twist)\b/.test(text)) {
    picked = 'lightbulb_aha';
  } else if (/\b(most people|everyone|crowd|ahead|average|vs\.?|compare|instead|difference|path|journey|better|grow|beat|win)\b/.test(text)) {
    picked = 'crowd_path';
  } else if (/\b(rule|summary|takeaway|step|point|value|down|up|cheaper|higher|lower)\b/.test(text) || (scene.on_screen_text || []).length >= 2) {
    picked = 'signpost_duo';
  } else {
    picked = ARCHETYPES[idx % ARCHETYPES.length];
  }

  if (picked === prevArchetype) {
    const nextIdx = (ARCHETYPES.indexOf(picked) + 1) % ARCHETYPES.length;
    picked = ARCHETYPES[nextIdx];
  }
  return picked;
}

function buildCartoonPlan(scenes, title, channel, topic) {
  const globalNiche = detectCartoonNiche(`${title} ${channel?.name || ''} ${channel?.niche || ''} ${topic?.title || ''}`);
  let prev = '';
  return scenes.map((s, idx) => {
    const archetype = pickArchetype(s, idx, prev, scenes.length);
    prev = archetype;
    const rawText = `${s.spokenText || ''} ${s.section || ''} ${(s.on_screen_text || []).join(' ')}`;
    const niche = detectCartoonNiche(rawText) !== 'general' ? detectCartoonNiche(rawText) : globalNiche;
    const nums = extractNumbers(String(s.spokenText || '')) .length > 0
      ? extractNumbers(String(s.spokenText || ''))
      : extractNumbers(rawText);
    const onScreen = Array.isArray(s.on_screen_text) ? s.on_screen_text.filter(Boolean) : [];

    // Document title & line values
    let docTitle = 'KEY NOTE';
    let docLabelA = 'Topic';
    let docLabelB = 'Focus';
    let oldVal = '$750';
    let newVal = '$1,200';
    let hasStrike = true;
    let docSub = 'EST. SUMMARY';
    let docArrow = 'up';

    if (niche === 'finance') {
      if (/\brent\b/i.test(rawText)) {
        docTitle = 'RENT AGREEMENT';
        docLabelA = 'Tenant';
        docLabelB = 'Landlord';
        docSub = 'MONTHLY RENT:';
      } else if (/\b(loan|debt|borrow|credit|interest)\b/i.test(rawText)) {
        docTitle = 'LOAN TERMS';
        docLabelA = 'Borrower';
        docLabelB = 'Lender';
        docSub = 'FROZEN RATE:';
      } else if (/\b(invest|stock|compound|saving|portfolio)\b/i.test(rawText)) {
        docTitle = 'GROWTH SHEET';
        docLabelA = 'Deposit';
        docLabelB = 'Return';
        docSub = 'BALANCE:';
      } else {
        docTitle = 'MONEY REPORT';
        docLabelA = 'Income';
        docLabelB = 'Expenses';
        docSub = 'NET TOTAL:';
      }
      if (nums.length >= 2) {
        oldVal = nums[0];
        newVal = nums[1];
      } else if (nums.length === 1) {
        oldVal = '';
        newVal = nums[0];
        hasStrike = false;
      }
      if (/\b(drop|down|lower|loss|less|cut|shrink)\b/i.test(rawText)) docArrow = 'down';
    } else if (niche === 'comedy') {
      docTitle = 'JOKE FORMULA';
      docLabelA = 'Setup';
      docLabelB = 'Timing';
      docSub = 'WINDOW:';
      oldVal = '10s';
      newVal = nums[0] || '3s';
    } else if (niche === 'history') {
      docTitle = 'ARCHIVE RECORD';
      docLabelA = 'Era';
      docLabelB = 'Impact';
      docSub = 'KEY FACT:';
      oldVal = 'Myth';
      newVal = shortenPhrase(onScreen[0] || s.section || 'Fact', 12);
    } else if (niche === 'tech' || niche === 'science') {
      docTitle = 'FIELD REPORT';
      docLabelA = 'System';
      docLabelB = 'Result';
      docSub = 'MEASURED:';
      oldVal = nums[0] || '100%';
      newVal = nums[1] || shortenPhrase(onScreen[0] || 'Drop', 10);
      if (/\b(die|dies|drop|drain|cold|loss)\b/i.test(rawText)) docArrow = 'down';
    } else {
      docTitle = shortenPhrase((s.section || 'KEY BRIEF').toUpperCase(), 20);
      docLabelA = 'Before';
      docLabelB = 'After';
      docSub = 'TAKEAWAY:';
      oldVal = 'Old';
      newVal = shortenPhrase(onScreen[0] || 'Better', 10);
    }

    // Signpost 3 crisp short labels
    let signItems = [];
    if (onScreen.length >= 2) {
      signItems = onScreen.slice(0, 3).map((item, i) => ({
        label: shortenPhrase(item, 15),
        dir: i === 1 ? 'up' : 'down',
      }));
    } else if (niche === 'finance') {
      signItems = [
        { label: 'Savings Value', dir: 'down' },
        { label: 'Asset Value', dir: 'up' },
        { label: 'Debt Cost', dir: 'down' },
      ];
    } else if (niche === 'comedy') {
      signItems = [
        { label: 'Slow Intro', dir: 'down' },
        { label: 'Sharp Setup', dir: 'up' },
        { label: 'Long Pause', dir: 'down' },
      ];
    } else {
      const words = String(s.spokenText || s.section || '')
        .split(/[.,;!?]+/)
        .map((x) => shortenPhrase(x, 15))
        .filter((x) => x.length >= 3);
      signItems = [
        { label: words[0] || 'Old Habit', dir: 'down' },
        { label: words[1] || 'Core Shift', dir: 'up' },
        { label: words[2] || 'Wasted Effort', dir: 'down' },
      ];
    }

    // Big document reveal metric headline
    const revealBig = nums[0] || shortenPhrase(onScreen[0] || (niche === 'finance' ? '1,000' : 'KEY'), 9);
    const revealSub = shortenPhrase(
      (niche === 'finance' ? 'UNITS' : niche === 'comedy' ? 'TIMING' : s.section || 'NOTE').toUpperCase(),
      14
    );

    return {
      ...s,
      index: idx,
      cartoon: {
        archetype,
        niche,
        docTitle,
        docLabelA,
        docLabelB,
        docSub,
        oldVal,
        newVal,
        hasStrike: hasStrike && oldVal !== '' && oldVal !== newVal,
        docArrow,
        signItems,
        revealBig,
        revealSub,
        badgeText: shortenPhrase(onScreen[0] || s.section || '', 18),
      },
    };
  });
}

export function buildCartoonStageHTML({ title, format, width, height, totalDuration, scenes, channel, topic }) {
  const isVertical = height > width;
  const isSquare = width === height;
  const enrichedScenes = buildCartoonPlan(scenes, title, channel, topic);

  const payloadJson = JSON.stringify({
    title,
    format,
    width,
    height,
    isVertical,
    isSquare,
    totalDuration,
    scenes: enrichedScenes,
  }).replace(/</g, '\\u003c');

  // Logical SVG viewBox sized to exact aspect ratio so framing matches reference cleanly
  const vbW = isVertical ? 540 : isSquare ? 720 : 960;
  const vbH = isVertical ? 960 : isSquare ? 720 : 540;
  const groundY = isVertical ? 768 : isSquare ? 592 : 444;
  const captionBottomPct = isVertical ? 23 : isSquare ? 14 : 11;
  const captionSize = isVertical ? 52 : isSquare ? 48 : 50;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escHtml(title)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: #92b5c3;
    font-family: "DejaVu Sans", "Liberation Sans", "Noto Sans", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  #stage {
    position: relative;
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: linear-gradient(180deg, #8fb2c1 0%, #9abac7 68%, #a6c4cf 100%);
  }
  #world-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
  }

  /* Subtle tactile paper grain overlay (pure CSS repeating pattern, zero blur pass) */
  #grain {
    position: absolute;
    inset: 0;
    opacity: 0.045;
    pointer-events: none;
    background-image:
      radial-gradient(#1f2328 0.7px, transparent 0.7px),
      radial-gradient(#f8f4e8 0.6px, transparent 0.6px);
    background-size: 22px 22px;
    background-position: 0 0, 11px 11px;
  }

  /* Viral bold yellow outlined caption — floating cleanly with NO black box */
  #caption-wrap {
    position: absolute;
    left: 6%;
    right: 6%;
    bottom: ${captionBottomPct}%;
    display: flex;
    justify-content: center;
    align-items: center;
    pointer-events: none;
    z-index: 20;
  }
  #caption-word {
    font-family: "DejaVu Sans", "Liberation Sans", "Noto Sans", sans-serif;
    font-size: ${captionSize}px;
    font-weight: 900;
    font-style: italic;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    text-align: center;
    color: #ffe838;
    -webkit-text-stroke: ${isVertical ? 8 : 7}px #14171a;
    paint-order: stroke fill;
    text-shadow:
      0 4px 0 #14171a,
      0 7px 18px rgba(0, 0, 0, 0.30);
    line-height: 1.05;
    transform-origin: center;
  }

  /* Bright vertical light-flare wipe transition (like reference frame 5) */
  #flare-wipe {
    position: absolute;
    top: -10%;
    bottom: -10%;
    width: 120px;
    left: -180px;
    background: linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.92) 48%, rgba(255,255,255,0.96) 54%, rgba(255,255,255,0) 100%);
    pointer-events: none;
    z-index: 30;
    opacity: 0;
  }
</style>
</head>
<body>
<div id="stage">
  <svg id="world-svg" viewBox="0 0 ${vbW} ${vbH}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <radialGradient id="bulb-glow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#fff9b8" stop-opacity="0.92"/>
        <stop offset="45%" stop-color="#ffe97a" stop-opacity="0.45"/>
        <stop offset="100%" stop-color="#ffe97a" stop-opacity="0"/>
      </radialGradient>
      <filter id="soft-shadow" x="-15%" y="-15%" width="130%" height="130%">
        <feDropShadow dx="5" dy="7" stdDeviation="3" flood-color="#223038" flood-opacity="0.24"/>
      </filter>
    </defs>

    <!-- Drifting storybook clouds -->
    <g id="clouds-layer">
      <g class="cloud" data-bx="${Math.round(vbW * 0.08)}" data-by="${Math.round(vbH * 0.14)}" data-speed="7" data-scale="${isVertical ? 1.15 : 1.05}">
        <path d="M-95 28 C-95 2 -68 -14 -45 -8 C-34 -52 24 -64 46 -22 C66 -32 98 -16 98 16 C122 12 142 22 146 28 Z" fill="#f7f5ee" stroke="#dce5e7" stroke-width="2"/>
        <path d="M-86 24 L138 24 L142 28 L-92 28 Z" fill="#dce5e7" opacity="0.65"/>
      </g>
      <g class="cloud" data-bx="${Math.round(vbW * 0.88)}" data-by="${Math.round(vbH * 0.28)}" data-speed="5" data-scale="${isVertical ? 1.25 : 1.1}">
        <path d="M-125 32 C-112 22 -84 18 -64 20 C-56 -28 2 -48 34 -8 C52 -24 92 -18 102 18 L128 32 Z" fill="#f7f5ee" stroke="#dce5e7" stroke-width="2"/>
        <path d="M-112 27 L118 27 L124 32 L-118 32 Z" fill="#dce5e7" opacity="0.62"/>
      </g>
      <g class="cloud" data-bx="${Math.round(vbW * 0.16)}" data-by="${Math.round(vbH * 0.36)}" data-speed="3.5" data-scale="0.72" opacity="0.78">
        <path d="M-80 20 C-65 -14 -16 -24 6 -2 C24 -18 68 -8 76 20 Z" fill="#f7f5ee"/>
      </g>
    </g>

    <!-- Warm sand ground strip (toggled cleanly by scene archetype) -->
    <g id="ground-layer">
      <rect x="0" y="${groundY}" width="${vbW}" height="${vbH - groundY + 10}" fill="#d2c9b3"/>
      <line x1="0" y1="${groundY}" x2="${vbW}" y2="${groundY}" stroke="#afa68f" stroke-width="2.5"/>
    </g>

    <!-- Active scene illustration -->
    <g id="scene-layer"></g>
  </svg>

  <div id="grain"></div>
  <div id="caption-wrap"><div id="caption-word"></div></div>
  <div id="flare-wipe"></div>
</div>

<script>
const DATA = ${payloadJson};
const scenes = DATA.scenes;
const totalDur = Math.max(1, DATA.totalDuration);
const VBW = ${vbW};
const VBH = ${vbH};
const GROUND_Y = ${groundY};
const IS_VERT = DATA.isVertical;
const INK = '#1f2328';

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const easeOutCubic = (x) => 1 - Math.pow(1 - clamp(x), 3);
const easeOutBack = (x) => {
  const t = clamp(x);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Group words into punchy 1-2 word viral caption bursts synced to TTS timestamps
for (const s of scenes) {
  const words = Array.isArray(s.words) ? s.words : [];
  s._caps = words.map((w) => ({
    start: w.start,
    end: w.end,
    text: String(w.text || '').replace(/["“”]/g, '').trim(),
  })).filter((w) => w.text);
}

/* ==================== ORIGINAL HAND-INKED CARTOON CAST ==================== */

// 1. Everyday Commuter (slate-grey rolled-sleeve shirt, charcoal trousers, leather briefcase, tired eyes)
function drawWorkerSVG(id, x, y, scale) {
  return '<g id="' + id + '" data-x="' + x + '" data-y="' + y + '" data-scale="' + scale + '" transform="translate(' + x + ' ' + y + ') scale(' + scale + ')">' +
    '<ellipse cx="0" cy="146" rx="68" ry="13" fill="#2d3436" opacity="0.24"/>' +
    // Seamless hip/pelvis block connecting belt to legs (no gap)
    '<path d="M-32 48 L34 48 L36 78 L-30 78 Z" fill="#4f565b" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
    // Legs (walking stride)
    '<g class="wk-leg-l" transform="translate(-14 68)">' +
      '<path d="M-12 0 L-36 62 L-14 68 L12 8 Z" fill="#4b5257" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M-40 58 C-48 70 -30 82 -14 78 C-4 76 -4 66 -12 62 Z" fill="#6b5642" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
    '</g>' +
    '<g class="wk-leg-r" transform="translate(18 66)">' +
      '<path d="M-14 0 L-6 68 L22 68 L14 0 Z" fill="#575f66" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M-10 64 C-14 78 24 80 42 74 C48 72 44 60 22 60 Z" fill="#77614c" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
    '</g>' +
    // Briefcase in back hand
    '<g class="wk-case" transform="translate(56 42)">' +
      '<path d="M-12 -6 C-12 -18 14 -18 14 -6" fill="none" stroke="' + INK + '" stroke-width="5" stroke-linecap="round"/>' +
      '<rect x="-28" y="-4" width="60" height="58" rx="6" fill="#8b7359" stroke="' + INK + '" stroke-width="3"/>' +
      '<rect x="18" y="-4" width="14" height="58" rx="4" fill="#6d5843" stroke="' + INK + '" stroke-width="2.5"/>' +
      '<line x1="-22" y1="22" x2="14" y2="22" stroke="' + INK + '" stroke-width="2" opacity="0.5"/>' +
    '</g>' +
    // Back arm holding briefcase
    '<g transform="translate(30 -18)">' +
      '<path d="M-4 -4 L24 46 L14 54 L-12 10 Z" fill="#8b9499" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M12 44 L22 60 C24 68 12 72 8 64 L0 48 Z" fill="#f3d4b8" stroke="' + INK + '" stroke-width="2.8" stroke-linejoin="round"/>' +
    '</g>' +
    // Shirt torso + belt
    '<path d="M-30 -28 C-14 -36 16 -36 32 -24 L36 46 C18 54 -14 54 -34 46 Z" fill="#8f989e" stroke="' + INK + '" stroke-width="3.2" stroke-linejoin="round"/>' +
    '<path d="M-12 -32 L0 -10 L14 -32 L26 -24 L14 -2 L0 -14 L-16 -2 L-24 -22 Z" fill="#7c858b" stroke="' + INK + '" stroke-width="2.6" stroke-linejoin="round"/>' +
    // Shirt buttons
    '<line x1="2" y1="-8" x2="2" y2="44" stroke="' + INK + '" stroke-width="2" opacity="0.55"/>' +
    '<circle cx="6" cy="4" r="2.2" fill="' + INK + '"/><circle cx="6" cy="18" r="2.2" fill="' + INK + '"/><circle cx="6" cy="32" r="2.2" fill="' + INK + '"/>' +
    // Belt + buckle
    '<path d="M-32 42 L34 42 L34 52 L-32 52 Z" fill="#3a3f42" stroke="' + INK + '" stroke-width="2.6"/>' +
    '<rect x="-6" y="42" width="16" height="10" rx="2" fill="#cbd5d8" stroke="' + INK + '" stroke-width="2"/>' +
    // Front arm swung slightly down
    '<g class="wk-arm-f" transform="translate(-32 -16)">' +
      '<path d="M6 -6 L-24 38 L-4 46 L18 8 Z" fill="#858f94" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M-24 36 C-28 42 -26 52 -16 54 L-10 74 C-8 82 6 82 6 72 L-2 46 Z" fill="#f3d4b8" stroke="' + INK + '" stroke-width="2.8" stroke-linejoin="round"/>' +
    '</g>' +
    // Head + neck
    '<path d="M-12 -46 L-12 -24 Q2 -16 14 -24 L14 -46 Z" fill="#e8c3a5" stroke="' + INK + '" stroke-width="2.8"/>' +
    '<g class="wk-head" transform="translate(2 -82)">' +
      // Ear
      '<ellipse cx="-32" cy="4" rx="10" ry="13" fill="#edc9ab" stroke="' + INK + '" stroke-width="3"/>' +
      '<path d="M-34 0 Q-29 4 -33 9" fill="none" stroke="#b99072" stroke-width="2" stroke-linecap="round"/>' +
      // Face shape
      '<path d="M-26 -24 C-26 -46 28 -48 34 -20 C38 0 36 22 24 34 C10 46 -18 42 -26 24 C-32 10 -30 -8 -26 -24 Z" fill="#f6d8bd" stroke="' + INK + '" stroke-width="3.2"/>' +
      // Brown swept hair
      '<path d="M-32 -12 C-38 -36 -18 -54 10 -50 C34 -48 44 -34 36 -14 C28 -26 12 -30 -4 -24 C-16 -20 -22 -10 -24 2 Z" fill="#5e493b" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
      // Tired brows
      '<path d="M-12 -18 Q-2 -20 6 -24" fill="none" stroke="' + INK + '" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M16 -24 Q24 -22 30 -18" fill="none" stroke="' + INK + '" stroke-width="3" stroke-linecap="round"/>' +
      // Heavy eyelids + dark eye bags
      '<ellipse class="wk-eye" cx="-1" cy="-6" rx="7" ry="6" fill="#ffffff" stroke="' + INK + '" stroke-width="2.4"/>' +
      '<path d="M-8 -7 Q-1 -12 6 -7 L6 -4 L-8 -4 Z" fill="#e5be9e" stroke="' + INK + '" stroke-width="2"/>' +
      '<circle cx="1" cy="-3" r="2.6" fill="' + INK + '"/>' +
      '<ellipse class="wk-eye" cx="22" cy="-6" rx="6.5" ry="5.8" fill="#ffffff" stroke="' + INK + '" stroke-width="2.4"/>' +
      '<path d="M15 -7 Q22 -12 29 -7 L29 -4 L15 -4 Z" fill="#e5be9e" stroke="' + INK + '" stroke-width="2"/>' +
      '<circle cx="24" cy="-3" r="2.4" fill="' + INK + '"/>' +
      '<path d="M-6 5 Q0 8 6 5" fill="none" stroke="#b99072" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M17 5 Q22 7 27 4" fill="none" stroke="#b99072" stroke-width="2" stroke-linecap="round"/>' +
      // Nose
      '<path d="M11 -6 L16 10 Q10 15 4 11" fill="none" stroke="' + INK + '" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      // Slight frown
      '<path class="wk-mouth" d="M2 24 Q10 20 18 24" fill="none" stroke="' + INK + '" stroke-width="2.8" stroke-linecap="round"/>' +
    '</g>' +
  '</g>';
}

// 2. Friendly Recurring Cartoon Mentor ("Sam" — original cozy sage-green sweater mascot)
function drawMentorSVG(id, x, y, scale, pose, withMedal) {
  const isPointUp = pose === 'point_up';
  const isWalk = pose === 'walk';
  const armRight = isPointUp
    ? '<g class="mt-arm-r" transform="translate(-34 -18)">' +
        '<path d="M8 -8 L-34 -34 L-44 -78 L-26 -82 L-16 -46 L16 -16 Z" fill="#5e7f60" stroke="' + INK + '" stroke-width="3.2" stroke-linejoin="round"/>' +
        '<rect x="-46" y="-86" width="24" height="11" rx="4" fill="#4f6d51" stroke="' + INK + '" stroke-width="2.8"/>' +
        // Pointing hand
        '<g transform="translate(-36 -94)">' +
          '<path d="M-12 8 C-16 -6 -6 -16 6 -14 L6 -36 C6 -42 15 -42 15 -36 L15 -10 C22 -6 22 6 12 12 Z" fill="#f7dec4" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
        '</g>' +
      '</g>'
    : '<g class="mt-arm-r" transform="translate(-28 -16)">' +
        '<path d="M6 -6 C-12 18 -14 44 4 56 L16 42 C6 34 8 18 18 4 Z" fill="#567558" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
      '</g>';

  const medalSVG = withMedal
    ? '<g transform="translate(2 -14)">' +
        '<path d="M-18 -20 L0 12 L18 -20" fill="none" stroke="#3b6e9c" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<circle cx="0" cy="18" r="14" fill="#f4c430" stroke="' + INK + '" stroke-width="2.8"/>' +
        '<circle cx="0" cy="18" r="9.5" fill="none" stroke="#b98916" stroke-width="1.8"/>' +
      '</g>'
    : '';

  const legsSVG = isWalk
    ? '<g class="mt-leg-l" transform="translate(-8 66)">' +
        '<path d="M-14 0 L-44 46 L-22 58 L12 10 Z" fill="#a89a78" stroke="' + INK + '" stroke-width="3.2" stroke-linejoin="round"/>' +
        '<path d="M-50 42 C-62 56 -48 76 -26 70 L-20 56 Z" fill="#4f5659" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
      '</g>' +
      '<g class="mt-leg-r" transform="translate(14 66)">' +
        '<path d="M-10 0 L8 58 L30 58 L14 0 Z" fill="#9c8f6e" stroke="' + INK + '" stroke-width="3.2" stroke-linejoin="round"/>' +
        '<path d="M4 54 C2 70 36 74 44 60 C46 54 36 48 24 50 Z" fill="#5d6468" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
      '</g>'
    : '<g transform="translate(-14 66)">' +
        '<path d="M-16 0 L-16 62 L14 62 L12 0 Z" fill="#a89a78" stroke="' + INK + '" stroke-width="3.2" stroke-linejoin="round"/>' +
        '<path d="M-24 60 C-30 74 6 78 20 68 C22 62 12 56 0 56 Z" fill="#545b5f" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
      '</g>' +
      '<g transform="translate(18 66)">' +
        '<path d="M-14 0 L-12 62 L18 62 L16 0 Z" fill="#9e9170" stroke="' + INK + '" stroke-width="3.2" stroke-linejoin="round"/>' +
        '<path d="M-14 58 C-16 74 28 76 34 64 C36 58 24 54 10 56 Z" fill="#5d6468" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
      '</g>';

  return '<g id="' + id + '" data-x="' + x + '" data-y="' + y + '" data-scale="' + scale + '" transform="translate(' + x + ' ' + y + ') scale(' + scale + ')">' +
    '<ellipse cx="0" cy="142" rx="64" ry="12" fill="#2d3436" opacity="0.22"/>' +
    legsSVG +
    // Back arm tucked behind sweater
    '<path d="M26 -16 C48 2 52 28 38 48 L22 38 C30 24 28 10 18 0 Z" fill="#527054" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
    // Cozy sage-green knit sweater body
    '<path d="M-32 -28 C-12 -38 18 -38 36 -24 L42 52 C20 66 -20 66 -38 52 Z" fill="#638464" stroke="' + INK + '" stroke-width="3.4" stroke-linejoin="round"/>' +
    // Ribbed sweater hem
    '<path d="M-38 48 C-18 62 20 62 42 48 L40 62 C18 74 -18 74 -36 62 Z" fill="#547255" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
    // Turtleneck collar
    '<path d="M-24 -36 C-8 -28 12 -28 28 -36 L26 -20 C10 -12 -8 -12 -22 -20 Z" fill="#547255" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
    '<line x1="-10" y1="-32" x2="-10" y2="-16" stroke="' + INK + '" stroke-width="1.8" opacity="0.45"/>' +
    '<line x1="2" y1="-30" x2="2" y2="-14" stroke="' + INK + '" stroke-width="1.8" opacity="0.45"/>' +
    '<line x1="14" y1="-32" x2="14" y2="-16" stroke="' + INK + '" stroke-width="1.8" opacity="0.45"/>' +
    medalSVG +
    armRight +
    // Original friendly cartoon head (warm illustrated human presenter with glasses & expressive brows)
    '<g class="mt-head" transform="translate(2 -74)">' +
      // Ears
      '<ellipse cx="-38" cy="2" rx="10" ry="13" fill="#f0cba8" stroke="' + INK + '" stroke-width="3"/>' +
      '<ellipse cx="38" cy="2" rx="10" ry="13" fill="#f0cba8" stroke="' + INK + '" stroke-width="3"/>' +
      // Rounded expressive face
      '<path d="M-34 -16 C-34 -46 34 -46 36 -16 C38 14 28 38 0 40 C-28 38 -36 16 -34 -16 Z" fill="#fae2ca" stroke="' + INK + '" stroke-width="3.4"/>' +
      // Stylised warm dark-brown wavy hair
      '<path d="M-38 -10 C-42 -42 -12 -58 14 -54 C38 -50 44 -32 38 -10 C28 -26 12 -32 -8 -26 C-22 -22 -30 -16 -34 -4 Z" fill="#3a2f2a" stroke="' + INK + '" stroke-width="3.2" stroke-linejoin="round"/>' +
      '<path d="M-12 -50 Q0 -62 16 -52" fill="#3a2f2a" stroke="' + INK + '" stroke-width="3" stroke-linecap="round"/>' +
      // Confident brows
      '<path d="M-24 -16 Q-14 -24 -6 -17" fill="none" stroke="' + INK + '" stroke-width="3.6" stroke-linecap="round"/>' +
      '<path d="M6 -17 Q14 -24 24 -16" fill="none" stroke="' + INK + '" stroke-width="3.6" stroke-linecap="round"/>' +
      // Round modern glasses + lively eyes
      '<ellipse class="mt-eye" cx="-13" cy="-3" rx="8" ry="9" fill="#ffffff" stroke="' + INK + '" stroke-width="2.6"/>' +
      '<circle cx="-11" cy="-2" r="4" fill="#2c3e50"/><circle cx="-9.5" cy="-4" r="1.4" fill="#ffffff"/>' +
      '<ellipse class="mt-eye" cx="15" cy="-3" rx="8" ry="9" fill="#ffffff" stroke="' + INK + '" stroke-width="2.6"/>' +
      '<circle cx="17" cy="-2" r="4" fill="#2c3e50"/><circle cx="18.5" cy="-4" r="1.4" fill="#ffffff"/>' +
      '<path d="M-5 -3 Q1 -6 7 -3" fill="none" stroke="' + INK + '" stroke-width="2.4"/>' +
      // Friendly nose
      '<path d="M1 -2 L5 10 Q1 14 -3 10" fill="none" stroke="#c89b79" stroke-width="2.5" stroke-linecap="round"/>' +
      // Warm cheeks
      '<ellipse cx="-24" cy="11" rx="6" ry="3.5" fill="#e58c7e" opacity="0.35"/>' +
      '<ellipse cx="25" cy="11" rx="6" ry="3.5" fill="#e58c7e" opacity="0.35"/>' +
      // Lip-sync friendly smile / talking mouth
      '<g class="mt-mouth-open" opacity="0">' +
        '<path class="mt-mouth-shape" d="M-12 16 Q1 14 14 16 Q11 30 1 30 Q-10 30 -12 16 Z" fill="#c04b4b" stroke="' + INK + '" stroke-width="2.4"/>' +
        '<path d="M-8 17 Q1 19 10 17" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round"/>' +
      '</g>' +
      '<path class="mt-mouth-line" d="M-13 18 Q1 30 15 18" fill="none" stroke="' + INK + '" stroke-width="3.2" stroke-linecap="round"/>' +
    '</g>' +
  '</g>';
}

// 3. Smaller Curious Sidekick ("Pip" — warm ochre hoodie apprentice)
function drawSidekickSVG(id, x, y, scale) {
  return '<g id="' + id + '" data-x="' + x + '" data-y="' + y + '" data-scale="' + scale + '" transform="translate(' + x + ' ' + y + ') scale(' + scale + ')">' +
    '<ellipse cx="0" cy="72" rx="34" ry="8" fill="#2d3436" opacity="0.22"/>' +
    '<path d="M-12 36 L-12 66 L2 66 L2 36 Z" fill="#4f5b66" stroke="' + INK + '" stroke-width="2.8"/>' +
    '<path d="M4 36 L6 66 L20 66 L18 36 Z" fill="#46515c" stroke="' + INK + '" stroke-width="2.8"/>' +
    '<ellipse cx="-8" cy="68" rx="11" ry="6" fill="#6b5642" stroke="' + INK + '" stroke-width="2.4"/>' +
    '<ellipse cx="14" cy="68" rx="11" ry="6" fill="#6b5642" stroke="' + INK + '" stroke-width="2.4"/>' +
    // Cozy warm ochre hoodie torso
    '<path d="M-20 -4 C-10 -12 14 -12 22 -4 L24 38 C10 44 -10 44 -22 38 Z" fill="#d99b43" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>' +
    // Hands on hips curious pose
    '<path d="M-18 2 L-30 16 L-18 26" fill="none" stroke="' + INK + '" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M-18 2 L-30 16 L-18 26" fill="none" stroke="#d99b43" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M20 2 L30 16 L18 26" fill="none" stroke="' + INK + '" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M20 2 L30 16 L18 26" fill="none" stroke="#d99b43" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
    // Expressive big curious head looking up at mentor
    '<g class="sk-head" transform="translate(0 -30)">' +
      '<circle cx="0" cy="0" r="24" fill="#fae2ca" stroke="' + INK + '" stroke-width="3"/>' +
      '<path d="M-24 -2 C-24 -26 20 -28 24 -4 C12 -14 -8 -16 -22 -4 Z" fill="#6b442a" stroke="' + INK + '" stroke-width="2.8" stroke-linejoin="round"/>' +
      '<circle cx="-8" cy="-2" r="4.5" fill="' + INK + '"/><circle cx="-6.8" cy="-3.5" r="1.5" fill="#fff"/>' +
      '<circle cx="6" cy="-2" r="4.5" fill="' + INK + '"/><circle cx="7.2" cy="-3.5" r="1.5" fill="#fff"/>' +
      '<path d="M-10 10 Q-1 17 8 10" fill="none" stroke="' + INK + '" stroke-width="2.6" stroke-linecap="round"/>' +
    '</g>' +
  '</g>';
}

// 4. Crowd silhouettes walking along a path
function drawSilhouetteSVG(x, y, scale, fillCol) {
  return '<g transform="translate(' + x + ' ' + y + ') scale(' + scale + ')">' +
    '<circle cx="0" cy="-64" r="18" fill="' + fillCol + '" stroke="' + INK + '" stroke-width="2.6"/>' +
    '<path d="M-16 -42 C-16 -48 16 -48 16 -42 L20 2 L6 8 L-2 -18 L-10 8 L-22 2 Z" fill="' + fillCol + '" stroke="' + INK + '" stroke-width="2.6" stroke-linejoin="round"/>' +
    '<path d="M-12 2 L-24 54 L-8 56 L0 12 L10 56 L26 52 L14 2 Z" fill="' + fillCol + '" stroke="' + INK + '" stroke-width="2.6" stroke-linejoin="round"/>' +
  '</g>';
}

/* ==================== TACTILE HAND-DRAWN PROPS & SCENES ==================== */

function drawSceneContent(scene) {
  const c = scene.cartoon;
  const cx = VBW / 2;
  const cy = VBH / 2;
  const groundLayer = document.getElementById('ground-layer');

  if (c.archetype === 'commuter_problem') {
    groundLayer.setAttribute('opacity', '1');
    const wx = IS_VERT ? cx - 6 : cx - 120;
    const wy = GROUND_Y - 146 * (IS_VERT ? 1.48 : 1.05);
    const wScale = IS_VERT ? 1.48 : 1.05;
    const xPosX = IS_VERT ? cx - 72 : cx + 128;
    const xPosY = IS_VERT ? GROUND_Y - 498 : 178;
    const arrowX = IS_VERT ? cx - 120 : cx + 44;
    const arrowY = IS_VERT ? GROUND_Y - 410 : 210;
    return '' +
      // Hand-drawn bold red brush X
      '<g id="fx-red-x" data-x="' + xPosX + '" data-y="' + xPosY + '" transform="translate(' + xPosX + ' ' + xPosY + ')">' +
        '<path d="M-54 -56 L56 54" stroke="#df1b1b" stroke-width="22" stroke-linecap="round"/>' +
        '<path d="M52 -56 L-56 56" stroke="#df1b1b" stroke-width="22" stroke-linecap="round"/>' +
        '<path d="M-48 -50 L50 48" stroke="#ff3838" stroke-width="9" stroke-linecap="round" opacity="0.5"/>' +
      '</g>' +
      // Curved hand-drawn white arrow pointing to the worker
      '<g id="fx-arrow" transform="translate(' + arrowX + ' ' + arrowY + ')">' +
        '<path d="M-12 0 Q-56 54 -4 112" fill="none" stroke="#fafaf5" stroke-width="7.5" stroke-linecap="round"/>' +
        '<path d="M-24 102 L-2 114 L4 88" fill="none" stroke="#fafaf5" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</g>' +
      drawWorkerSVG('actor-worker', wx, wy, wScale);
  }

  if (c.archetype === 'document_closeup') {
    groundLayer.setAttribute('opacity', '0');
    const docW = IS_VERT ? 320 : 390;
    const docH = IS_VERT ? 404 : 374;
    const dx = cx - docW / 2;
    const dy = (IS_VERT ? cy - docH / 2 + 24 : cy - docH / 2);
    const arrowDir = c.docArrow === 'down'
      ? '<line x1="252" y1="210" x2="252" y2="306" stroke="' + INK + '" stroke-width="5.5" stroke-linecap="round"/><path d="M226 280 L252 308 L278 280" fill="none" stroke="' + INK + '" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>'
      : '<line x1="252" y1="308" x2="252" y2="210" stroke="' + INK + '" stroke-width="5.5" stroke-linecap="round"/><path d="M226 238 L252 210 L278 238" fill="none" stroke="' + INK + '" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>';

    return '<g id="fx-doc" data-cx="' + cx + '" data-cy="' + (dy + docH / 2) + '" filter="url(#soft-shadow)">' +
      '<g transform="translate(' + dx + ' ' + dy + ') scale(' + (docW / 320).toFixed(3) + ' ' + (docH / 404).toFixed(3) + ')">' +
        '<rect x="0" y="0" width="320" height="404" rx="4" fill="#f7f4e2" stroke="' + INK + '" stroke-width="3.2"/>' +
        '<text x="160" y="56" text-anchor="middle" font-size="26" font-weight="900" fill="' + INK + '" letter-spacing="0.4">' + esc(c.docTitle) + '</text>' +
        '<line x1="36" y1="68" x2="284" y2="68" stroke="' + INK + '" stroke-width="3"/>' +
        '<text x="36" y="106" font-size="14" font-weight="700" fill="#374151">' + esc(c.docLabelA) + '</text>' +
        '<line x1="122" y1="108" x2="278" y2="108" stroke="#6b7280" stroke-width="2"/>' +
        '<text x="36" y="138" font-size="14" font-weight="700" fill="#374151">' + esc(c.docLabelB) + '</text>' +
        '<line x1="122" y1="140" x2="278" y2="140" stroke="#6b7280" stroke-width="2"/>' +
        '<text x="36" y="182" font-size="17" font-weight="900" fill="' + INK + '">' + esc(c.docSub) + '</text>' +
        (c.hasStrike
          ? '<g id="fx-old-val">' +
              '<text x="36" y="232" font-size="40" font-weight="900" fill="' + INK + '">' + esc(c.oldVal) + '</text>' +
              '<line x1="38" y1="204" x2="' + Math.min(188, 38 + Math.max(82, String(c.oldVal).length * 24)) + '" y2="236" stroke="#dc2626" stroke-width="6" stroke-linecap="round"/>' +
              '<line x1="' + Math.min(188, 38 + Math.max(82, String(c.oldVal).length * 24)) + '" y1="200" x2="40" y2="238" stroke="#dc2626" stroke-width="6" stroke-linecap="round"/>' +
            '</g>' +
            '<text id="fx-new-val" x="36" y="294" font-size="48" font-weight="900" fill="' + INK + '">' + esc(c.newVal) + '</text>'
          : '<text id="fx-new-val" x="36" y="268" font-size="52" font-weight="900" fill="' + INK + '">' + esc(c.newVal) + '</text>') +
        arrowDir +
        '<text x="36" y="366" font-size="13" font-weight="700" fill="#4b5563">' + esc(c.badgeText ? 'Note: ' + c.badgeText : 'Updated figure shown above') + '</text>' +
      '</g>' +
    '</g>';
  }

  if (c.archetype === 'crowd_path') {
    groundLayer.setAttribute('opacity', '0');
    const pathPts = IS_VERT
      ? 'M-20 770 L560 520 L560 640 L-20 890 Z'
      : 'M-20 470 L980 245 L980 355 L-20 580 Z';
    const mx = IS_VERT ? 118 : 265;
    const my = IS_VERT ? 560 : 280;
    const mScale = IS_VERT ? 1.15 : 1.05;
    const sx = IS_VERT ? 390 : 665;
    const sy = IS_VERT ? 540 : 280;
    return '' +
      // Sweeping diagonal cream road/path
      '<path d="' + pathPts + '" fill="#f4efe0" stroke="#c8c2b0" stroke-width="2"/>' +
      // Giant white outlined forward arrow sweeping behind the mentor
      '<g id="fx-big-arrow" transform="translate(' + (IS_VERT ? 0 : 120) + ' ' + (IS_VERT ? 420 : 158) + ')">' +
        '<path d="M-20 76 L245 76 L245 24 L375 110 L245 196 L245 144 L-20 144 Z" fill="#fbfaf5" stroke="' + INK + '" stroke-width="4" stroke-linejoin="round"/>' +
      '</g>' +
      // Crowd silhouettes walking together
      drawSilhouetteSVG(sx, sy + 20, IS_VERT ? 0.96 : 0.92, '#c8c4bc') +
      drawSilhouetteSVG(sx + (IS_VERT ? 48 : 72), sy + 4, IS_VERT ? 0.90 : 0.88, '#f0ece1') +
      drawSilhouetteSVG(sx + (IS_VERT ? 92 : 136), sy - 10, IS_VERT ? 0.84 : 0.82, '#fbf8ee') +
      // Confident mentor wearing gold medal leading the way
      drawMentorSVG('actor-mentor', mx, my, mScale, 'walk', true);
  }

  if (c.archetype === 'lightbulb_aha') {
    groundLayer.setAttribute('opacity', '0');
    const mx = IS_VERT ? cx + 28 : cx - 10;
    const my = IS_VERT ? 625 : 378;
    const mScale = IS_VERT ? 2.02 : 1.48;
    const bx = IS_VERT ? cx - 22 : cx - 44;
    const by = IS_VERT ? 275 : 132;
    return '' +
      '<g id="fx-bulb" data-x="' + bx + '" data-y="' + by + '" transform="translate(' + bx + ' ' + by + ') scale(' + (IS_VERT ? 1.15 : 0.95) + ')">' +
        '<circle cx="0" cy="0" r="88" fill="url(#bulb-glow)"/>' +
        '<g stroke="#f6e078" stroke-width="2.5" stroke-linecap="round" opacity="0.85">' +
          '<line x1="0" y1="-64" x2="0" y2="-84"/>' +
          '<line x1="-44" y1="-44" x2="-60" y2="-60"/>' +
          '<line x1="44" y1="-44" x2="60" y2="-60"/>' +
          '<line x1="-60" y1="0" x2="-82" y2="0"/>' +
          '<line x1="60" y1="0" x2="82" y2="0"/>' +
          '<line x1="-40" y1="42" x2="-54" y2="56"/>' +
          '<line x1="40" y1="42" x2="54" y2="56"/>' +
        '</g>' +
        '<path d="M-34 -12 C-34 -50 34 -50 34 -12 C34 8 20 20 18 38 L-18 38 C-20 20 -34 8 -34 -12 Z" fill="#fff3a0" stroke="' + INK + '" stroke-width="3.2"/>' +
        '<path d="M-10 34 L-10 6 C-10 -6 -2 -6 -2 4 C-2 -6 6 -6 6 4 C6 -6 12 -6 12 6 L10 34" fill="none" stroke="' + INK + '" stroke-width="2.4" stroke-linejoin="round"/>' +
        '<rect x="-18" y="38" width="36" height="8" rx="3" fill="#9ca3af" stroke="' + INK + '" stroke-width="2.6"/>' +
        '<rect x="-15" y="46" width="30" height="8" rx="3" fill="#9ca3af" stroke="' + INK + '" stroke-width="2.6"/>' +
        '<path d="M-11 54 Q0 64 11 54 Z" fill="#6b7280" stroke="' + INK + '" stroke-width="2.6"/>' +
      '</g>' +
      drawMentorSVG('actor-mentor', mx, my, mScale, 'point_up', false);
  }

  if (c.archetype === 'document_reveal') {
    groundLayer.setAttribute('opacity', '0');
    const mx = IS_VERT ? cx + 80 : cx + 210;
    const my = IS_VERT ? 620 : 350;
    const docX = IS_VERT ? -20 : 88;
    const docY = IS_VERT ? 210 : 72;
    return '' +
      '<g id="fx-cert" transform="translate(' + docX + ' ' + docY + ') rotate(-4)" filter="url(#soft-shadow)">' +
        '<rect x="0" y="0" width="360" height="440" rx="4" fill="#f3ecd1" stroke="' + INK + '" stroke-width="3.2"/>' +
        '<rect x="16" y="16" width="328" height="408" fill="none" stroke="#85785c" stroke-width="2.2"/>' +
        '<text x="180" y="106" text-anchor="middle" font-size="68" font-weight="900" fill="' + INK + '">' + esc(c.revealBig) + '</text>' +
        '<text x="180" y="144" text-anchor="middle" font-size="24" font-weight="900" fill="#2d3436" letter-spacing="2">' + esc(c.revealSub) + '</text>' +
        '<line x1="48" y1="184" x2="312" y2="184" stroke="' + INK + '" stroke-width="2.5"/>' +
        '<circle cx="96" cy="240" r="18" fill="#638464" stroke="' + INK + '" stroke-width="2.8"/>' +
        '<path d="M88 240 L94 246 L105 233" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<text x="128" y="248" font-size="20" font-weight="900" fill="' + INK + '">KEY SHIFT</text>' +
        '<text x="48" y="306" font-size="14" font-weight="700" fill="#4b5563">' + esc(c.docLabelA.toUpperCase()) + ': _________________</text>' +
        '<text x="48" y="346" font-size="14" font-weight="700" fill="#4b5563">' + esc(c.docLabelB.toUpperCase()) + ': _________________</text>' +
        '<text x="48" y="386" font-size="14" font-weight="700" fill="#4b5563">STATUS: VERIFIED</text>' +
      '</g>' +
      drawMentorSVG('actor-mentor', mx, my, IS_VERT ? 1.55 : 1.32, 'explain', false);
  }

  // Default / Summary: signpost_duo (wooden signpost + confident mentor + curious sidekick)
  groundLayer.setAttribute('opacity', '0');
  const sx = IS_VERT ? 215 : 395;
  const sy = IS_VERT ? 520 : 185;
  const items = c.signItems || [];
  const a0 = items[0] || { label: 'Savings Value', dir: 'down' };
  const a1 = items[1] || { label: 'Asset Value', dir: 'up' };
  const a2 = items[2] || { label: 'Debt Cost', dir: 'down' };
  const arrowGlyph = (d) => d === 'up' ? '↑' : '↓';

  return '<g id="fx-signpost" transform="translate(' + sx + ' ' + sy + ')">' +
    // Wooden post & grass tufts
    '<rect x="108" y="28" width="26" height="286" fill="#9a7b56" stroke="' + INK + '" stroke-width="3"/>' +
    '<path d="M90 314 L96 296 L104 314 L112 292 L120 314 L132 298 L142 314" fill="none" stroke="#5e7f60" stroke-width="3.5" stroke-linecap="round"/>' +
    // Weathered plank board
    '<path d="M0 44 L240 44 L232 82 L242 122 L236 164 L4 166 L10 124 L0 84 Z" fill="#b7966e" stroke="' + INK + '" stroke-width="3.2" stroke-linejoin="round"/>' +
    '<line x1="10" y1="86" x2="232" y2="82" stroke="#7d6344" stroke-width="2.4" opacity="0.65"/>' +
    '<line x1="10" y1="126" x2="238" y2="122" stroke="#7d6344" stroke-width="2.4" opacity="0.65"/>' +
    // Nails
    '<circle cx="118" cy="64" r="3" fill="#4b5563"/><circle cx="118" cy="144" r="3" fill="#4b5563"/>' +
    // Floating crisp hand-drawn labels + bold ↑ / ↓ arrows above & on board
    '<text x="58" y="-18" text-anchor="middle" font-size="22" font-weight="800" fill="' + INK + '">' + esc(a0.label) + '</text>' +
    '<text x="58" y="26" text-anchor="middle" font-size="38" font-weight="900" fill="' + (a0.dir === 'up' ? '#166534' : INK) + '">' + arrowGlyph(a0.dir) + '</text>' +
    '<text x="200" y="16" text-anchor="middle" font-size="21" font-weight="800" fill="' + INK + '">' + esc(a1.label) + ' ' + arrowGlyph(a1.dir) + '</text>' +
    '<text x="120" y="114" text-anchor="middle" font-size="22" font-weight="800" fill="' + INK + '">' + esc(a2.label) + ' ' + arrowGlyph(a2.dir) + '</text>' +
  '</g>' +
  drawMentorSVG('actor-mentor', IS_VERT ? 130 : 275, IS_VERT ? 688 : 340, IS_VERT ? 1.18 : 1.06, 'explain', true) +
  drawSidekickSVG('actor-sidekick', IS_VERT ? 420 : 720, IS_VERT ? 758 : 408, IS_VERT ? 1.24 : 1.12);
}

/* ==================== DETERMINISTIC FRAME ENGINE ==================== */

const clouds = Array.from(document.querySelectorAll('#clouds-layer .cloud'));
const sceneLayer = document.getElementById('scene-layer');
const captionWordEl = document.getElementById('caption-word');
const flareWipeEl = document.getElementById('flare-wipe');

let renderedSceneIdx = -1;
let renderedCapIdx = -1;

function findActiveScene(t) {
  for (let i = scenes.length - 1; i >= 0; i--) {
    if (t >= scenes[i].start) return scenes[i];
  }
  return scenes[0];
}

window.__seekTo = function(tRaw) {
  const t = clamp(Number(tRaw) || 0, 0, totalDur);
  const scene = findActiveScene(t);
  const localT = Math.max(0, t - scene.start);
  const localDur = Math.max(0.5, scene.duration);

  // Slow peaceful cloud drift across sky
  for (const cl of clouds) {
    const bx = Number(cl.dataset.bx) || 0;
    const by = Number(cl.dataset.by) || 0;
    const speed = Number(cl.dataset.speed) || 5;
    const scale = Number(cl.dataset.scale) || 1;
    const x = bx + Math.sin(t * 0.12 + bx * 0.01) * (speed * 3);
    cl.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + by + ') scale(' + scale + ')');
  }

  // Swap scene illustration when entering a new beat
  if (scene.index !== renderedSceneIdx) {
    renderedSceneIdx = scene.index;
    renderedCapIdx = -1;
    sceneLayer.innerHTML = drawSceneContent(scene);
  }

  // Bright vertical light-flare wipe on scene transitions (skip scene 0)
  if (scene.index > 0 && localT < 0.42) {
    const wp = localT / 0.42;
    const leftPx = -160 + wp * (DATA.width + 320);
    flareWipeEl.style.left = leftPx.toFixed(1) + 'px';
    flareWipeEl.style.opacity = Math.sin(wp * Math.PI).toFixed(3);
  } else {
    flareWipeEl.style.opacity = '0';
  }

  // Real-time speech amplitude for lip-sync
  const envArr = Array.isArray(scene.envelope) ? scene.envelope : [];
  const voiceLocalT = localT - (scene.audioLeadIn || 0);
  let amp = 0.06;
  if (envArr.length > 0 && voiceLocalT >= 0) {
    const envIdx = Math.min(envArr.length - 1, Math.floor(voiceLocalT * (scene.envelopeFps || 20)));
    amp = envArr[envIdx] ?? 0.06;
  }
  const talkLevel = clamp((amp - 0.10) * 1.45, 0, 1);

  // Subtle living motion on props & characters
  const redX = document.getElementById('fx-red-x');
  if (redX) {
    const rx = Number(redX.dataset.x), ry = Number(redX.dataset.y);
    const pop = easeOutBack((localT - 0.18) / 0.42);
    redX.setAttribute('transform', 'translate(' + rx + ' ' + ry + ') scale(' + pop.toFixed(3) + ')');
  }
  const doc = document.getElementById('fx-doc');
  if (doc) {
    const p = easeOutBack(localT / 0.52);
    const cx = Number(doc.dataset.cx), cy = Number(doc.dataset.cy);
    doc.setAttribute('transform', 'translate(' + cx + ' ' + cy + ') scale(' + (0.88 + 0.12 * p).toFixed(3) + ') translate(' + (-cx) + ' ' + (-cy) + ')');
  }
  const bigArrow = document.getElementById('fx-big-arrow');
  if (bigArrow) {
    const slide = easeOutCubic(localT / 0.65);
    const baseY = IS_VERT ? 420 : 158;
    const baseX = IS_VERT ? 0 : 120;
    bigArrow.setAttribute('transform', 'translate(' + (baseX - (1 - slide) * 180).toFixed(1) + ' ' + baseY + ')');
  }
  const bulb = document.getElementById('fx-bulb');
  if (bulb) {
    const bx = Number(bulb.dataset.x), by = Number(bulb.dataset.y);
    const pulse = 1 + Math.sin(t * 4) * 0.05;
    const pop = easeOutBack((localT - 0.22) / 0.48);
    bulb.setAttribute('transform', 'translate(' + bx + ' ' + (by + Math.sin(t * 2.2) * 5).toFixed(1) + ') scale(' + ((IS_VERT ? 1.15 : 0.95) * pop * pulse).toFixed(3) + ')');
  }

  // Worker walk & breathing
  const worker = document.getElementById('actor-worker');
  if (worker) {
    const wx = Number(worker.dataset.x), wy = Number(worker.dataset.y), ws = Number(worker.dataset.scale);
    const bob = Math.abs(Math.sin(t * 2.6)) * 4;
    worker.setAttribute('transform', 'translate(' + (wx + Math.sin(t * 0.6) * 10).toFixed(1) + ' ' + (wy - bob).toFixed(1) + ') scale(' + ws + ')');
    const wh = worker.querySelector('.wk-head');
    if (wh) wh.setAttribute('transform', 'translate(2 -82) rotate(' + (Math.sin(t * 1.8) * 3).toFixed(1) + ')');
  }

  // Mentor lip-sync, blinks, head nod, and friendly bounce
  const mentor = document.getElementById('actor-mentor');
  if (mentor) {
    const mx = Number(mentor.dataset.x), my = Number(mentor.dataset.y), ms = Number(mentor.dataset.scale);
    const enter = easeOutCubic(localT / 0.45);
    const bob = Math.abs(Math.sin(t * 2.8)) * 4 + talkLevel * 2.5;
    mentor.setAttribute('transform', 'translate(' + (mx - (1 - enter) * 28).toFixed(1) + ' ' + (my - bob).toFixed(1) + ') scale(' + ms + ')');
    const mh = mentor.querySelector('.mt-head');
    if (mh) mh.setAttribute('transform', 'translate(2 -74) rotate(' + (Math.sin(t * 2.2) * 3.2 + talkLevel * Math.sin(t * 8) * 2).toFixed(1) + ')');
    const blink = (t % 3.6) > 3.42 ? 0.14 : 1;
    mentor.querySelectorAll('.mt-eye').forEach((e) => e.setAttribute('ry', (9 * blink).toFixed(2)));

    const mOpen = mentor.querySelector('.mt-mouth-open');
    const mLine = mentor.querySelector('.mt-mouth-line');
    if (mOpen && mLine) {
      if (talkLevel > 0.14) {
        mOpen.setAttribute('opacity', '0.96');
        mLine.setAttribute('opacity', '0.12');
      } else {
        mOpen.setAttribute('opacity', '0');
        mLine.setAttribute('opacity', '1');
      }
    }
  }

  // Sidekick gentle head nod
  const sidekick = document.getElementById('actor-sidekick');
  if (sidekick) {
    const sh = sidekick.querySelector('.sk-head');
    if (sh) sh.setAttribute('transform', 'translate(0 -30) rotate(' + (Math.sin(t * 2.4 + 0.8) * 5).toFixed(1) + ')');
  }

  // Punchy 1-word yellow outlined caption synced to voiceover
  const caps = scene._caps || [];
  let activeCapIdx = -1;
  if (caps.length > 0 && voiceLocalT >= -0.08) {
    for (let i = 0; i < caps.length; i++) {
      const nextS = i + 1 < caps.length ? caps[i + 1].start : scene.audioDuration + 0.5;
      if (voiceLocalT >= caps[i].start - 0.06 && voiceLocalT < nextS - 0.02) {
        activeCapIdx = i;
        break;
      }
    }
  }
  if (activeCapIdx >= 0) {
    const cap = caps[activeCapIdx];
    if (activeCapIdx !== renderedCapIdx) {
      renderedCapIdx = activeCapIdx;
      captionWordEl.textContent = cap.text;
    }
    const age = Math.max(0, voiceLocalT - cap.start);
    const pop = 1 + (1 - easeOutCubic(age / 0.14)) * 0.16;
    captionWordEl.style.opacity = '1';
    captionWordEl.style.transform = 'scale(' + pop.toFixed(3) + ')';
  } else {
    captionWordEl.style.opacity = '0';
  }
};

window.__seekTo(0);
</script>
</body>
</html>`;
}
