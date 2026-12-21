import { buildAISceneStageHTML, hasAIVisualScenes } from './ai_stage.mjs';
import { buildCartoonStageHTML } from './cartoon_stage.mjs';
import { ACTOR_STAGE_RUNTIME_JS, classifySceneStage, detectStagePersona } from './stage_actors.mjs';

export const TONE_THEMES = {
  cartoon: {
    name: 'Cartoon Story',
    bg0: '#8fb2c1',
    bg1: '#a6c4cf',
    cardBg: 'rgba(247, 244, 226, 0.96)',
    cardBorder: 'rgba(31, 35, 40, 0.35)',
    accent: '#638464',
    accent2: '#f4c430',
    accentSoft: 'rgba(99, 132, 100, 0.16)',
    text: '#1f2328',
    muted: '#4b5563',
    badgeText: '#1f2328',
    orbA: 'rgba(255, 243, 160, 0.25)',
    orbB: 'rgba(99, 132, 100, 0.18)',
    orbC: 'rgba(255, 255, 255, 0.18)',
    captionHighlight: '#ffe838',
    voice: 'en-GB-RyanNeural',
    rate: '+4%',
    pitch: '+0Hz',
    gridOpacity: 0,
    letterbox: false,
    musicChord: [130.81, 164.81, 196.0, 246.94],
  },
  cinematic: {
    name: 'Cinematic',
    bg0: '#07070c',
    bg1: '#140c1c',
    cardBg: 'rgba(18, 16, 28, 0.72)',
    cardBorder: 'rgba(244, 63, 126, 0.28)',
    accent: '#f43f7e',
    accent2: '#f97316',
    accentSoft: 'rgba(244, 63, 126, 0.16)',
    text: '#fafaf9',
    muted: '#b5b2c2',
    badgeText: '#ffd1e1',
    orbA: 'rgba(244, 63, 126, 0.34)',
    orbB: 'rgba(99, 102, 241, 0.28)',
    orbC: 'rgba(249, 115, 22, 0.20)',
    captionHighlight: '#ff5f96',
    voice: 'en-US-ChristopherNeural',
    rate: '-2%',
    pitch: '-1Hz',
    gridOpacity: 0.08,
    letterbox: true,
    musicChord: [110, 130.81, 164.81, 196.0], // Am7 warm cinematic drone
  },
  polished: {
    name: 'Polished',
    bg0: '#07131a',
    bg1: '#0c2329',
    cardBg: 'rgba(12, 30, 38, 0.72)',
    cardBorder: 'rgba(45, 212, 191, 0.28)',
    accent: '#2dd4bf',
    accent2: '#38bdf8',
    accentSoft: 'rgba(45, 212, 191, 0.16)',
    text: '#f8fafc',
    muted: '#9cb5c0',
    badgeText: '#ccfbf1',
    orbA: 'rgba(20, 184, 166, 0.30)',
    orbB: 'rgba(56, 189, 248, 0.22)',
    orbC: 'rgba(52, 211, 153, 0.18)',
    captionHighlight: '#5eead4',
    voice: 'en-US-AndrewNeural',
    rate: '+2%',
    pitch: '+0Hz',
    gridOpacity: 0.11,
    letterbox: false,
    musicChord: [130.81, 164.81, 196.0, 246.94], // Cmaj7 refined bed
  },
  chaotic: {
    name: 'Chaotic',
    bg0: '#130c2e',
    bg1: '#23134a',
    cardBg: 'rgba(30, 18, 64, 0.76)',
    cardBorder: 'rgba(251, 191, 36, 0.38)',
    accent: '#fbbf24',
    accent2: '#f43f5e',
    accentSoft: 'rgba(251, 191, 36, 0.20)',
    text: '#fffbeb',
    muted: '#d4cdf7',
    badgeText: '#fef08a',
    orbA: 'rgba(251, 191, 36, 0.30)',
    orbB: 'rgba(244, 63, 94, 0.28)',
    orbC: 'rgba(139, 92, 246, 0.32)',
    captionHighlight: '#fde047',
    voice: 'en-US-BrianNeural',
    rate: '+10%',
    pitch: '+2Hz',
    gridOpacity: 0.14,
    letterbox: false,
    musicChord: [146.83, 174.61, 220.0, 261.63], // Dm7 energetic bed
  },
  default: {
    name: 'Minimal',
    bg0: '#0b0f14',
    bg1: '#151c24',
    cardBg: 'rgba(20, 27, 36, 0.74)',
    cardBorder: 'rgba(148, 163, 184, 0.24)',
    accent: '#22c55e',
    accent2: '#94a3b8',
    accentSoft: 'rgba(34, 197, 94, 0.14)',
    text: '#f8fafc',
    muted: '#a3b1c2',
    badgeText: '#bbf7d0',
    orbA: 'rgba(34, 197, 94, 0.20)',
    orbB: 'rgba(100, 116, 139, 0.22)',
    orbC: 'rgba(56, 189, 248, 0.14)',
    captionHighlight: '#4ade80',
    voice: 'en-US-AriaNeural',
    rate: '+0%',
    pitch: '+0Hz',
    gridOpacity: 0.06,
    letterbox: false,
    musicChord: [123.47, 146.83, 185.0, 220.0], // Bm7 calm bed
  },
};

function escHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function classifySceneVisual(scene) {
  const onScreen = Array.isArray(scene.on_screen_text) ? scene.on_screen_text.filter(Boolean) : [];
  const joined = `${scene.section} ${onScreen.join(' ')} ${scene.visual_brief || ''}`.toLowerCase();

  // Check for explicit arrow cycle/loop (e.g. "Cue -> Routine -> Reward")
  const arrowItem = onScreen.find((t) => /->|→|=>/.test(t));
  if (arrowItem || (/\bloop\b|\bcycle\b/.test(joined) && onScreen.length > 0)) {
    const raw = arrowItem || onScreen[0] || '';
    const steps = raw.split(/\s*(?:->|→|=>|·)\s*/).map((s) => s.trim()).filter(Boolean);
    if (steps.length >= 2) {
      return { kind: 'loop', steps: steps.slice(0, 4) };
    }
  }

  // Check for contrast / comparison (e.g. "Familiar > Better", "vs", "over")
  const gtItem = onScreen.find((t) => t.includes('>') || /\bvs\.?\b/i.test(t));
  if (gtItem) {
    const parts = gtItem.split(/\s*(?:>|\bvs\.?\b)\s*/i).map((s) => s.trim()).filter(Boolean);
    if (parts.length === 2) {
      return { kind: 'compare', left: parts[0], right: parts[1], op: gtItem.includes('>') ? '>' : 'VS' };
    }
  }

  // Multi-point bullets/steps
  if (onScreen.length >= 2) {
    return { kind: 'cards', items: onScreen.slice(0, 4) };
  }

  // Single punchy takeaway
  if (onScreen.length === 1) {
    return { kind: 'spotlight', text: onScreen[0] };
  }

  return { kind: 'pulse', text: scene.section || 'Key Takeaway' };
}

/**
 * Build the self-contained deterministic HTML5 motion stage.
 * Renders ANY frame t in [0, totalDuration] purely from window.__seekTo(t).
 */
export function buildMotionStageHTML({ title, format, width, height, tone, totalDuration, scenes, channel, topic }) {
  if (hasAIVisualScenes(scenes)) {
    return buildAISceneStageHTML({ title, format, width, height, tone, totalDuration, scenes });
  }
  if (tone === 'cartoon') {
    return buildCartoonStageHTML({ title, format, width, height, totalDuration, scenes, channel, topic });
  }
  const theme = TONE_THEMES[tone] || TONE_THEMES.cinematic;
  const isVertical = height > width;
  const isSquare = width === height;
  const persona = detectStagePersona({ channel, topic, script: { title } });

  const enrichedScenes = scenes.map((s, idx) => {
    const visual = classifySceneVisual(s);
    const baseScene = { ...s, index: idx, visual };
    return {
      ...baseScene,
      stage: classifySceneStage(baseScene, persona, idx, scenes.length),
      imageDataUri: s.imageDataUri || null,
    };
  });

  // Pack minimal JSON data into the stage so zero external fetches happen during render.
  const payloadJson = JSON.stringify({
    title,
    format,
    width,
    height,
    isVertical,
    isSquare,
    tone,
    totalDuration,
    theme,
    persona,
    scenes: enrichedScenes,
  }).replace(/</g, '\\u003c');

  const padX = isVertical ? 48 : isSquare ? 56 : 72;
  const topSafe = isVertical ? 84 : 50;
  const bottomSafe = isVertical ? 148 : 82;
  const titleSize = isVertical ? 46 : isSquare ? 44 : 50;
  const captionSize = isVertical ? 32 : isSquare ? 28 : 30;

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
    background: ${theme.bg0};
    color: ${theme.text};
    font-family: "Noto Sans", "Liberation Sans", "DejaVu Sans", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
  }

  #stage {
    position: relative;
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: radial-gradient(circle at 20% 15%, ${theme.bg1} 0%, ${theme.bg0} 70%);
  }

  /* Animated ambient orbs (pure radial gradients — zero CPU blur pass) */
  .orb {
    position: absolute;
    border-radius: 50%;
    will-change: transform;
    pointer-events: none;
  }
  #orb-a {
    width: ${Math.round(Math.max(width, height) * 0.92)}px;
    height: ${Math.round(Math.max(width, height) * 0.92)}px;
    background: radial-gradient(circle, ${theme.orbA} 0%, transparent 66%);
    top: -28%;
    left: -30%;
  }
  #orb-b {
    width: ${Math.round(Math.max(width, height) * 0.84)}px;
    height: ${Math.round(Math.max(width, height) * 0.84)}px;
    background: radial-gradient(circle, ${theme.orbB} 0%, transparent 66%);
    bottom: -30%;
    right: -28%;
  }
  #orb-c {
    width: ${Math.round(Math.max(width, height) * 0.64)}px;
    height: ${Math.round(Math.max(width, height) * 0.64)}px;
    background: radial-gradient(circle, ${theme.orbC} 0%, transparent 66%);
    top: 24%;
    left: 16%;
  }

  /* Subtle moving architectural grid */
  #bg-grid {
    position: absolute;
    inset: -72px;
    background-image:
      linear-gradient(to right, rgba(255,255,255,${theme.gridOpacity}) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255,255,255,${theme.gridOpacity}) 1px, transparent 1px);
    background-size: ${isVertical ? 64 : 72}px ${isVertical ? 64 : 72}px;
    opacity: 0.65;
    pointer-events: none;
  }

  /* Optional real B-roll image layer */
  #bg-photo-wrap {
    position: absolute;
    inset: 0;
    opacity: 0;
    overflow: hidden;
    pointer-events: none;
  }
  #bg-photo {
    width: 100%;
    height: 100%;
    object-fit: cover;
    filter: saturate(0.75) brightness(0.32) contrast(1.1);
    transform-origin: center;
  }
  #bg-vignette {
    position: absolute;
    inset: 0;
    background:
      radial-gradient(circle at center, transparent 35%, rgba(0,0,0,0.58) 100%),
      linear-gradient(to bottom, rgba(0,0,0,0.45) 0%, transparent 25%, transparent 62%, rgba(0,0,0,0.72) 100%);
    pointer-events: none;
  }

  /* Floating dust particles canvas */
  #particles {
    position: absolute;
    inset: 0;
    width: ${width}px;
    height: ${height}px;
    pointer-events: none;
  }

  /* Top accent laser strip */
  #top-accent {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: ${isVertical ? 6 : 5}px;
    background: linear-gradient(90deg, ${theme.accent}, ${theme.accent2}, ${theme.accent});
    box-shadow: 0 0 24px ${theme.accent};
    z-index: 20;
  }

  /* Header chrome */
  #hud-top {
    position: absolute;
    top: ${isVertical ? 36 : 24}px;
    left: ${padX}px;
    right: ${padX}px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    z-index: 15;
  }
  .brand-pill {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 8px 16px;
    max-width: 78%;
    border-radius: 999px;
    background: rgba(255,255,255,0.07);
    border: 1px solid rgba(255,255,255,0.14);
    font-size: ${isVertical ? 17 : 14}px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: ${theme.text};
  }
  #brand-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .brand-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: ${theme.accent};
    box-shadow: 0 0 12px ${theme.accent};
  }
  .scene-counter {
    font-family: "DejaVu Sans Mono", monospace;
    font-size: ${isVertical ? 18 : 15}px;
    font-weight: 700;
    color: ${theme.badgeText};
    padding: 7px 14px;
    border-radius: 999px;
    background: ${theme.accentSoft};
    border: 1px solid ${theme.cardBorder};
    letter-spacing: 0.06em;
  }

  /* Main content layer: balanced illustrated stage (copy + animated actor/props) */
  #scene-stage {
    position: absolute;
    top: ${topSafe + 30}px;
    left: ${padX}px;
    right: ${padX}px;
    bottom: ${bottomSafe + 132}px;
    display: ${isVertical ? 'flex' : 'grid'};
    ${isVertical
      ? 'flex-direction: column-reverse; justify-content: center; align-items: center; gap: 18px;'
      : `grid-template-columns: ${isSquare ? '1.06fr 0.94fr' : '1.14fr 0.86fr'}; gap: ${isSquare ? 24 : 34}px; align-items: center;`}
    z-index: 10;
  }

  #scene-copy {
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: ${isVertical ? 'center' : 'flex-start'};
    text-align: ${isVertical ? 'center' : 'left'};
  }

  #actor-stage {
    width: 100%;
    height: ${isVertical ? '360px' : isSquare ? '440px' : '410px'};
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }
  #actor-stage svg {
    width: 100%;
    height: 100%;
    max-width: ${isVertical ? '440px' : '500px'};
    overflow: visible;
  }

  #scene-kicker {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 8px 18px;
    border-radius: 999px;
    background: ${theme.accentSoft};
    border: 1px solid ${theme.cardBorder};
    color: ${theme.badgeText};
    font-size: ${isVertical ? 20 : 17}px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    margin-bottom: ${isVertical ? 24 : 18}px;
  }

  #scene-title {
    font-size: ${titleSize}px;
    font-weight: 800;
    line-height: 1.09;
    letter-spacing: -0.025em;
    color: ${theme.text};
    max-width: 100%;
    text-wrap: balance;
    text-shadow: 0 10px 40px rgba(0,0,0,0.42);
    margin-bottom: ${isVertical ? 20 : 18}px;
  }

  #scene-accent-bar {
    width: ${isVertical ? 96 : 112}px;
    height: 6px;
    border-radius: 999px;
    background: linear-gradient(90deg, ${theme.accent}, ${theme.accent2});
    margin-bottom: ${isVertical ? 22 : 20}px;
    transform-origin: ${isVertical ? 'center' : 'left'};
  }

  /* Dynamic visual storytelling widget */
  #visual-slot {
    width: 100%;
    max-width: 100%;
    display: flex;
    justify-content: ${isVertical ? 'center' : 'flex-start'};
  }

  .card-panel {
    background: ${theme.cardBg};
    border: 1px solid ${theme.cardBorder};
    border-radius: 26px;
    padding: ${isVertical ? '28px 26px' : '26px 32px'};
    box-shadow: 0 24px 64px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.12);
    width: 100%;
  }

  /* Loop diagram */
  .loop-row {
    display: flex;
    flex-direction: ${isVertical ? 'column' : 'row'};
    align-items: center;
    justify-content: center;
    gap: ${isVertical ? 14 : 18}px;
    width: 100%;
  }
  .loop-node {
    flex: ${isVertical ? '0 0 auto' : '1 1 0'};
    width: ${isVertical ? '100%' : 'auto'};
    padding: ${isVertical ? '20px 24px' : '22px 20px'};
    border-radius: 20px;
    background: ${theme.cardBg};
    border: 2px solid ${theme.cardBorder};
    box-shadow: 0 16px 40px rgba(0,0,0,0.38);
    text-align: center;
  }
  .loop-num {
    font-family: "DejaVu Sans Mono", monospace;
    font-size: 15px;
    font-weight: 700;
    color: ${theme.accent};
    letter-spacing: 0.14em;
    margin-bottom: 6px;
  }
  .loop-label {
    font-size: ${isVertical ? 28 : 24}px;
    font-weight: 800;
    color: ${theme.text};
  }
  .loop-arrow {
    font-size: 32px;
    font-weight: 800;
    color: ${theme.accent};
    line-height: 1;
    flex-shrink: 0;
  }

  /* Compare split */
  .compare-row {
    display: flex;
    flex-direction: ${isVertical ? 'column' : 'row'};
    align-items: stretch;
    gap: 18px;
    width: 100%;
  }
  .compare-box {
    flex: 1;
    padding: ${isVertical ? '28px 24px' : '30px 26px'};
    border-radius: 22px;
    background: ${theme.cardBg};
    border: 2px solid ${theme.cardBorder};
    text-align: center;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 8px;
  }
  .compare-box.alt {
    border-color: rgba(255,255,255,0.2);
    background: rgba(255,255,255,0.06);
  }
  .compare-tag {
    font-size: 14px;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: ${theme.muted};
  }
  .compare-val {
    font-size: ${isVertical ? 36 : 32}px;
    font-weight: 800;
    color: ${theme.text};
  }
  .compare-op {
    align-self: center;
    width: 58px;
    height: 58px;
    border-radius: 50%;
    background: linear-gradient(135deg, ${theme.accent}, ${theme.accent2});
    color: #09090b;
    font-size: 24px;
    font-weight: 900;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 32px ${theme.orbA};
    flex-shrink: 0;
  }

  /* Stacked takeaway cards */
  .cards-list {
    display: flex;
    flex-direction: column;
    gap: 16px;
    width: 100%;
  }
  .take-card {
    display: flex;
    align-items: center;
    gap: 18px;
    padding: ${isVertical ? '22px 24px' : '20px 26px'};
    border-radius: 20px;
    background: ${theme.cardBg};
    border: 1px solid ${theme.cardBorder};
    box-shadow: 0 18px 44px rgba(0,0,0,0.36);
    text-align: left;
  }
  .take-num {
    width: 44px;
    height: 44px;
    border-radius: 14px;
    background: linear-gradient(135deg, ${theme.accent}, ${theme.accent2});
    color: #0a0a0f;
    font-family: "DejaVu Sans Mono", monospace;
    font-size: 20px;
    font-weight: 900;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .take-text {
    font-size: ${isVertical ? 28 : 26}px;
    font-weight: 700;
    line-height: 1.25;
    color: ${theme.text};
  }

  /* Spotlight card */
  .spotlight-card {
    position: relative;
    padding: ${isVertical ? '34px 30px' : '30px 38px'};
    border-radius: 26px;
    background: linear-gradient(135deg, ${theme.accentSoft}, ${theme.cardBg});
    border: 1px solid ${theme.cardBorder};
    box-shadow: 0 24px 64px rgba(0,0,0,0.44);
    width: 100%;
  }
  .spotlight-label {
    font-size: 14px;
    font-weight: 700;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: ${theme.accent};
    margin-bottom: 10px;
  }
  .spotlight-text {
    font-size: ${isVertical ? 36 : 34}px;
    font-weight: 800;
    line-height: 1.2;
    color: ${theme.text};
  }

  /* Audio-reactive equalizer */
  #eq-bar {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: ${isVertical ? 6 : 5}px;
    height: 44px;
    margin-top: ${isVertical ? 28 : 20}px;
    align-self: ${isVertical ? 'center' : 'flex-start'};
  }
  .eq-col {
    width: ${isVertical ? 6 : 5}px;
    border-radius: 999px;
    background: linear-gradient(to top, ${theme.accent}, ${theme.accent2});
    opacity: 0.92;
  }

  /* Live karaoke caption box */
  #caption-wrap {
    position: absolute;
    left: ${padX}px;
    right: ${padX}px;
    bottom: ${isVertical ? 96 : 48}px;
    display: flex;
    justify-content: center;
    z-index: 18;
  }
  #caption-box {
    max-width: ${isVertical ? '100%' : '88%'};
    padding: ${isVertical ? '18px 24px' : '14px 26px'};
    border-radius: 20px;
    background: rgba(6, 7, 12, 0.78);
    border: 1px solid rgba(255,255,255,0.12);
    box-shadow: 0 18px 48px rgba(0,0,0,0.52);
    text-align: center;
    font-size: ${captionSize}px;
    font-weight: 700;
    line-height: 1.32;
    color: rgba(255,255,255,0.92);
    word-wrap: break-word;
    overflow-wrap: break-word;
  }
  .cap-word {
    display: inline-block;
    margin: 1px 1px;
    padding: 2px 5px;
    border-radius: 7px;
    color: rgba(255,255,255,0.68);
  }
  .cap-word.spoken {
    color: #ffffff;
  }
  .cap-word.active {
    color: #0b0b10;
    background: ${theme.captionHighlight};
  }

  /* Chapter progress track */
  #progress-wrap {
    position: absolute;
    left: ${padX}px;
    right: ${padX}px;
    bottom: ${isVertical ? 42 : 20}px;
    display: flex;
    align-items: center;
    gap: 14px;
    z-index: 20;
  }
  #progress-track {
    position: relative;
    flex: 1;
    height: ${isVertical ? 7 : 6}px;
    border-radius: 999px;
    background: rgba(255,255,255,0.16);
    overflow: hidden;
  }
  #progress-fill {
    height: 100%;
    width: 0%;
    border-radius: 999px;
    background: linear-gradient(90deg, ${theme.accent}, ${theme.accent2});
    box-shadow: 0 0 14px ${theme.accent};
  }
  #progress-time {
    font-family: "DejaVu Sans Mono", monospace;
    font-size: ${isVertical ? 16 : 13}px;
    font-weight: 700;
    color: ${theme.muted};
    min-width: 72px;
    text-align: right;
  }
  .chapter-tick {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: rgba(0,0,0,0.55);
  }
</style>
</head>
<body>
<div id="stage">
  <div id="orb-a" class="orb"></div>
  <div id="orb-b" class="orb"></div>
  <div id="orb-c" class="orb"></div>
  <div id="bg-grid"></div>
  <div id="bg-photo-wrap"><img id="bg-photo" alt="" /></div>
  <canvas id="particles" width="${width}" height="${height}"></canvas>
  <div id="bg-vignette"></div>
  <div id="top-accent"></div>

  <div id="hud-top">
    <div class="brand-pill"><span class="brand-dot"></span><span id="brand-title"></span></div>
    <div class="scene-counter" id="scene-counter">01 / 01</div>
  </div>

  <div id="scene-stage">
    <div id="scene-copy">
      <div id="scene-kicker"></div>
      <h1 id="scene-title"></h1>
      <div id="scene-accent-bar"></div>
      <div id="visual-slot"></div>
      <div id="eq-bar"></div>
    </div>
    <div id="actor-stage"></div>
  </div>

  <div id="caption-wrap">
    <div id="caption-box"></div>
  </div>

  <div id="progress-wrap">
    <div id="progress-track"><div id="progress-fill"></div></div>
    <div id="progress-time">00:00</div>
  </div>
</div>

<script>
const DATA = ${payloadJson};
const scenes = DATA.scenes;
const totalDur = Math.max(1, DATA.totalDuration);

// Easing helpers (deterministic, zero timers)
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const easeOutCubic = (x) => 1 - Math.pow(1 - clamp(x), 3);
const easeOutBack = (x) => {
  const t = clamp(x);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
const easeInOutSine = (x) => -(Math.cos(Math.PI * clamp(x)) - 1) / 2;

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Seeded deterministic particles
const prng = (seed) => {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 10000) / 10000;
  };
};
const rng = prng(20261221);
const particles = Array.from({ length: DATA.isVertical ? 32 : 42 }, () => ({
  x: rng(),
  y: rng(),
  r: 1.5 + rng() * 3.2,
  vy: 0.012 + rng() * 0.025,
  vx: (rng() - 0.5) * 0.008,
  alpha: 0.14 + rng() * 0.36,
  phase: rng() * Math.PI * 2,
}));

// DOM refs
const orbA = document.getElementById('orb-a');
const orbB = document.getElementById('orb-b');
const orbC = document.getElementById('orb-c');
const bgGrid = document.getElementById('bg-grid');
const bgPhotoWrap = document.getElementById('bg-photo-wrap');
const bgPhoto = document.getElementById('bg-photo');
const canvas = document.getElementById('particles');
const ctx = canvas.getContext('2d');

const brandTitleEl = document.getElementById('brand-title');
const counterEl = document.getElementById('scene-counter');
const kickerEl = document.getElementById('scene-kicker');
const titleEl = document.getElementById('scene-title');
const accentBarEl = document.getElementById('scene-accent-bar');
const visualSlot = document.getElementById('visual-slot');
const actorStage = document.getElementById('actor-stage');
const eqBarEl = document.getElementById('eq-bar');
const captionBox = document.getElementById('caption-box');
const progressTrack = document.getElementById('progress-track');
const progressFill = document.getElementById('progress-fill');
const progressTime = document.getElementById('progress-time');

// Display title for HUD without aggressive truncation
const shortTitle = (DATA.title || 'CreatorOS Studio').split(':')[0].slice(0, 64);
brandTitleEl.textContent = shortTitle;

// Build equalizer bars
const EQ_COUNT = DATA.isVertical ? 22 : 28;
const eqCols = [];
for (let i = 0; i < EQ_COUNT; i++) {
  const d = document.createElement('div');
  d.className = 'eq-col';
  d.style.height = '8px';
  eqBarEl.appendChild(d);
  eqCols.push(d);
}

// Build chapter ticks on progress bar
for (let i = 1; i < scenes.length; i++) {
  const tick = document.createElement('div');
  tick.className = 'chapter-tick';
  tick.style.left = ((scenes[i].start / totalDur) * 100).toFixed(3) + '%';
  progressTrack.appendChild(tick);
}

// Group words into crisp caption chunks (max 6-7 words for vertical, 9-10 for landscape)
const MAX_WORDS = DATA.isVertical ? 6 : 9;
for (const s of scenes) {
  const words = Array.isArray(s.words) ? s.words : [];
  const chunks = [];
  let cur = [];
  for (let i = 0; i < words.length; i++) {
    cur.push(words[i]);
    const txt = words[i].text || '';
    const endsSentence = /[.!?]$/.test(txt);
    if (cur.length >= MAX_WORDS || (endsSentence && cur.length >= 3) || i === words.length - 1) {
      chunks.push({
        start: cur[0].start,
        end: cur[cur.length - 1].end,
        words: cur,
      });
      cur = [];
    }
  }
  s._chunks = chunks;
}

let renderedSceneIdx = -1;
let renderedChunkIdx = -1;

${ACTOR_STAGE_RUNTIME_JS}

function buildVisualHTML(scene) {
  const v = scene.visual || { kind: 'pulse', text: scene.section };
  if (v.kind === 'loop') {
    const arrowChar = DATA.isVertical ? '↓' : '→';
    return '<div class="loop-row">' + v.steps.map((step, i) => {
      const node = '<div class="loop-node" data-anim-idx="' + i + '">' +
        '<div class="loop-num">STEP 0' + (i + 1) + '</div>' +
        '<div class="loop-label">' + esc(step) + '</div></div>';
      const arrow = i < v.steps.length - 1 ? '<div class="loop-arrow" data-anim-idx="' + i + '">' + arrowChar + '</div>' : '';
      return node + arrow;
    }).join('') + '</div>';
  }
  if (v.kind === 'compare') {
    return '<div class="compare-row">' +
      '<div class="compare-box" data-anim-idx="0"><div class="compare-tag">DEFAULT</div><div class="compare-val">' + esc(v.left) + '</div></div>' +
      '<div class="compare-op" data-anim-idx="1">' + esc(v.op) + '</div>' +
      '<div class="compare-box alt" data-anim-idx="2"><div class="compare-tag">ALTERNATIVE</div><div class="compare-val">' + esc(v.right) + '</div></div>' +
      '</div>';
  }
  if (v.kind === 'cards') {
    return '<div class="cards-list">' + v.items.map((item, i) => (
      '<div class="take-card" data-anim-idx="' + i + '">' +
      '<div class="take-num">' + (i + 1) + '</div>' +
      '<div class="take-text">' + esc(item) + '</div></div>'
    )).join('') + '</div>';
  }
  if (v.kind === 'spotlight') {
    return '<div class="spotlight-card" data-anim-idx="0">' +
      '<div class="spotlight-label">CORE INSIGHT</div>' +
      '<div class="spotlight-text">' + esc(v.text) + '</div></div>';
  }
  const summary = (scene.spokenText || scene.visual_brief || '').split(/(?<=[.!?])\s+/)[0] || scene.section;
  return '<div class="spotlight-card" data-anim-idx="0">' +
    '<div class="spotlight-label">FOCUS</div>' +
    '<div class="spotlight-text">' + esc(summary.slice(0, 120)) + '</div></div>';
}

function findActiveScene(t) {
  for (let i = scenes.length - 1; i >= 0; i--) {
    if (t >= scenes[i].start) return scenes[i];
  }
  return scenes[0];
}

function drawParticles(t) {
  ctx.clearRect(0, 0, DATA.width, DATA.height);
  for (const p of particles) {
    const px = ((p.x + p.vx * t + 10) % 1) * DATA.width;
    const py = ((p.y - p.vy * t + 10) % 1) * DATA.height;
    const twinkle = 0.55 + 0.45 * Math.sin(t * 2.2 + p.phase);
    ctx.beginPath();
    ctx.arc(px, py, p.r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,' + (p.alpha * twinkle).toFixed(3) + ')';
    ctx.fill();
  }
}

window.__seekTo = function(tRaw) {
  const t = clamp(Number(tRaw) || 0, 0, totalDur);
  const scene = findActiveScene(t);
  const localT = Math.max(0, t - scene.start);
  const localDur = Math.max(0.5, scene.duration);
  const localPct = clamp(localT / localDur);

  // Ambient motion
  const wobbleA = Math.sin(t * 0.42);
  const wobbleB = Math.cos(t * 0.33);
  orbA.style.transform = 'translate3d(' + (wobbleA * 72).toFixed(1) + 'px,' + (wobbleB * 48).toFixed(1) + 'px,0) scale(' + (1 + wobbleA * 0.08).toFixed(3) + ')';
  orbB.style.transform = 'translate3d(' + (-wobbleB * 68).toFixed(1) + 'px,' + (wobbleA * 52).toFixed(1) + 'px,0) scale(' + (1 + wobbleB * 0.09).toFixed(3) + ')';
  orbC.style.transform = 'translate3d(' + (Math.sin(t * 0.58) * 90).toFixed(1) + 'px,' + (Math.cos(t * 0.47) * 60).toFixed(1) + 'px,0)';
  bgGrid.style.transform = 'translate3d(' + ((t * 14) % 72).toFixed(1) + 'px,' + ((t * 9) % 72).toFixed(1) + 'px,0)';
  drawParticles(t);

  // Swap scene DOM only when entering a new scene
  if (scene.index !== renderedSceneIdx) {
    renderedSceneIdx = scene.index;
    renderedChunkIdx = -1;
    counterEl.textContent = String(scene.index + 1).padStart(2, '0') + ' / ' + String(scenes.length).padStart(2, '0');
    const secLabel = scene.index === 0 ? 'HOOK · OPENING' : scene.index === scenes.length - 1 ? 'TAKEAWAY · OUTRO' : 'SCENE ' + String(scene.index + 1).padStart(2, '0');
    kickerEl.textContent = secLabel;
    titleEl.textContent = scene.section || ('Scene ' + (scene.index + 1));
    visualSlot.innerHTML = buildVisualHTML(scene);
    actorStage.innerHTML = buildActorStageSVG(scene, DATA.theme, DATA.persona);
    if (scene.imageDataUri) {
      bgPhoto.src = scene.imageDataUri;
      bgPhotoWrap.style.opacity = '0.52';
    } else {
      bgPhotoWrap.style.opacity = '0';
    }
  }

  // Smooth Ken Burns zoom on optional B-roll photo
  if (scene.imageDataUri) {
    const scale = 1.02 + localPct * 0.08;
    const panX = (scene.index % 2 === 0 ? 1 : -1) * (localPct - 0.5) * 24;
    bgPhoto.style.transform = 'scale(' + scale.toFixed(4) + ') translate3d(' + panX.toFixed(1) + 'px,0,0)';
  }

  // Scene entrance + subtle hold drift + clean exit
  const enterDur = 0.55;
  const exitDur = 0.35;
  const enterP = easeOutCubic(localT / enterDur);
  const exitP = localT > localDur - exitDur ? clamp((localDur - localT) / exitDur) : 1;
  const vis = enterP * exitP;

  const titlePop = easeOutCubic((localT - 0.04) / 0.52);
  const titleExitY = (1 - exitP) * -28;
  titleEl.style.opacity = (titlePop * exitP).toFixed(3);
  titleEl.style.transform = 'translate3d(0,' + ((1 - titlePop) * 34 + titleExitY).toFixed(1) + 'px,0)';

  const kickerPop = easeOutCubic(localT / 0.40);
  kickerEl.style.opacity = (kickerPop * exitP).toFixed(3);
  kickerEl.style.transform = 'translate3d(0,' + ((1 - kickerPop) * 18).toFixed(1) + 'px,0)';

  const barPop = easeOutCubic((localT - 0.16) / 0.46);
  accentBarEl.style.opacity = (barPop * exitP).toFixed(3);
  accentBarEl.style.transform = 'scaleX(' + barPop.toFixed(3) + ')';

  // Staggered animation for visual diagram / cards
  const animNodes = visualSlot.querySelectorAll('[data-anim-idx]');
  for (const node of animNodes) {
    const idx = Number(node.getAttribute('data-anim-idx')) || 0;
    const startDelay = 0.24 + idx * 0.22;
    const p = easeOutBack((localT - startDelay) / 0.56);
    const op = easeOutCubic((localT - startDelay) / 0.38) * exitP;
    const drift = Math.sin(localT * 1.4 + idx * 0.9) * 3;
    node.style.opacity = op.toFixed(3);
    node.style.transform = 'translate3d(0,' + ((1 - clamp((localT - startDelay) / 0.46)) * 28 + drift).toFixed(1) + 'px,0) scale(' + (0.92 + 0.08 * p).toFixed(3) + ')';
  }

  // Audio-reactive equalizer driven by real per-frame voice envelope
  const envArr = Array.isArray(scene.envelope) ? scene.envelope : [];
  const voiceLocalT = localT - (scene.audioLeadIn || 0);
  let amp = 0.08;
  if (envArr.length > 0 && voiceLocalT >= 0) {
    const envIdx = Math.min(envArr.length - 1, Math.floor(voiceLocalT * (scene.envelopeFps || 20)));
    amp = envArr[envIdx] ?? 0.08;
  }
  const boost = 0.16 + amp * 0.95;
  for (let i = 0; i < eqCols.length; i++) {
    const center = 1 - Math.abs((i - (eqCols.length - 1) / 2) / ((eqCols.length - 1) / 2));
    const wave = 0.42 + 0.58 * Math.abs(Math.sin(t * 7.5 + i * 0.62));
    const h = 6 + 38 * clamp(boost * (0.35 + 0.65 * center) * wave);
    eqCols[i].style.height = h.toFixed(1) + 'px';
    eqCols[i].style.opacity = (0.42 + 0.58 * clamp(amp * 1.8)).toFixed(2);
  }

  // Drive animated characters, lip-sync, gestures & scene props
  actorStage.style.opacity = exitP.toFixed(3);
  updateActorStage(t, localT, localDur, amp, scene);

  // Word-by-word karaoke caption synced to edge-tts WordBoundary
  const chunks = scene._chunks || [];
  let activeChunkIdx = -1;
  if (chunks.length > 0 && voiceLocalT >= -0.15) {
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const nextStart = i + 1 < chunks.length ? chunks[i + 1].start : scene.audioDuration + 0.6;
      if (voiceLocalT >= c.start - 0.12 && voiceLocalT < nextStart - 0.05) {
        activeChunkIdx = i;
        break;
      }
    }
    if (activeChunkIdx === -1 && voiceLocalT >= chunks[chunks.length - 1].start) {
      activeChunkIdx = chunks.length - 1;
    }
  }

  if (activeChunkIdx >= 0) {
    captionBox.style.opacity = (clamp(vis * 1.35)).toFixed(3);
    const chunk = chunks[activeChunkIdx];
    if (activeChunkIdx !== renderedChunkIdx) {
      renderedChunkIdx = activeChunkIdx;
      captionBox.innerHTML = chunk.words.map((w, wi) => '<span class="cap-word" data-wi="' + wi + '">' + esc(w.text) + '</span>').join(' ');
    }
    const wordEls = captionBox.querySelectorAll('.cap-word');
    for (let wi = 0; wi < chunk.words.length; wi++) {
      const w = chunk.words[wi];
      const el = wordEls[wi];
      if (!el) continue;
      const isActive = voiceLocalT >= w.start - 0.04 && voiceLocalT <= w.end + 0.08;
      const isSpoken = voiceLocalT > w.end + 0.08;
      el.className = 'cap-word' + (isActive ? ' active' : isSpoken ? ' spoken' : '');
    }
  } else {
    captionBox.style.opacity = '0';
  }

  // Progress bar
  progressFill.style.width = ((t / totalDur) * 100).toFixed(3) + '%';
  progressTime.textContent = fmtTime(t) + ' / ' + fmtTime(totalDur);
};

// Render frame 0 immediately
window.__seekTo(0);
</script>
</body>
</html>`;
}
