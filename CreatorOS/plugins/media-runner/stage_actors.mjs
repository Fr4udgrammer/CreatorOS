/**
 * Deterministic SVG character + illustrated materials/props stage engine
 * for CreatorOS media-runner (runs purely offline inside Chromium at 24fps).
 */

const NICHE_PATTERNS = [
  { key: 'comedy', re: /\b(joke|jokes|comedy|funny|humor|humour|laugh|punchline|comedian|stand-?up|skit|meme|pun|roast|giggle|sitcom)\b/i },
  { key: 'finance', re: /\b(finance|money|invest|investing|stock|stocks|salary|paycheck|budget|saving|savings|debt|credit|bank|inflation|tax|mortgage|wealth|dollar|peso|etf|crypto|dividend)\b/i },
  { key: 'history', re: /\b(history|historical|ancient|empire|dynasty|century|war|wwii|ww1|roman|egypt|medieval|king|queen|treaty|civilization|revolution|archaeolog|museum|past)\b/i },
  { key: 'tech', re: /\b(ai|software|code|coding|app|apps|phone|smartphone|battery|laptop|computer|chip|cpu|cloud|cyber|hack|robot|algorithm|internet|tech|technology|data|server|model)\b/i },
  { key: 'science', re: /\b(science|physics|chemistry|biology|space|planet|mars|moon|galaxy|star|atom|quantum|molecule|energy|heat|cold|winter|gravity|fossil|ocean|rocket|telescope|lab|experiment)\b/i },
  { key: 'psychology', re: /\b(psychology|brain|mind|habit|dopamine|memory|attention|focus|procrastinat|bias|emotion|anxiety|stress|sleep|motivation|behavior|behaviour|cognitive|subconscious)\b/i },
  { key: 'mystery', re: /\b(mystery|unsolved|clue|detective|secret|hidden|disappear|missing|case|crime|heist|spy|conspiracy|archive|evidence|investigation)\b/i },
  { key: 'health', re: /\b(health|fitness|nutrition|diet|workout|heart|sleep|doctor|medicine|vitamin|wellness|recovery|posture|immune|body|breathing)\b/i },
];

export function detectStagePersona({ channel = {}, topic = {}, script = {} } = {}) {
  const channelText = `${channel?.name || ''} ${channel?.niche || ''} ${channel?.style_guide || ''}`;
  const topicText = `${topic?.title || ''} ${topic?.angle || ''} ${script?.title || ''}`;
  const allText = `${channelText} ${topicText}`;

  const isStickman = /\b(stickman|stick\s*figure|cartoon|sketch|doodle|whiteboard|animated?\s*stor|animation|funny|joke|jokes|comedy)\b/i.test(allText);

  let niche = 'explainer';
  for (const p of NICHE_PATTERNS) {
    if (p.re.test(topicText)) {
      niche = p.key;
      break;
    }
  }
  if (niche === 'explainer') {
    for (const p of NICHE_PATTERNS) {
      if (p.re.test(channelText)) {
        niche = p.key;
        break;
      }
    }
  }

  return {
    style: isStickman ? 'stickman' : 'presenter',
    niche,
  };
}

export function classifySceneStage(scene, persona, sceneIdx, totalScenes) {
  const text = `${scene?.section || ''} ${(scene?.on_screen_text || []).join(' ')} ${scene?.visual_brief || ''} ${scene?.spokenText || ''}`;
  const low = text.toLowerCase();

  // Detect scene-specific niche/material overrides so a multi-topic script shifts props naturally
  let theme = persona?.niche || 'explainer';
  for (const p of NICHE_PATTERNS) {
    if (p.re.test(low)) {
      theme = p.key;
      break;
    }
  }

  // Pick hero prop based on concrete words in the scene
  let prop = 'board';
  if (/\b(second|seconds|minute|minutes|hour|hours|time|timing|clock|deadline|wait|pause|delay)\b/.test(low)) {
    prop = 'stopwatch';
  } else if (/\b(mic|microphone|stage|stand-?up|audience|crowd|comedian|punchline|joke|jokes|laugh)\b/.test(low)) {
    prop = 'mic';
  } else if (/\b(coin|coins|cash|dollar|peso|money|price|cost|salary|paycheck|budget|saving)\b/.test(low)) {
    prop = 'coins';
  } else if (/\b(chart|graph|growth|market|stock|percent|%|profit|loss|compound|rate|rise|drop|trend)\b/.test(low)) {
    prop = 'chart';
  } else if (/\b(battery|charge|phone|smartphone|power|volt|winter|cold)\b/.test(low)) {
    prop = 'battery';
  } else if (/\b(laptop|code|software|app|ai|computer|algorithm|server|chip|screen)\b/.test(low)) {
    prop = 'laptop';
  } else if (/\b(scroll|ancient|empire|treaty|document|history|map|letter|record|archive)\b/.test(low)) {
    prop = 'scroll';
  } else if (/\b(atom|physics|quantum|electron|particle|energy|force|wave|science)\b/.test(low)) {
    prop = 'atom';
  } else if (/\b(lab|flask|chemical|reaction|biology|experiment|liquid|molecule|potion)\b/.test(low)) {
    prop = 'flask';
  } else if (/\b(brain|mind|memory|dopamine|habit|think|thought|psychology|bias|head)\b/.test(low)) {
    prop = 'brain';
  } else if (/\b(clue|mystery|secret|detective|search|find|hidden|investigat|look)\b/.test(low)) {
    prop = 'magnifier';
  } else if (/\b(heart|health|pulse|breath|fitness|sleep|energy)\b/.test(low)) {
    prop = 'heart';
  } else if (/\b(idea|insight|tip|trick|aha|spark|learn|discover)\b/.test(low)) {
    prop = 'lightbulb';
  } else {
    const defaultPropByTheme = {
      comedy: 'mic',
      finance: 'coins',
      history: 'scroll',
      tech: 'laptop',
      science: 'atom',
      psychology: 'brain',
      mystery: 'magnifier',
      health: 'heart',
      explainer: 'lightbulb',
    };
    prop = defaultPropByTheme[theme] || 'lightbulb';
  }

  // Pick complementary secondary material so scenes never feel sparse
  let secondaryProp = 'lightbulb';
  if (theme === 'comedy' && prop === 'stopwatch') secondaryProp = 'mic';
  else if (theme === 'comedy') secondaryProp = 'stopwatch';
  else if (theme === 'finance') secondaryProp = prop === 'coins' ? 'chart' : 'coins';
  else if (theme === 'history') secondaryProp = prop === 'scroll' ? 'pillar' : 'scroll';
  else if (theme === 'tech') secondaryProp = prop === 'battery' ? 'laptop' : 'gears';
  else if (theme === 'science') secondaryProp = prop === 'atom' ? 'flask' : 'atom';
  else if (theme === 'psychology') secondaryProp = prop === 'brain' ? 'lightbulb' : 'brain';
  else if (theme === 'mystery') secondaryProp = 'scroll';
  else if (theme === 'health') secondaryProp = 'stopwatch';
  else secondaryProp = prop === 'board' ? 'lightbulb' : 'board';

  // Make grounded props (like mic stand) stay on the stage floor, floating props stay elevated
  const groundedKinds = { mic: true, pillar: true, board: true, coins: true };
  if (groundedKinds[secondaryProp] && !groundedKinds[prop]) {
    const tmp = prop;
    prop = secondaryProp;
    secondaryProp = tmp;
  }

  // Mood & gesture choreography
  let mood = 'explaining';
  if (sceneIdx === 0) {
    mood = theme === 'comedy' ? 'laughing' : 'excited';
  } else if (sceneIdx === totalScenes - 1) {
    mood = 'celebrating';
  } else if (/\b(why|how|mystery|question|wonder|really|myth|wrong|trap|secret|random)\b/.test(low)) {
    mood = 'thinking';
  } else if (/\b(laugh|funny|joke|punchline|ha|hilarious|smile|comic)\b/.test(low)) {
    mood = 'laughing';
  } else if (/\b(warning|danger|mistake|fail|dies|drop|crash|lose|avoid|trap)\b/.test(low)) {
    mood = 'warning';
  } else if (/\b(win|grow|best|fix|solve|secret|hack|land|works|success|power)\b/.test(low)) {
    mood = 'excited';
  }

  const hasSecondActor =
    theme === 'comedy' ||
    scene?.visual?.kind === 'compare' ||
    /\b(audience|crowd|people|listener|someone|friend|everyone|they|others|boss|customer|vs\.?)\b/.test(low);

  // Short punchy callout bubble text
  let calloutText = '!';
  if (theme === 'comedy') {
    calloutText = mood === 'laughing' ? 'HA!' : mood === 'thinking' ? 'WAIT...' : '?!';
  } else if (mood === 'thinking') {
    calloutText = '?';
  } else if (mood === 'warning') {
    calloutText = '!!';
  } else if (mood === 'celebrating') {
    calloutText = 'YES!';
  } else if (theme === 'finance') {
    calloutText = '$';
  } else if (prop === 'stopwatch') {
    const secMatch = text.match(/\b(\d+)\s*(?:s|sec|secs|second|seconds)\b/i);
    calloutText = secMatch ? `${secMatch[1]}s` : 'TICK';
  } else {
    calloutText = 'AHA!';
  }

  return {
    theme,
    prop,
    secondaryProp,
    mood,
    hasSecondActor,
    calloutText,
  };
}

/**
 * Browser-side script snippet injected into stage.html to render & animate
 * crisp vector characters, lip-sync, gestures, and scene props deterministically.
 */
export const ACTOR_STAGE_RUNTIME_JS = String.raw`
function renderPropSVG(kind, x, y, scale, accent, accent2, textCol, cardBg, uid) {
  const s = scale || 1;
  const tx = 'translate(' + x + ' ' + y + ') scale(' + s + ')';
  if (kind === 'mic') {
    return '<g class="prop-item" data-prop="mic" transform="' + tx + '">' +
      '<ellipse cx="0" cy="118" rx="34" ry="8" fill="rgba(0,0,0,0.45)"/>' +
      '<path d="M-24 114 L24 114 L18 104 L-18 104 Z" fill="#1e2430" stroke="' + accent + '" stroke-width="2.5"/>' +
      '<line x1="0" y1="104" x2="0" y2="12" stroke="#dce2ef" stroke-width="5" stroke-linecap="round"/>' +
      '<path d="M-16 14 Q0 30 16 14" fill="none" stroke="' + accent2 + '" stroke-width="3.5" stroke-linecap="round"/>' +
      '<rect x="-15" y="-36" width="30" height="48" rx="15" fill="' + cardBg + '" stroke="' + textCol + '" stroke-width="3"/>' +
      '<line x1="-11" y1="-22" x2="11" y2="-22" stroke="' + accent + '" stroke-width="2" stroke-linecap="round"/>' +
      '<line x1="-12" y1="-12" x2="12" y2="-12" stroke="' + accent + '" stroke-width="2" stroke-linecap="round"/>' +
      '<line x1="-11" y1="-2" x2="11" y2="-2" stroke="' + accent + '" stroke-width="2" stroke-linecap="round"/>' +
      '<circle cx="-5" cy="-26" r="2.5" fill="' + accent2 + '" opacity="0.8"/>' +
      '<g class="prop-mic-waves" opacity="0.85">' +
        '<path d="M-26 -24 Q-36 -12 -26 0" fill="none" stroke="' + accent + '" stroke-width="2.5" stroke-linecap="round"/>' +
        '<path d="M26 -24 Q36 -12 26 0" fill="none" stroke="' + accent + '" stroke-width="2.5" stroke-linecap="round"/>' +
        '<path d="M-36 -31 Q-50 -12 -36 7" fill="none" stroke="' + accent2 + '" stroke-width="2" stroke-linecap="round" opacity="0.65"/>' +
        '<path d="M36 -31 Q50 -12 36 7" fill="none" stroke="' + accent2 + '" stroke-width="2" stroke-linecap="round" opacity="0.65"/>' +
      '</g>' +
    '</g>';
  }
  if (kind === 'stopwatch') {
    return '<g class="prop-item" data-prop="stopwatch" transform="' + tx + '">' +
      '<rect x="-10" y="-58" width="20" height="10" rx="3" fill="' + accent2 + '"/>' +
      '<rect x="-4" y="-49" width="8" height="9" fill="#dce2ef"/>' +
      '<path d="M26 -35 L35 -44" stroke="' + accent + '" stroke-width="6" stroke-linecap="round"/>' +
      '<circle cx="0" cy="0" r="44" fill="' + cardBg + '" stroke="' + textCol + '" stroke-width="4"/>' +
      '<circle cx="0" cy="0" r="36" fill="none" stroke="' + accent + '" stroke-width="2.5" stroke-dasharray="14 6" opacity="0.55"/>' +
      '<line x1="0" y1="-32" x2="0" y2="-26" stroke="' + textCol + '" stroke-width="3" stroke-linecap="round"/>' +
      '<line x1="32" y1="0" x2="26" y2="0" stroke="' + textCol + '" stroke-width="3" stroke-linecap="round"/>' +
      '<line x1="0" y1="32" x2="0" y2="26" stroke="' + textCol + '" stroke-width="3" stroke-linecap="round"/>' +
      '<line x1="-32" y1="0" x2="-26" y2="0" stroke="' + textCol + '" stroke-width="3" stroke-linecap="round"/>' +
      '<g class="prop-clock-hand"><line x1="0" y1="4" x2="0" y2="-27" stroke="' + accent + '" stroke-width="4" stroke-linecap="round"/></g>' +
      '<circle cx="0" cy="0" r="5" fill="' + accent2 + '"/>' +
    '</g>';
  }
  if (kind === 'coins') {
    return '<g class="prop-item" data-prop="coins" transform="' + tx + '">' +
      '<ellipse cx="0" cy="36" rx="52" ry="12" fill="rgba(0,0,0,0.42)"/>' +
      '<g transform="translate(-22 8)">' +
        '<path d="M-24 0 L-24 22 A24 8 0 0 0 24 22 L24 0 Z" fill="#b45309" stroke="#fde68a" stroke-width="2"/>' +
        '<ellipse cx="0" cy="0" rx="24" ry="8" fill="#fbbf24" stroke="#fef3c7" stroke-width="2"/>' +
        '<path d="M-24 -14 L-24 0 A24 8 0 0 0 24 0 L24 -14 Z" fill="#d97706" stroke="#fde68a" stroke-width="2"/>' +
        '<ellipse cx="0" cy="-14" rx="24" ry="8" fill="#fcd34d" stroke="#fffbeb" stroke-width="2"/>' +
      '</g>' +
      '<g class="prop-float" transform="translate(22 -4)">' +
        '<path d="M-24 0 L-24 34 A24 8 0 0 0 24 34 L24 0 Z" fill="#b45309" stroke="#fde68a" stroke-width="2"/>' +
        '<ellipse cx="0" cy="0" rx="24" ry="8" fill="#fbbf24" stroke="#fef3c7" stroke-width="2"/>' +
        '<path d="M-24 -16 L-24 0 A24 8 0 0 0 24 0 L24 -16 Z" fill="#d97706" stroke="#fde68a" stroke-width="2"/>' +
        '<ellipse cx="0" cy="-16" rx="24" ry="8" fill="#fcd34d" stroke="#fffbeb" stroke-width="2"/>' +
        '<path d="M-24 -32 L-24 -16 A24 8 0 0 0 24 -16 L24 -32 Z" fill="#b45309" stroke="#fde68a" stroke-width="2"/>' +
        '<ellipse cx="0" cy="-32" rx="24" ry="8" fill="#fde047" stroke="#fffbeb" stroke-width="2"/>' +
        '<text x="0" y="-28" text-anchor="middle" font-size="11" font-weight="900" fill="#78350f">$</text>' +
      '</g>' +
    '</g>';
  }
  if (kind === 'chart') {
    return '<g class="prop-item" data-prop="chart" transform="' + tx + '">' +
      '<rect x="-56" y="-42" width="112" height="82" rx="14" fill="' + cardBg + '" stroke="' + textCol + '" stroke-width="2.5" opacity="0.96"/>' +
      '<line x1="-40" y1="24" x2="42" y2="24" stroke="rgba(255,255,255,0.35)" stroke-width="2"/>' +
      '<rect class="prop-bar" data-bi="0" x="-34" y="4" width="14" height="20" rx="3" fill="' + accent2 + '" opacity="0.85"/>' +
      '<rect class="prop-bar" data-bi="1" x="-14" y="-8" width="14" height="32" rx="3" fill="' + accent + '"/>' +
      '<rect class="prop-bar" data-bi="2" x="6" y="-18" width="14" height="42" rx="3" fill="' + accent2 + '"/>' +
      '<rect class="prop-bar" data-bi="3" x="26" y="-30" width="14" height="54" rx="3" fill="' + accent + '"/>' +
      '<path d="M-32 0 L-8 -12 L12 -22 L38 -36" fill="none" stroke="' + textCol + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<polygon points="38,-36 28,-35 34,-26" fill="' + textCol + '"/>' +
    '</g>';
  }
  if (kind === 'scroll') {
    return '<g class="prop-item" data-prop="scroll" transform="' + tx + '">' +
      '<rect x="-38" y="-40" width="76" height="80" rx="6" fill="#f5e6c8" stroke="#b45309" stroke-width="3"/>' +
      '<rect x="-46" y="-48" width="92" height="14" rx="7" fill="#d97706" stroke="#78350f" stroke-width="2.5"/>' +
      '<rect x="-46" y="34" width="92" height="14" rx="7" fill="#d97706" stroke="#78350f" stroke-width="2.5"/>' +
      '<line x1="-24" y1="-20" x2="24" y2="-20" stroke="#78350f" stroke-width="3.5" stroke-linecap="round"/>' +
      '<line x1="-24" y1="-6" x2="18" y2="-6" stroke="#92400e" stroke-width="3" stroke-linecap="round"/>' +
      '<line x1="-24" y1="8" x2="22" y2="8" stroke="#92400e" stroke-width="3" stroke-linecap="round"/>' +
      '<circle cx="16" cy="22" r="8" fill="' + accent + '" stroke="#7f1d1d" stroke-width="2"/>' +
    '</g>';
  }
  if (kind === 'pillar') {
    return '<g class="prop-item" data-prop="pillar" transform="' + tx + '">' +
      '<polygon points="-44,-34 0,-56 44,-34" fill="' + cardBg + '" stroke="' + textCol + '" stroke-width="2.5" opacity="0.9"/>' +
      '<rect x="-34" y="-34" width="68" height="10" rx="2" fill="' + accent2 + '" opacity="0.85"/>' +
      '<rect x="-26" y="-24" width="12" height="62" fill="#e7e5e4" stroke="#78716c" stroke-width="2"/>' +
      '<rect x="-6" y="-24" width="12" height="62" fill="#f5f5f4" stroke="#78716c" stroke-width="2"/>' +
      '<rect x="14" y="-24" width="12" height="62" fill="#e7e5e4" stroke="#78716c" stroke-width="2"/>' +
      '<rect x="-40" y="38" width="80" height="12" rx="3" fill="' + accent + '" opacity="0.9"/>' +
    '</g>';
  }
  if (kind === 'battery') {
    return '<g class="prop-item" data-prop="battery" transform="' + tx + '">' +
      '<rect x="-30" y="-48" width="60" height="96" rx="12" fill="' + cardBg + '" stroke="' + textCol + '" stroke-width="3.5"/>' +
      '<rect x="-12" y="-58" width="24" height="10" rx="3" fill="' + textCol + '"/>' +
      '<rect class="prop-batt-fill" x="-20" y="-4" width="40" height="42" rx="6" fill="' + accent + '"/>' +
      '<rect x="-20" y="-36" width="40" height="12" rx="4" fill="rgba(255,255,255,0.16)"/>' +
      '<rect x="-20" y="-20" width="40" height="12" rx="4" fill="rgba(255,255,255,0.16)"/>' +
      '<polygon points="4,-24 -8,2 2,2 -4,24 12,-4 2,-4" fill="#fde047" stroke="#78350f" stroke-width="1.5"/>' +
    '</g>';
  }
  if (kind === 'laptop') {
    return '<g class="prop-item" data-prop="laptop" transform="' + tx + '">' +
      '<rect x="-50" y="-36" width="100" height="64" rx="8" fill="' + cardBg + '" stroke="' + textCol + '" stroke-width="3"/>' +
      '<rect x="-42" y="-28" width="84" height="48" rx="4" fill="rgba(0,0,0,0.48)"/>' +
      '<line x1="-32" y1="-16" x2="10" y2="-16" stroke="' + accent + '" stroke-width="4" stroke-linecap="round"/>' +
      '<line x1="-32" y1="-4" x2="28" y2="-4" stroke="' + accent2 + '" stroke-width="3.5" stroke-linecap="round"/>' +
      '<line x1="-32" y1="8" x2="18" y2="8" stroke="' + textCol + '" stroke-width="3.5" stroke-linecap="round" opacity="0.75"/>' +
      '<path d="M-64 28 L64 28 L54 40 L-54 40 Z" fill="#cbd5e1" stroke="' + textCol + '" stroke-width="2"/>' +
    '</g>';
  }
  if (kind === 'gears') {
    return '<g class="prop-item" data-prop="gears" transform="' + tx + '">' +
      '<g class="prop-spin" transform="translate(-16 -6)">' +
        '<circle cx="0" cy="0" r="24" fill="' + cardBg + '" stroke="' + accent + '" stroke-width="6" stroke-dasharray="10 6"/>' +
        '<circle cx="0" cy="0" r="10" fill="' + accent2 + '"/>' +
      '</g>' +
      '<g class="prop-spin-rev" transform="translate(24 18)">' +
        '<circle cx="0" cy="0" r="16" fill="' + cardBg + '" stroke="' + textCol + '" stroke-width="5" stroke-dasharray="7 5"/>' +
        '<circle cx="0" cy="0" r="6" fill="' + accent + '"/>' +
      '</g>' +
    '</g>';
  }
  if (kind === 'atom') {
    return '<g class="prop-item" data-prop="atom" transform="' + tx + '">' +
      '<ellipse cx="0" cy="0" rx="48" ry="18" fill="none" stroke="' + accent + '" stroke-width="3" opacity="0.88"/>' +
      '<ellipse cx="0" cy="0" rx="48" ry="18" fill="none" stroke="' + accent2 + '" stroke-width="3" opacity="0.82" transform="rotate(60)"/>' +
      '<ellipse cx="0" cy="0" rx="48" ry="18" fill="none" stroke="' + textCol + '" stroke-width="2.5" opacity="0.68" transform="rotate(-60)"/>' +
      '<circle cx="0" cy="0" r="11" fill="' + accent + '"/>' +
      '<circle cx="0" cy="0" r="5" fill="' + textCol + '"/>' +
      '<circle class="prop-electron-0" cx="48" cy="0" r="5.5" fill="' + textCol + '"/>' +
      '<circle class="prop-electron-1" cx="-24" cy="40" r="5.5" fill="' + accent2 + '"/>' +
    '</g>';
  }
  if (kind === 'flask') {
    return '<g class="prop-item" data-prop="flask" transform="' + tx + '">' +
      '<rect x="-12" y="-44" width="24" height="24" rx="3" fill="' + cardBg + '" stroke="' + textCol + '" stroke-width="3"/>' +
      '<rect x="-16" y="-48" width="32" height="7" rx="3" fill="' + textCol + '"/>' +
      '<path d="M-12 -20 L-36 32 Q-38 42 -26 42 L26 42 Q38 42 36 32 L12 -20 Z" fill="' + cardBg + '" stroke="' + textCol + '" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M-24 10 Q0 18 24 10 L32 30 Q33 36 25 36 L-25 36 Q-33 36 -32 30 Z" fill="' + accent + '" opacity="0.82"/>' +
      '<circle class="prop-bubble-0" cx="-8" cy="24" r="4" fill="#ffffff" opacity="0.85"/>' +
      '<circle class="prop-bubble-1" cx="8" cy="14" r="3" fill="' + accent2 + '" opacity="0.9"/>' +
      '<circle class="prop-bubble-2" cx="2" cy="-52" r="4.5" fill="' + accent + '" opacity="0.75"/>' +
    '</g>';
  }
  if (kind === 'brain') {
    return '<g class="prop-item" data-prop="brain" transform="' + tx + '">' +
      '<path d="M-6 -34 C-28 -36 -40 -18 -34 -2 C-46 10 -36 30 -18 30 C-10 38 6 38 14 30 C34 32 46 12 34 -2 C40 -18 26 -36 6 -34 C2 -42 -2 -42 -6 -34 Z" fill="' + accent + '" opacity="0.22" stroke="' + textCol + '" stroke-width="3"/>' +
      '<line x1="0" y1="-32" x2="0" y2="30" stroke="' + accent2 + '" stroke-width="2.5" stroke-dasharray="4 4"/>' +
      '<path d="M-22 -12 Q-10 -20 -6 -6" fill="none" stroke="' + textCol + '" stroke-width="2.5" stroke-linecap="round"/>' +
      '<path d="M22 -12 Q10 -20 6 -6" fill="none" stroke="' + textCol + '" stroke-width="2.5" stroke-linecap="round"/>' +
      '<path d="M-20 12 Q-8 4 -6 16" fill="none" stroke="' + accent + '" stroke-width="2.5" stroke-linecap="round"/>' +
      '<path d="M20 12 Q8 4 6 16" fill="none" stroke="' + accent + '" stroke-width="2.5" stroke-linecap="round"/>' +
      '<circle class="prop-glow-dot" cx="-16" cy="-12" r="4" fill="' + accent2 + '"/>' +
      '<circle class="prop-glow-dot" cx="16" cy="8" r="4" fill="' + accent + '"/>' +
    '</g>';
  }
  if (kind === 'magnifier') {
    return '<g class="prop-item" data-prop="magnifier" transform="' + tx + '">' +
      '<line x1="20" y1="20" x2="48" y2="48" stroke="' + accent2 + '" stroke-width="11" stroke-linecap="round"/>' +
      '<circle cx="-4" cy="-4" r="32" fill="' + cardBg + '" stroke="' + textCol + '" stroke-width="4.5"/>' +
      '<circle cx="-4" cy="-4" r="24" fill="' + accent + '" opacity="0.18"/>' +
      '<path d="M-18 -14 Q-12 -22 -2 -20" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" opacity="0.7"/>' +
      '<text x="-4" y="6" text-anchor="middle" font-size="26" font-weight="900" fill="' + accent + '">?</text>' +
    '</g>';
  }
  if (kind === 'heart') {
    return '<g class="prop-item" data-prop="heart" transform="' + tx + '">' +
      '<path d="M0 36 C-48 4 -48 -36 -20 -36 C-6 -36 0 -22 0 -22 C0 -22 6 -36 20 -36 C48 -36 48 4 0 36 Z" fill="' + accent + '" opacity="0.28" stroke="' + accent + '" stroke-width="3.5"/>' +
      '<path d="M-34 0 L-16 0 L-8 -18 L2 20 L12 -8 L18 0 L34 0" fill="none" stroke="' + textCol + '" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</g>';
  }
  if (kind === 'board') {
    return '<g class="prop-item" data-prop="board" transform="' + tx + '">' +
      '<line x1="-26" y1="24" x2="-38" y2="62" stroke="#94a3b8" stroke-width="5" stroke-linecap="round"/>' +
      '<line x1="26" y1="24" x2="38" y2="62" stroke="#94a3b8" stroke-width="5" stroke-linecap="round"/>' +
      '<rect x="-52" y="-42" width="104" height="68" rx="10" fill="' + cardBg + '" stroke="' + textCol + '" stroke-width="3"/>' +
      '<line x1="-34" y1="-20" x2="18" y2="-20" stroke="' + accent + '" stroke-width="5" stroke-linecap="round"/>' +
      '<line x1="-34" y1="-4" x2="32" y2="-4" stroke="' + textCol + '" stroke-width="3.5" stroke-linecap="round" opacity="0.8"/>' +
      '<line x1="-34" y1="10" x2="8" y2="10" stroke="' + accent2 + '" stroke-width="3.5" stroke-linecap="round"/>' +
      '<circle cx="28" cy="10" r="8" fill="' + accent + '"/>' +
    '</g>';
  }
  // default: lightbulb
  return '<g class="prop-item" data-prop="lightbulb" transform="' + tx + '">' +
    '<g class="prop-rays" stroke="' + accent2 + '" stroke-width="3.5" stroke-linecap="round">' +
      '<line x1="0" y1="-58" x2="0" y2="-46"/>' +
      '<line x1="-38" y1="-42" x2="-30" y2="-34"/>' +
      '<line x1="38" y1="-42" x2="30" y2="-34"/>' +
      '<line x1="-48" y1="-10" x2="-38" y2="-10"/>' +
      '<line x1="48" y1="-10" x2="38" y2="-10"/>' +
    '</g>' +
    '<path d="M-24 -6 C-24 -28 24 -28 24 -6 C24 8 14 16 12 28 L-12 28 C-14 16 -24 8 -24 -6 Z" fill="' + accent2 + '" opacity="0.26" stroke="' + textCol + '" stroke-width="3"/>' +
    '<path d="M-7 10 L0 -4 L7 10" fill="none" stroke="' + accent + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<rect x="-12" y="29" width="24" height="7" rx="3" fill="#cbd5e1"/>' +
    '<rect x="-9" y="38" width="18" height="6" rx="3" fill="#94a3b8"/>' +
  '</g>';
}

function renderCharacterSVG(id, x, y, scale, styleMode, accent, accent2, strokeCol, flip) {
  const isPresenter = styleMode === 'presenter';
  const dir = flip ? -1 : 1;
  return '<g id="' + id + '" class="stage-actor" data-x="' + x + '" data-y="' + y + '" data-scale="' + scale + '" data-flip="' + dir + '" transform="translate(' + x + ' ' + y + ') scale(' + (scale * dir) + ' ' + scale + ')">' +
    '<ellipse cx="0" cy="116" rx="44" ry="11" fill="rgba(0,0,0,0.42)"/>' +
    '<g class="actor-body">' +
      // Legs
      '<g class="actor-leg-l" transform="translate(-10 42)">' +
        '<line x1="0" y1="0" x2="-12" y2="70" stroke="' + strokeCol + '" stroke-width="8" stroke-linecap="round"/>' +
        '<line x1="-12" y1="70" x2="-2" y2="71" stroke="' + strokeCol + '" stroke-width="8" stroke-linecap="round"/>' +
      '</g>' +
      '<g class="actor-leg-r" transform="translate(10 42)">' +
        '<line x1="0" y1="0" x2="12" y2="70" stroke="' + strokeCol + '" stroke-width="8" stroke-linecap="round"/>' +
        '<line x1="12" y1="70" x2="23" y2="71" stroke="' + strokeCol + '" stroke-width="8" stroke-linecap="round"/>' +
      '</g>' +
      // Torso (stickman spine vs presenter jacket silhouette)
      (isPresenter
        ? '<path d="M-24 -26 Q0 -34 24 -26 L20 44 Q0 50 -20 44 Z" fill="' + accent + '" opacity="0.92" stroke="' + strokeCol + '" stroke-width="4" stroke-linejoin="round"/>' +
          '<path d="M-9 -28 L0 -8 L9 -28" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linejoin="round"/>' +
          '<circle cx="0" cy="8" r="3" fill="#ffffff" opacity="0.85"/>' +
          '<circle cx="0" cy="24" r="3" fill="#ffffff" opacity="0.85"/>'
        : '<line x1="0" y1="-26" x2="0" y2="44" stroke="' + strokeCol + '" stroke-width="9" stroke-linecap="round"/>' +
          '<path d="M-6 -22 L0 -8 L6 -22 L0 -18 Z" fill="' + accent + '"/>' +
          '<line x1="0" y1="-16" x2="0" y2="8" stroke="' + accent + '" stroke-width="4" stroke-linecap="round"/>') +
      // Back arm
      '<g class="actor-arm-l" transform="translate(-14 -20)">' +
        '<line x1="0" y1="0" x2="-30" y2="26" stroke="' + strokeCol + '" stroke-width="7.5" stroke-linecap="round"/>' +
        '<line x1="-30" y1="26" x2="-46" y2="4" stroke="' + strokeCol + '" stroke-width="7.5" stroke-linecap="round"/>' +
        '<circle cx="-46" cy="4" r="6" fill="' + accent2 + '"/>' +
      '</g>' +
      // Front arm (gesturing/pointing)
      '<g class="actor-arm-r" transform="translate(14 -20)">' +
        '<line x1="0" y1="0" x2="32" y2="18" stroke="' + strokeCol + '" stroke-width="7.5" stroke-linecap="round"/>' +
        '<line x1="32" y1="18" x2="56" y2="-10" stroke="' + strokeCol + '" stroke-width="7.5" stroke-linecap="round"/>' +
        '<circle cx="56" cy="-10" r="6.5" fill="' + accent + '"/>' +
      '</g>' +
      // Head
      '<g class="actor-head" transform="translate(0 -66)">' +
        '<circle cx="0" cy="0" r="38" fill="#131622" stroke="' + strokeCol + '" stroke-width="7"/>' +
        '<circle cx="0" cy="0" r="34" fill="rgba(255,255,255,0.03)"/>' +
        // Subtle accent hair tuft / headset band
        (isPresenter
          ? '<path d="M-28 -22 Q0 -42 28 -22" fill="none" stroke="' + accent2 + '" stroke-width="6" stroke-linecap="round"/>'
          : '<path d="M-10 -36 Q-2 -52 10 -38" fill="none" stroke="' + accent + '" stroke-width="5" stroke-linecap="round"/>') +
        // Brows (friendly arcs by default; angled via updateActorStage for mood)
        '<path class="actor-brow-l" d="M-20 -15 Q-13 -21 -6 -16" fill="none" stroke="' + strokeCol + '" stroke-width="3.5" stroke-linecap="round"/>' +
        '<path class="actor-brow-r" d="M6 -16 Q13 -21 20 -15" fill="none" stroke="' + strokeCol + '" stroke-width="3.5" stroke-linecap="round"/>' +
        // Eyes
        '<ellipse class="actor-eye-l" cx="-13" cy="-3" rx="4.5" ry="5.5" fill="' + strokeCol + '"/>' +
        '<ellipse class="actor-eye-r" cx="13" cy="-3" rx="4.5" ry="5.5" fill="' + strokeCol + '"/>' +
        // Eye shine dots for lively character feel
        '<circle cx="-11.5" cy="-5" r="1.4" fill="#131622" opacity="0.55"/>' +
        '<circle cx="14.5" cy="-5" r="1.4" fill="#131622" opacity="0.55"/>' +
        // Cheeks
        '<circle cx="-22" cy="8" r="5" fill="' + accent + '" opacity="0.28"/>' +
        '<circle cx="22" cy="8" r="5" fill="' + accent + '" opacity="0.28"/>' +
        // Lip-synced friendly D-shaped talking/laughing mouth
        '<g class="actor-mouth-open" opacity="0">' +
          '<path class="actor-mouth-shape" d="M-13 10 Q0 8 13 10 Q11 26 0 26 Q-11 26 -13 10 Z" fill="' + accent + '"/>' +
          '<path d="M-9 11 Q0 14 9 11" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" opacity="0.88"/>' +
        '</g>' +
        '<path class="actor-mouth-line" d="M-12 13 Q0 23 12 13" fill="none" stroke="' + strokeCol + '" stroke-width="4" stroke-linecap="round"/>' +
      '</g>' +
    '</g>' +
  '</g>';
}

function buildActorStageSVG(scene, theme, persona) {
  const st = scene.stage || { theme: 'explainer', prop: 'mic', secondaryProp: 'stopwatch', mood: 'explaining', hasSecondActor: false, calloutText: '!' };
  const accent = theme.accent;
  const accent2 = theme.accent2;
  const stroke = theme.text || '#fafaf9';
  const cardBg = theme.cardBg || 'rgba(18,16,28,0.78)';
  const styleMode = persona?.style || 'stickman';
  const uid = 'sc' + (scene.index || 0);

  const hasPair = Boolean(st.hasSecondActor);
  const heroX = hasPair ? 158 : 206;
  const heroY = 236;
  const heroScale = hasPair ? 0.94 : 1.06;

  // Stage backdrop materials (spotlight cone, subtle horizon platform, decorative floating cards)
  let svg = '<svg id="actor-svg" viewBox="0 0 460 390" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Animated scene character and props">' +
    '<defs>' +
      '<linearGradient id="spot-' + uid + '" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="' + accent + '" stop-opacity="0.28"/>' +
        '<stop offset="100%" stop-color="' + accent + '" stop-opacity="0"/>' +
      '</linearGradient>' +
      '<radialGradient id="floor-' + uid + '" cx="50%" cy="50%" r="50%">' +
        '<stop offset="0%" stop-color="' + accent + '" stop-opacity="0.34"/>' +
        '<stop offset="70%" stop-color="' + accent2 + '" stop-opacity="0.10"/>' +
        '<stop offset="100%" stop-color="' + accent + '" stop-opacity="0"/>' +
      '</radialGradient>' +
    '</defs>' +
    // Overhead spotlight beam material (clean soft cone inside stage frame)
    '<polygon class="stage-spotlight" points="186,28 274,28 412,354 48,354" fill="url(#spot-' + uid + ')"/>' +
    // Floor platform disc + subtle rings
    '<ellipse cx="230" cy="348" rx="198" ry="26" fill="url(#floor-' + uid + ')"/>' +
    '<ellipse cx="230" cy="348" rx="178" ry="18" fill="none" stroke="' + accent + '" stroke-width="1.5" opacity="0.28"/>' +
    // Subtle decorative backdrop shape (framed stage card / material texture)
    '<rect x="26" y="42" width="408" height="296" rx="28" fill="rgba(255,255,255,0.025)" stroke="rgba(255,255,255,0.08)" stroke-width="1.5" stroke-dasharray="6 8"/>' +
    // Secondary atmospheric prop (elevated neatly in upper corner)
    renderPropSVG(st.secondaryProp, hasPair ? 378 : 366, hasPair ? 98 : 108, hasPair ? 0.68 : 0.78, accent, accent2, stroke, cardBg, uid) +
    // Primary hero prop grounded cleanly on the stage floor near the actor
    (hasPair
      ? renderPropSVG(st.prop, st.prop === 'mic' ? 236 : 74, st.prop === 'mic' ? 248 : 258, st.prop === 'mic' ? 0.86 : 0.78, accent, accent2, stroke, cardBg, uid)
      : renderPropSVG(st.prop, 342, 242, 0.92, accent, accent2, stroke, cardBg, uid)) +
    // Primary actor (host / comedian / presenter)
    renderCharacterSVG('actor-primary', heroX, heroY, heroScale, styleMode, accent, accent2, stroke, false) +
    // Optional second reactive actor (audience / listener / foil)
    (hasPair ? renderCharacterSVG('actor-secondary', 338, 244, 0.86, 'stickman', accent2, accent, '#e2e8f0', true) : '') +
    // Expressive comic speech/reaction callout bubble
    '<g id="actor-callout" transform="translate(' + (hasPair ? 112 : 98) + ' 96)">' +
      '<rect x="-46" y="-26" width="92" height="44" rx="22" fill="' + accent + '" opacity="0.96"/>' +
      '<polygon points="10,16 26,30 22,14" fill="' + accent + '"/>' +
      '<text x="0" y="4" text-anchor="middle" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="22" font-weight="900" fill="#0b0b12">' + esc(st.calloutText || '!') + '</text>' +
    '</g>' +
    // Floating animated sparks
    '<g class="stage-sparks" fill="' + accent2 + '">' +
      '<path class="spark-a" d="M62 150 L66 138 L70 150 L82 154 L70 158 L66 170 L62 158 L50 154 Z" opacity="0.8"/>' +
      '<path class="spark-b" d="M402 178 L405 169 L408 178 L417 181 L408 184 L405 193 L402 184 L393 181 Z" opacity="0.75"/>' +
      '<circle class="spark-c" cx="386" cy="74" r="5" fill="' + accent + '" opacity="0.7"/>' +
    '</g>' +
  '</svg>';
  return svg;
}

function updateActorStage(t, localT, localDur, amp, scene) {
  const svg = document.getElementById('actor-svg');
  if (!svg) return;
  const st = scene.stage || { mood: 'explaining', hasSecondActor: false };
  const mood = st.mood || 'explaining';
  const talkLevel = clamp((amp - 0.10) * 1.45, 0, 1);

  // Subtle spotlight sway
  const spot = svg.querySelector('.stage-spotlight');
  if (spot) {
    spot.setAttribute('transform', 'rotate(' + (Math.sin(t * 0.55) * 2.4).toFixed(2) + ' 230 0)');
  }

  // Primary actor animation
  const primary = document.getElementById('actor-primary');
  if (primary) {
    const px = Number(primary.dataset.x) || 200;
    const py = Number(primary.dataset.y) || 236;
    const ps = Number(primary.dataset.scale) || 1;
    const enter = easeOutBack(localT / 0.58);
    const bounce = Math.abs(Math.sin(t * (mood === 'laughing' ? 6.5 : 2.8))) * (mood === 'laughing' ? 6 : 3.5);
    const bob = bounce + talkLevel * 3.5;
    const slideX = (1 - clamp(localT / 0.45)) * -32;
    primary.setAttribute('transform', 'translate(' + (px + slideX).toFixed(1) + ' ' + (py - bob).toFixed(1) + ') scale(' + (ps * (0.78 + 0.22 * enter)).toFixed(3) + ')');

    const head = primary.querySelector('.actor-head');
    if (head) {
      const tilt = Math.sin(t * 2.3) * 5 + talkLevel * Math.sin(t * 9.5) * 3.5 + (mood === 'thinking' ? -8 : 0);
      head.setAttribute('transform', 'translate(0 -66) rotate(' + tilt.toFixed(1) + ')');
    }

    // Natural eye blink every ~3.4s
    const blinkCycle = t % 3.4;
    const eyeScaleY = blinkCycle > 3.22 ? 0.12 : 1;
    const eyeL = primary.querySelector('.actor-eye-l');
    const eyeR = primary.querySelector('.actor-eye-r');
    if (eyeL) eyeL.setAttribute('ry', (5.5 * eyeScaleY).toFixed(2));
    if (eyeR) eyeR.setAttribute('ry', (5.5 * eyeScaleY).toFixed(2));

    // Real-time lip-sync friendly D-shaped mouth driven by voice amplitude envelope
    const mouthOpen = primary.querySelector('.actor-mouth-open');
    const mouthShape = primary.querySelector('.actor-mouth-shape');
    const mouthLine = primary.querySelector('.actor-mouth-line');
    if (mouthOpen && mouthShape && mouthLine) {
      if (talkLevel > 0.12 || mood === 'laughing') {
        const drop = mood === 'laughing' ? 23 + Math.abs(Math.sin(t * 11)) * 5 : 18 + talkLevel * 9;
        const w = mood === 'laughing' ? 14 : 10 + talkLevel * 3;
        mouthOpen.setAttribute('opacity', '0.96');
        mouthShape.setAttribute('d', 'M' + (-w).toFixed(1) + ' 10 Q0 8 ' + w.toFixed(1) + ' 10 Q' + (w * 0.85).toFixed(1) + ' ' + drop.toFixed(1) + ' 0 ' + drop.toFixed(1) + ' Q' + (-w * 0.85).toFixed(1) + ' ' + drop.toFixed(1) + ' ' + (-w).toFixed(1) + ' 10 Z');
        mouthLine.setAttribute('opacity', '0.10');
      } else {
        mouthOpen.setAttribute('opacity', '0');
        mouthLine.setAttribute('opacity', '1');
        if (mood === 'warning') mouthLine.setAttribute('d', 'M-11 19 Q0 11 11 19');
        else if (mood === 'thinking') mouthLine.setAttribute('d', 'M-10 15 Q0 15 10 13');
        else mouthLine.setAttribute('d', 'M-12 12 Q0 24 12 12');
      }
    }
    const browL = primary.querySelector('.actor-brow-l');
    const browR = primary.querySelector('.actor-brow-r');
    if (browL && browR) {
      if (mood === 'warning') {
        browL.setAttribute('d', 'M-20 -18 L-7 -12');
        browR.setAttribute('d', 'M7 -12 L20 -18');
      } else if (mood === 'thinking') {
        browL.setAttribute('d', 'M-20 -15 Q-13 -16 -6 -15');
        browR.setAttribute('d', 'M6 -19 Q13 -25 20 -18');
      } else {
        const lift = mood === 'laughing' || mood === 'celebrating' ? -2 : 0;
        browL.setAttribute('d', 'M-20 ' + (-15 + lift) + ' Q-13 ' + (-22 + lift) + ' -6 ' + (-16 + lift));
        browR.setAttribute('d', 'M6 ' + (-16 + lift) + ' Q13 ' + (-22 + lift) + ' 20 ' + (-15 + lift));
      }
    }

    // Arm gestures matched to scene mood & voice energy
    const armL = primary.querySelector('.actor-arm-l');
    const armR = primary.querySelector('.actor-arm-r');
    if (armL && armR) {
      const wave = Math.sin(t * (mood === 'celebrating' ? 7 : 4.2));
      let angL = wave * 12 - talkLevel * 10;
      let angR = -wave * 14 - talkLevel * 18;
      if (mood === 'celebrating') {
        angL = 54 + wave * 12;
        angR = -56 - wave * 12;
      } else if (mood === 'thinking') {
        angL = 12;
        angR = -44 + Math.sin(t * 2) * 5;
      } else if (mood === 'laughing') {
        angL = 20 + wave * 18;
        angR = -22 - wave * 18;
      } else if (mood === 'warning') {
        angL = 32 + wave * 8;
        angR = -38 + wave * 10;
      }
      armL.setAttribute('transform', 'translate(-14 -20) rotate(' + angL.toFixed(1) + ')');
      armR.setAttribute('transform', 'translate(14 -20) rotate(' + angR.toFixed(1) + ')');
    }
  }

  // Secondary reactive actor (listens during first half, reacts/laughs on punchline)
  const secondary = document.getElementById('actor-secondary');
  if (secondary) {
    const sx = Number(secondary.dataset.x) || 338;
    const sy = Number(secondary.dataset.y) || 244;
    const ss = Number(secondary.dataset.scale) || 0.86;
    const reactPhase = localT > localDur * 0.48 || mood === 'laughing' || mood === 'celebrating';
    const hop = reactPhase ? Math.abs(Math.sin(t * 5.8)) * 9 : Math.abs(Math.sin(t * 2.1 + 1.2)) * 2.5;
    const enter2 = easeOutBack((localT - 0.14) / 0.52);
    secondary.setAttribute('transform', 'translate(' + sx + ' ' + (sy - hop).toFixed(1) + ') scale(' + (-(ss * (0.75 + 0.25 * enter2))).toFixed(3) + ' ' + (ss * (0.75 + 0.25 * enter2)).toFixed(3) + ')');

    const head2 = secondary.querySelector('.actor-head');
    if (head2) {
      head2.setAttribute('transform', 'translate(0 -66) rotate(' + (reactPhase ? Math.sin(t * 8) * 9 : Math.sin(t * 1.9 + 1) * 4).toFixed(1) + ')');
    }
    const mouth2Open = secondary.querySelector('.actor-mouth-open');
    const mouth2Shape = secondary.querySelector('.actor-mouth-shape');
    const mouth2Line = secondary.querySelector('.actor-mouth-line');
    if (mouth2Open && mouth2Shape && mouth2Line) {
      if (reactPhase && mood !== 'thinking') {
        const drop2 = 22 + Math.abs(Math.sin(t * 10)) * 5;
        mouth2Open.setAttribute('opacity', '0.94');
        mouth2Shape.setAttribute('d', 'M-13 10 Q0 8 13 10 Q11 ' + drop2.toFixed(1) + ' 0 ' + drop2.toFixed(1) + ' Q-11 ' + drop2.toFixed(1) + ' -13 10 Z');
        mouth2Line.setAttribute('opacity', '0.10');
      } else {
        mouth2Open.setAttribute('opacity', '0');
        mouth2Line.setAttribute('opacity', '1');
      }
    }
    const arm2L = secondary.querySelector('.actor-arm-l');
    const arm2R = secondary.querySelector('.actor-arm-r');
    if (arm2L && arm2R) {
      const a = reactPhase ? -42 - Math.sin(t * 7.5) * 14 : -10 + Math.sin(t * 2.4) * 6;
      arm2L.setAttribute('transform', 'translate(-14 -20) rotate(' + (-a).toFixed(1) + ')');
      arm2R.setAttribute('transform', 'translate(14 -20) rotate(' + a.toFixed(1) + ')');
    }
  }

  // Callout speech bubble pop & drift
  const callout = document.getElementById('actor-callout');
  if (callout) {
    const cP = easeOutBack((localT - 0.30) / 0.45);
    const base = st.hasSecondActor ? [112, 96] : [98, 96];
    const dy = Math.sin(t * 2.6) * 5;
    callout.setAttribute('transform', 'translate(' + base[0] + ' ' + (base[1] + dy).toFixed(1) + ') scale(' + cP.toFixed(3) + ')');
    callout.setAttribute('opacity', clamp((localT - 0.28) / 0.3).toFixed(3));
  }

  // Animated props
  const clockHand = svg.querySelector('.prop-clock-hand');
  if (clockHand) {
    clockHand.setAttribute('transform', 'rotate(' + ((t * 60) % 360).toFixed(1) + ')');
  }
  const spin = svg.querySelector('.prop-spin');
  if (spin) {
    spin.setAttribute('transform', 'translate(-16 -6) rotate(' + ((t * 48) % 360).toFixed(1) + ')');
  }
  const spinRev = svg.querySelector('.prop-spin-rev');
  if (spinRev) {
    spinRev.setAttribute('transform', 'translate(24 18) rotate(' + (-(t * 72) % 360).toFixed(1) + ')');
  }
  const e0 = svg.querySelector('.prop-electron-0');
  if (e0) {
    e0.setAttribute('cx', (Math.cos(t * 3.1) * 48).toFixed(1));
    e0.setAttribute('cy', (Math.sin(t * 3.1) * 18).toFixed(1));
  }
  const e1 = svg.querySelector('.prop-electron-1');
  if (e1) {
    const ang = t * 2.6 + 2.1;
    const x0 = Math.cos(ang) * 48;
    const y0 = Math.sin(ang) * 18;
    e1.setAttribute('cx', (x0 * 0.5 - y0 * 0.866).toFixed(1));
    e1.setAttribute('cy', (x0 * 0.866 + y0 * 0.5).toFixed(1));
  }
  const micWaves = svg.querySelector('.prop-mic-waves');
  if (micWaves) {
    micWaves.setAttribute('opacity', (0.35 + talkLevel * 0.65).toFixed(2));
  }
  const bars = svg.querySelectorAll('.prop-bar');
  bars.forEach((b, i) => {
    const baseH = [20, 32, 42, 54][i] || 24;
    const grow = easeOutCubic((localT - 0.15 - i * 0.12) / 0.5);
    const pulse = 1 + Math.sin(t * 3 + i) * 0.04;
    const h = Math.max(4, baseH * grow * pulse);
    b.setAttribute('height', h.toFixed(1));
    b.setAttribute('y', (24 - h).toFixed(1));
  });
  const bubbles = svg.querySelectorAll('.prop-bubble-0, .prop-bubble-1, .prop-bubble-2');
  bubbles.forEach((bub, i) => {
    const cycle = ((t * 0.8 + i * 0.35) % 1);
    bub.setAttribute('cy', (30 - cycle * 88).toFixed(1));
    bub.setAttribute('opacity', (1 - cycle * 0.7).toFixed(2));
  });
  const sparkA = svg.querySelector('.spark-a');
  if (sparkA) sparkA.setAttribute('opacity', (0.4 + 0.55 * Math.abs(Math.sin(t * 3.2))).toFixed(2));
  const sparkB = svg.querySelector('.spark-b');
  if (sparkB) sparkB.setAttribute('opacity', (0.4 + 0.55 * Math.abs(Math.cos(t * 2.7))).toFixed(2));
  const sparkC = svg.querySelector('.spark-c');
  if (sparkC) sparkC.setAttribute('cy', (74 + Math.sin(t * 2.4) * 9).toFixed(1));
}
`;
