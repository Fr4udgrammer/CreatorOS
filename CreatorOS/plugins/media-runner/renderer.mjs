import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import puppeteer from 'puppeteer-core';
import { buildMotionStageHTML, TONE_THEMES } from './template.mjs';

const execFileAsync = promisify(execFile);

const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/chromium-browser';
const TTS_PYTHON = process.env.TTS_PYTHON || '/opt/tts-venv/bin/python';
const TTS_SCRIPT = path.resolve('/app/tts.py');

const FPS = 24;
const ENVELOPE_FPS = 20;
const LEAD_IN_SEC = 0.35;
const TAIL_OUT_SEC = 0.45;
const MAX_SCENES = 12;

export const FORMAT_SIZES = {
  landscape: { width: 1280, height: 720, label: '16:9 HD' },
  vertical: { width: 720, height: 1280, label: '9:16 Shorts' },
  square: { width: 1080, height: 1080, label: '1:1 Square' },
};

function formatSrtTime(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = Math.floor(s % 60);
  const ms = Math.floor((s - Math.floor(s)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function cleanSpeechText(raw) {
  return String(raw || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[*_`#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolve the actual spoken text for each scene:
 * 1. If script.narration exists and shot cues look short/instructional, split script.narration proportionally.
 * 2. Otherwise use shot.narration_cue (and script.hook for Scene 1 if richer).
 */
function resolveSpokenScenes(script, rawShots) {
  const shots = Array.isArray(rawShots) && rawShots.length > 0
    ? rawShots.slice(0, MAX_SCENES)
    : [{
        section: script.title || 'CreatorOS Explainer',
        narration_cue: script.hook || script.narration || script.title || 'Welcome to this explainer.',
        visual_brief: '',
        on_screen_text: [script.title || 'Key Takeaway'],
        duration_seconds: 8,
      }];

  const fullNarration = cleanSpeechText(script.narration || '');
  const fullSentences = fullNarration
    ? fullNarration.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean)
    : [];

  // Heuristic: do most shot cues look like meta-instructions ("Explain ...", "Demonstrate ...", "Provide ...")?
  const cueMetaCount = shots.filter((s) => /^(explain|demonstrate|provide|summarize|show|introduce|describe|highlight|discuss)\b/i.test(String(s?.narration_cue || '').trim())).length;
  const shouldUseFullNarration = fullSentences.length >= shots.length && (cueMetaCount >= Math.ceil(shots.length / 3) || shots.some((s) => String(s?.narration_cue || '').trim().length < 24));

  const distributedNarration = [];
  if (shouldUseFullNarration) {
    const perScene = fullSentences.length / shots.length;
    for (let i = 0; i < shots.length; i++) {
      const start = Math.round(i * perScene);
      const end = i === shots.length - 1 ? fullSentences.length : Math.round((i + 1) * perScene);
      distributedNarration.push(fullSentences.slice(start, Math.max(start + 1, end)).join(' '));
    }
  }

  return shots.map((shot, i) => {
    let spoken = '';
    if (shouldUseFullNarration && distributedNarration[i]) {
      spoken = distributedNarration[i];
    } else {
      spoken = cleanSpeechText(shot.narration_cue || '');
      if (i === 0 && script.hook && spoken.length < cleanSpeechText(script.hook).length) {
        spoken = cleanSpeechText(script.hook);
      }
    }
    if (!spoken) {
      spoken = cleanSpeechText(shot.section || script.title || `Scene ${i + 1}`);
    }
    // Keep draft scenes crisp so total render time stays snappy while sounding complete
    if (spoken.length > 680) {
      const cut = spoken.slice(0, 680);
      const lastDot = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
      spoken = lastDot > 240 ? cut.slice(0, lastDot + 1) : cut;
    }
    return {
      ...shot,
      section: String(shot.section || `Scene ${i + 1}`).trim(),
      spokenText: spoken,
      on_screen_text: Array.isArray(shot.on_screen_text) ? shot.on_screen_text : [],
    };
  });
}

async function synthesizeSceneVoice(text, voice, rate, pitch, outMp3, outWordsJson) {
  await execFileAsync(
    TTS_PYTHON,
    [
      TTS_SCRIPT,
      '--text', text,
      '--voice', voice,
      '--rate', rate,
      '--pitch', pitch,
      '--out-audio', outMp3,
      '--out-words', outWordsJson,
    ],
    { timeout: 60000 }
  );
  const meta = JSON.parse(await fs.readFile(outWordsJson, 'utf8'));
  return meta;
}

/**
 * Compute normalized per-frame RMS amplitude envelope (0..1) from an audio file.
 * Drives the live equalizer bars in the Chromium motion stage.
 */
async function extractAmplitudeEnvelope(audioPath, fps = ENVELOPE_FPS) {
  try {
    const sampleRate = 8000;
    const { stdout } = await execFileAsync(
      'ffmpeg',
      ['-i', audioPath, '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', '-'],
      { encoding: 'buffer', maxBuffer: 25 * 1024 * 1024, timeout: 30000 }
    );
    const totalSamples = Math.floor(stdout.length / 2);
    const windowSize = Math.max(1, Math.floor(sampleRate / fps));
    const vals = [];
    let maxRms = 0.001;
    for (let i = 0; i < totalSamples; i += windowSize) {
      let sumSq = 0;
      const end = Math.min(totalSamples, i + windowSize);
      const count = end - i;
      for (let j = i; j < end; j++) {
        const s = stdout.readInt16LE(j * 2) / 32768;
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, count));
      if (rms > maxRms) maxRms = rms;
      vals.push(rms);
    }
    return vals.map((v) => Number(Math.min(1, v / (maxRms * 0.85)).toFixed(3)));
  } catch {
    return [];
  }
}

/**
 * Optionally fetch verified image asset as a base64 data URI for the scene background.
 * Strict size/timeout guard so offline or broken URLs never block a render.
 */
async function tryLoadVerifiedImage(assets, sceneNumber) {
  const match = (Array.isArray(assets) ? assets : []).find(
    (a) =>
      Number(a?.scene_number) === sceneNumber &&
      a?.asset_type === 'image' &&
      a?.license_status === 'verified' &&
      /^https?:\/\//i.test(String(a?.source_url || '')) &&
      /\.(png|jpe?g|webp)(\?|$)/i.test(String(a?.source_url || ''))
  );
  if (!match) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(match.source_url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || 'image/jpeg';
    if (!ct.startsWith('image/')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 5 * 1024 * 1024 || buf.length < 1024) return null;
    return `data:${ct};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

/**
 * Build a pleasant, subtle ambient music bed matching the tone chord using FFmpeg synthesis.
 */
async function buildAmbientMusicBed(outWav, totalDuration, chord) {
  const [f0, f1, f2, f3] = chord || [110, 130.81, 164.81, 196.0];
  const d = Math.max(2, totalDuration).toFixed(2);
  const fadeOut = Math.max(0.5, totalDuration - 2.4).toFixed(2);
  // Warm detuned harmonic pad with gentle tremolo and soft low-pass warmth
  const expr = `0.30*sin(2*PI*${f0}*t)+0.22*sin(2*PI*${f1}*t)*(0.85+0.15*sin(2*PI*0.18*t))+0.18*sin(2*PI*${f2}*t)*(0.85+0.15*cos(2*PI*0.14*t))+0.14*sin(2*PI*${f3}*t)+0.16*sin(2*PI*${(f0 / 2).toFixed(2)}*t)`;
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-f', 'lavfi',
      '-i', `aevalsrc=${expr}:s=44100:d=${d}`,
      '-af', `lowpass=f=680,highpass=f=55,volume=0.14,afade=t=in:st=0:d=1.6,afade=t=out:st=${fadeOut}:d=2.2`,
      '-ac', '2',
      outWav,
    ],
    { timeout: 60000 }
  );
}

/**
 * Build a subtle crisp transition chime/whoosh SFX placed at each scene change.
 */
async function buildTransitionWhoosh(outWav) {
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-f', 'lavfi',
      '-i', `anoisesrc=color=pink:d=0.38:r=44100:a=0.16`,
      '-af', 'bandpass=f=620:width_type=o:w=1.8,afade=t=in:st=0:d=0.12,afade=t=out:st=0.14:d=0.22,volume=0.32',
      '-ac', '2',
      outWav,
    ],
    { timeout: 20000 }
  );
}

/**
 * Mix all scene voice tracks + subtle ambient music + transition whooshes,
 * then normalize master loudness to -14 LUFS (YouTube standard).
 */
async function masterAudioTrack({ outM4a, totalDuration, scenes, musicWav, whooshWav, workDir }) {
  const inputs = ['-y', '-i', musicWav, '-i', whooshWav];
  const filterParts = [];
  const mixLabels = ['[0:a]']; // ambient bed

  // Voiceover tracks delayed to scene start + lead-in
  let inputIdx = 2;
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    inputs.push('-i', s.audioPath);
    const delayMs = Math.round((s.start + LEAD_IN_SEC) * 1000);
    filterParts.push(`[${inputIdx}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=1.18[v${i}]`);
    mixLabels.push(`[v${i}]`);
    inputIdx++;
  }

  // Transition whooshes on scene boundaries (skip scene 0)
  if (scenes.length > 1) {
    const splitNames = scenes.slice(1).map((_, i) => `[ws${i}]`);
    filterParts.push(`[1:a]asplit=${scenes.length - 1}${splitNames.join('')}`);
    for (let i = 1; i < scenes.length; i++) {
      const delayMs = Math.max(0, Math.round((scenes[i].start - 0.14) * 1000));
      filterParts.push(`[ws${i - 1}]adelay=${delayMs}|${delayMs}[wd${i - 1}]`);
      mixLabels.push(`[wd${i - 1}]`);
    }
  }

  const mixIn = mixLabels.join('');
  filterParts.push(
    `${mixIn}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=0:normalize=0,atrim=0:${totalDuration.toFixed(3)},loudnorm=I=-14:TP=-1.5:LRA=11[aout]`
  );

  const filterGraph = filterParts.join(';');

  await execFileAsync(
    'ffmpeg',
    [
      ...inputs,
      '-filter_complex', filterGraph,
      '-map', '[aout]',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '44100',
      '-ac', '2',
      outM4a,
    ],
    { timeout: 120000 }
  );
}

/**
 * Write an editable HyperFrames-compatible composition folder + SRT captions.
 */
async function writeHyperFramesBundle(compDir, projectId, script, scenes, size, tone, totalDuration) {
  const theme = TONE_THEMES[tone] || TONE_THEMES.cinematic;
  await fs.mkdir(path.join(compDir, 'compositions'), { recursive: true });
  await fs.mkdir(path.join(compDir, 'assets'), { recursive: true });

  const hosts = [];
  const audioTags = [];
  const srtBlocks = [];
  let srtIdx = 1;

  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const sceneId = `scene_${i + 1}`;
    const audioFile = `voice_${sceneId}.mp3`;
    await fs.copyFile(s.audioPath, path.join(compDir, 'assets', audioFile));

    hosts.push(
      `  <section class="clip" data-start="${s.start.toFixed(3)}" data-duration="${s.duration.toFixed(3)}" data-composition-id="${sceneId}" data-track-kind="graphics"></section>`
    );
    audioTags.push(
      `  <audio id="audio_${sceneId}" class="clip" src="assets/${audioFile}" data-start="${(s.start + LEAD_IN_SEC).toFixed(3)}" data-duration="${s.audioDuration.toFixed(3)}"></audio>`
    );

    // Editable sub-composition HTML
    const sceneHtml = `<template>
  <style>
    #root {
      width: ${size.width}px;
      height: ${size.height}px;
      background: ${theme.bg0};
      color: ${theme.text};
      font-family: "Noto Sans", system-ui, sans-serif;
      display: flex;
      flex-direction: column;
      justify-content: center;
      padding: 72px;
      box-sizing: border-box;
      border-top: 6px solid ${theme.accent};
    }
    .tag { font-size: 20px; letter-spacing: 0.14em; text-transform: uppercase; color: ${theme.accent}; font-weight: 700; }
    h1 { font-size: 52px; margin: 16px 0; line-height: 1.1; }
    p { font-size: 26px; color: ${theme.muted}; line-height: 1.4; }
  </style>
  <div id="root">
    <div class="tag">Scene ${i + 1} · ${s.section.replace(/</g, '&lt;')}</div>
    <h1>${(s.on_screen_text.join(' · ') || s.section).replace(/</g, '&lt;')}</h1>
    <p>${s.spokenText.replace(/</g, '&lt;')}</p>
  </div>
</template>
`;
    await fs.writeFile(path.join(compDir, 'compositions', `${sceneId}.html`), sceneHtml, 'utf8');

    // Crisp sentence-timed SRT entries from word timings
    const words = Array.isArray(s.words) ? s.words : [];
    const perChunk = 8;
    for (let w = 0; w < words.length; w += perChunk) {
      const grp = words.slice(w, w + perChunk);
      const st = s.start + LEAD_IN_SEC + grp[0].start;
      const en = s.start + LEAD_IN_SEC + grp[grp.length - 1].end;
      srtBlocks.push(`${srtIdx++}\n${formatSrtTime(st)} --> ${formatSrtTime(en)}\n${grp.map((x) => x.text).join(' ')}\n`);
    }
  }

  const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${String(script.title || projectId).replace(/</g, '&lt;')}</title></head>
<body>
<main id="video" data-duration="${totalDuration.toFixed(3)}" data-width="${size.width}" data-height="${size.height}" data-fps="${FPS}" data-tone="${tone}">
${hosts.join('\n')}
${audioTags.join('\n')}
</main>
</body>
</html>
`;
  await fs.writeFile(path.join(compDir, 'index.html'), indexHtml, 'utf8');
  await fs.writeFile(path.join(compDir, 'captions.srt'), srtBlocks.join('\n'), 'utf8');
}

/**
 * Render the HTML5 motion stage deterministically frame-by-frame via headless Chromium,
 * piping JPEG frames into FFmpeg and muxing the mastered -14 LUFS audio track.
 */
async function renderStageToMP4({ stageHtmlPath, audioM4a, outMP4, thumbPath, size, totalDuration, heroFrameTime }) {
  const totalFrames = Math.max(1, Math.ceil(totalDuration * FPS));
  const heroFrameIdx = Math.min(totalFrames - 1, Math.max(0, Math.round(heroFrameTime * FPS)));

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu-sandbox',
      '--disable-gpu',
      '--disable-extensions',
      '--hide-scrollbars',
      '--mute-audio',
      '--font-render-hinting=none',
    ],
  });

  const ffmpeg = spawn(
    'ffmpeg',
    [
      '-y',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-framerate', String(FPS),
      '-i', '-',
      '-i', audioM4a,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '21',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-shortest',
      '-movflags', '+faststart',
      outMP4,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] }
  );

  let ffStderr = '';
  ffmpeg.stderr.on('data', (chunk) => {
    ffStderr += chunk.toString();
    if (ffStderr.length > 8000) ffStderr = ffStderr.slice(-8000);
  });

  const ffmpegDone = new Promise((resolve, reject) => {
    ffmpeg.on('error', reject);
    ffmpeg.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg mux failed (exit ${code}): ${ffStderr.slice(-500)}`));
    });
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: size.width, height: size.height, deviceScaleFactor: 1 });
    await page.goto(`file://${stageHtmlPath}`, { waitUntil: 'load', timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);

    // Use raw CDP screenshot for maximum throughput & deterministic capture
    const cdp = await page.createCDPSession();

    for (let f = 0; f < totalFrames; f++) {
      const t = f / FPS;
      await page.evaluate((time) => window.__seekTo(time), t);
      const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 88,
        optimizeForSpeed: true,
      });
      const buf = Buffer.from(data, 'base64');

      if (f === heroFrameIdx && thumbPath) {
        await fs.writeFile(thumbPath, buf);
      }

      if (!ffmpeg.stdin.write(buf)) {
        await new Promise((resolve) => ffmpeg.stdin.once('drain', resolve));
      }
    }

    ffmpeg.stdin.end();
    await ffmpegDone;
  } finally {
    if (ffmpeg.exitCode === null) {
      ffmpeg.kill('SIGKILL');
    }
    await browser.close().catch(() => {});
  }
}

export async function renderAnimatedProject({ renderDir, input, engineLabel = 'hyperframes-chromium-tts' }) {
  const projectId = String(input.project_id || '').trim();
  const channelTenant = String(input.channel?.tenant_id || 'default').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!/^[0-9a-fA-F-]{36}$/.test(projectId)) {
    throw new Error('Valid project_id UUID is required');
  }

  const format = FORMAT_SIZES[input.format] ? input.format : 'landscape';
  const size = FORMAT_SIZES[format];
  const tone = TONE_THEMES[input.tone] ? input.tone : 'cinematic';
  const theme = TONE_THEMES[tone];
  const script = input.script || {};
  const assets = Array.isArray(input.assets) ? input.assets : [];

  const relDir = path.join(channelTenant, projectId);
  const absDir = path.join(renderDir, relDir);
  const compDir = path.join(absDir, 'composition');
  const workDir = path.join(absDir, `.work_${crypto.randomUUID()}`);
  await fs.mkdir(absDir, { recursive: true });
  await fs.mkdir(workDir, { recursive: true });

  try {
    // 1. Resolve spoken text per scene from shot plan + script narration
    const spokenScenes = resolveSpokenScenes(script, input.shot_plan);

    // 2. Synthesize real neural voiceover + word timings + waveform envelope per scene
    let cursor = 0;
    let voiceEngineUsed = 'edge-tts';
    let voiceNameUsed = theme.voice;
    const timelineScenes = [];

    for (let i = 0; i < spokenScenes.length; i++) {
      const s = spokenScenes[i];
      const audioPath = path.join(workDir, `voice_${i}.mp3`);
      const wordsPath = path.join(workDir, `words_${i}.json`);
      const ttsMeta = await synthesizeSceneVoice(
        s.spokenText,
        theme.voice,
        theme.rate,
        theme.pitch,
        audioPath,
        wordsPath
      );
      if (ttsMeta.engine !== 'edge-tts') {
        voiceEngineUsed = ttsMeta.engine;
        voiceNameUsed = ttsMeta.voice;
      }

      const envelope = await extractAmplitudeEnvelope(audioPath, ENVELOPE_FPS);
      const imageDataUri = await tryLoadVerifiedImage(assets, i + 1);
      const audioDuration = Math.max(0.8, Number(ttsMeta.duration) || 3);
      const sceneDuration = LEAD_IN_SEC + audioDuration + TAIL_OUT_SEC;

      timelineScenes.push({
        ...s,
        start: Number(cursor.toFixed(3)),
        duration: Number(sceneDuration.toFixed(3)),
        audioDuration: Number(audioDuration.toFixed(3)),
        audioLeadIn: LEAD_IN_SEC,
        audioPath,
        words: ttsMeta.words || [],
        envelope,
        envelopeFps: ENVELOPE_FPS,
        imageDataUri,
      });

      cursor += sceneDuration;
    }

    const totalDuration = Number(Math.max(2, cursor).toFixed(3));

    // 3. Write editable HyperFrames composition bundle + SRT captions
    await writeHyperFramesBundle(compDir, projectId, script, timelineScenes, size, tone, totalDuration);

    // 4. Generate ambient music bed + scene transition whoosh + master at -14 LUFS
    const musicWav = path.join(workDir, 'music_bed.wav');
    const whooshWav = path.join(workDir, 'whoosh.wav');
    const masterM4a = path.join(workDir, 'master_audio.m4a');

    await Promise.all([
      buildAmbientMusicBed(musicWav, totalDuration, theme.musicChord),
      buildTransitionWhoosh(whooshWav),
    ]);
    await masterAudioTrack({
      outM4a: masterM4a,
      totalDuration,
      scenes: timelineScenes,
      musicWav,
      whooshWav,
      workDir,
    });

    // 5. Write deterministic animated motion stage HTML (self-contained, zero network deps)
    const stageHtml = buildMotionStageHTML({
      title: script.title || 'CreatorOS Studio',
      format,
      width: size.width,
      height: size.height,
      tone,
      totalDuration,
      scenes: timelineScenes,
    });
    const stageHtmlPath = path.join(compDir, 'stage.html');
    await fs.writeFile(stageHtmlPath, stageHtml, 'utf8');

    // 6. Render real 30fps animated frames in headless Chromium & mux with mastered audio
    const mp4Name = `${projectId}.mp4`;
    const thumbName = `${projectId}_thumb.jpg`;
    const absMP4 = path.join(absDir, mp4Name);
    const absThumb = path.join(absDir, thumbName);
    const heroFrameTime = Math.min(totalDuration * 0.5, Math.min(1.8, (timelineScenes[0]?.duration || 3) * 0.45));

    await renderStageToMP4({
      stageHtmlPath,
      audioM4a: masterM4a,
      outMP4: absMP4,
      thumbPath: absThumb,
      size,
      totalDuration,
      heroFrameTime,
    });

    const stat = await fs.stat(absMP4);
    const relMP4 = `${channelTenant}/${projectId}/${mp4Name}`;
    return {
      ok: true,
      output_path: relMP4,
      metadata: {
        output_path: relMP4,
        thumbnail_path: `${channelTenant}/${projectId}/${thumbName}`,
        composition_index: `${channelTenant}/${projectId}/composition/index.html`,
        composition_stage: `${channelTenant}/${projectId}/composition/stage.html`,
        captions_srt: `${channelTenant}/${projectId}/composition/captions.srt`,
        format,
        tone,
        width: size.width,
        height: size.height,
        fps: FPS,
        scene_count: timelineScenes.length,
        has_voiceover: true,
        voice_engine: voiceEngineUsed,
        voice_name: voiceNameUsed,
        has_captions: true,
        has_music_bed: true,
        loudness_lufs: -14,
        total_duration_seconds: totalDuration,
        size_bytes: stat.size,
        engine: engineLabel,
      },
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
