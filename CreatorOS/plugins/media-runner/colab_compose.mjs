import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  buildAmbientMusicBed,
  buildTransitionWhoosh,
  FORMAT_SIZES,
  formatSrtTime,
  FPS,
  LEAD_IN_SEC,
  mapWithConcurrency,
  masterAudioTrack,
  resolveSpokenScenes,
  synthesizeSceneVoiceCached,
  TAIL_OUT_SEC,
} from './renderer.mjs';
import { TONE_THEMES } from './template.mjs';

const execFileAsync = promisify(execFile);
const TTS_CONCURRENCY = 4;

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw new Error('Render cancelled (client disconnected)');
  }
}

function formatAssTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(raw) {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, ' ')
    .trim();
}

export function buildCaptionsFiles(scenes, size) {
  const srtBlocks = [];
  const assLines = [];
  const fontSize = size.width >= 1000 ? 46 : size.height > size.width ? 44 : 42;
  const marginV = size.height > size.width ? 140 : 48;
  const marginLR = Math.round(size.width * 0.07);

  assLines.push(
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${size.width}`,
    `PlayResY: ${size.height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,DejaVu Sans,${fontSize},&H00FFFFFF,&H0000D7FF,&H00121212,&H96000000,-1,0,0,0,100,100,0,0,1,3,1.5,2,${marginLR},${marginLR},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  );

  let srtIdx = 1;
  const wordsPerLine = size.height > size.width ? 4 : 6;

  for (const s of scenes) {
    const words = Array.isArray(s.words) ? s.words : [];
    if (words.length === 0) {
      const st = s.start + LEAD_IN_SEC;
      const en = s.start + LEAD_IN_SEC + s.audioDuration;
      const txt = escapeAssText(s.spokenText).slice(0, 120);
      if (txt) {
        srtBlocks.push(`${srtIdx++}\n${formatSrtTime(st)} --> ${formatSrtTime(en)}\n${txt}\n`);
        assLines.push(`Dialogue: 0,${formatAssTime(st)},${formatAssTime(en)},Default,,0,0,0,,${txt}`);
      }
      continue;
    }

    for (let w = 0; w < words.length; w += wordsPerLine) {
      const grp = words.slice(w, w + wordsPerLine);
      const st = s.start + LEAD_IN_SEC + Number(grp[0].start || 0);
      const en = s.start + LEAD_IN_SEC + Math.max(Number(grp[grp.length - 1].end || 0), Number(grp[0].start || 0) + 0.25);
      const text = grp.map((x) => String(x.text || '').trim()).filter(Boolean).join(' ');
      if (!text) continue;
      srtBlocks.push(`${srtIdx++}\n${formatSrtTime(st)} --> ${formatSrtTime(en)}\n${text}\n`);
      assLines.push(`Dialogue: 0,${formatAssTime(st)},${formatAssTime(en)},Default,,0,0,0,,${escapeAssText(text)}`);
    }
  }

  return {
    srt: srtBlocks.join('\n'),
    ass: assLines.join('\n') + '\n',
  };
}

function escapeFFmpegFilterPath(filePath) {
  return String(filePath)
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

async function probeDurationSeconds(clipPath) {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        clipPath,
      ],
      { timeout: 15000 }
    );
    const val = Number.parseFloat(stdout.trim());
    if (Number.isFinite(val) && val > 0.2) {
      return val;
    }
  } catch {
    // Fallback below
  }
  return 3.0;
}

function resolveSafeClipPath(renderDir, relPath) {
  const cleaned = String(relPath || '').trim().replace(/^\/+/, '');
  if (!cleaned) return null;
  const baseDir = path.resolve(renderDir);
  const abs = path.resolve(baseDir, cleaned);
  if (abs !== baseDir && !abs.startsWith(baseDir + path.sep)) {
    return null;
  }
  return abs;
}

async function prepareSceneSegment({ clipAbsPath, outSegmentMP4, targetDuration, size, loopMode, bgColor, workDir, sceneIdx }) {
  const durStr = Math.max(0.8, targetDuration).toFixed(3);
  const scaleCrop = `scale=${size.width}:${size.height}:force_original_aspect_ratio=increase,crop=${size.width}:${size.height},setsar=1,fps=${FPS},format=yuv420p`;

  let hasClip = false;
  if (clipAbsPath) {
    try {
      const st = await fs.stat(clipAbsPath);
      hasClip = st.size >= 1024;
    } catch {
      hasClip = false;
    }
  }

  if (!hasClip) {
    const colorHex = String(bgColor || '#0f172a').replace(/^#/, '0x');
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-f', 'lavfi',
        '-i', `color=c=${colorHex}:s=${size.width}x${size.height}:r=${FPS}:d=${durStr}`,
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '22',
        '-pix_fmt', 'yuv420p',
        '-an',
        outSegmentMP4,
      ],
      { timeout: 60000 }
    );
    return;
  }

  const clipDur = await probeDurationSeconds(clipAbsPath);
  let sourceForLoop = clipAbsPath;
  let vf = scaleCrop;

  if (clipDur < targetDuration - 0.15) {
    if (loopMode === 'slowmo_loop') {
      vf = `setpts=1.45*PTS,${scaleCrop}`;
    } else {
      // Default: seamless ping-pong cycle (forward -> reverse) so there is no hard jump cut on loop.
      const pingPongPath = path.join(workDir, `pingpong_${sceneIdx}.mp4`);
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-i', clipAbsPath,
          '-filter_complex', '[0:v]split[fwd][rev];[rev]reverse[r];[fwd][r]concat=n=2:v=1:a=0[v]',
          '-map', '[v]',
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-crf', '18',
          '-pix_fmt', 'yuv420p',
          '-an',
          pingPongPath,
        ],
        { timeout: 90000 }
      );
      sourceForLoop = pingPongPath;
    }
  }

  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-stream_loop', '-1',
      '-i', sourceForLoop,
      '-t', durStr,
      '-vf', vf,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '20',
      '-pix_fmt', 'yuv420p',
      '-r', String(FPS),
      '-an',
      outSegmentMP4,
    ],
    { timeout: 120000 }
  );
}

export async function composeColabVideoProject({ renderDir, input, signal }) {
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
  const colabMeta = input.colab_video && typeof input.colab_video === 'object' ? input.colab_video : {};
  const loopMode = colabMeta.loop_mode === 'slowmo_loop' ? 'slowmo_loop' : 'pingpong';
  const colabModel = String(colabMeta.model_name || 'HunyuanVideo');

  const relDir = path.join(channelTenant, projectId);
  const absDir = path.join(renderDir, relDir);
  const compDir = path.join(absDir, 'composition');
  const ttsCacheDir = path.join(absDir, '.tts_cache');
  const workDir = path.join(absDir, `.colab_work_${crypto.randomUUID()}`);
  await fs.mkdir(absDir, { recursive: true });
  await fs.mkdir(compDir, { recursive: true });
  await fs.mkdir(workDir, { recursive: true });

  const startedAt = Date.now();
  try {
    const spokenScenes = resolveSpokenScenes(script, input.shot_plan);

    // 1. Synthesize all scene voiceovers (Edge TTS or ElevenLabs)
    const ttsConfig = input.tts && typeof input.tts === 'object' ? input.tts : null;
    const useElevenLabs = ttsConfig?.provider === 'elevenlabs' && Boolean(ttsConfig?.api_key);
    const ttsConcurrency = useElevenLabs ? 2 : TTS_CONCURRENCY;
    let voiceEngineUsed = useElevenLabs ? 'elevenlabs' : 'edge-tts';
    let voiceNameUsed = useElevenLabs ? String(ttsConfig.voice_id || 'JBFqnCBsd6RMkjVDRZzb') : theme.voice;

    const synthResults = await mapWithConcurrency(spokenScenes, ttsConcurrency, async (s, i) => {
      throwIfAborted(signal);
      const audioPath = path.join(workDir, `voice_${i}.mp3`);
      const wordsPath = path.join(workDir, `words_${i}.json`);
      const ttsMeta = await synthesizeSceneVoiceCached(
        ttsCacheDir,
        s.spokenText,
        theme.voice,
        theme.rate,
        theme.pitch,
        audioPath,
        wordsPath,
        ttsConfig
      );
      if (ttsMeta.engine) {
        voiceEngineUsed = ttsMeta.engine;
        voiceNameUsed = ttsMeta.voice || voiceNameUsed;
      }
      return { s, audioPath, ttsMeta };
    });

    let cursor = 0;
    const timelineScenes = synthResults.map(({ s, audioPath, ttsMeta }) => {
      const audioDuration = Math.max(0.8, Number(ttsMeta.duration) || 3);
      const sceneDuration = LEAD_IN_SEC + audioDuration + TAIL_OUT_SEC;
      const entry = {
        ...s,
        start: Number(cursor.toFixed(3)),
        duration: Number(sceneDuration.toFixed(3)),
        audioDuration: Number(audioDuration.toFixed(3)),
        audioLeadIn: LEAD_IN_SEC,
        audioPath,
        words: ttsMeta.words || [],
      };
      cursor += sceneDuration;
      return entry;
    });

    const totalDuration = Number(Math.max(2, cursor).toFixed(3));
    throwIfAborted(signal);

    // 2. Build ambient bed, transition whoosh, captions (.srt + .ass), and master -14 LUFS audio
    const musicWav = path.join(workDir, 'music_bed.wav');
    const whooshWav = path.join(workDir, 'whoosh.wav');
    const masterM4a = path.join(workDir, 'master_audio.m4a');
    const captions = buildCaptionsFiles(timelineScenes, size);
    const assPath = path.join(workDir, 'captions.ass');

    await Promise.all([
      fs.writeFile(path.join(compDir, 'captions.srt'), captions.srt, 'utf8'),
      fs.writeFile(assPath, captions.ass, 'utf8'),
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
    throwIfAborted(signal);

    // 3. Normalize & match every Colab scene clip to its exact voiceover duration
    const segmentPaths = [];
    for (let i = 0; i < timelineScenes.length; i++) {
      throwIfAborted(signal);
      const scene = timelineScenes[i];
      const clipAbs = resolveSafeClipPath(renderDir, scene.visual_clip_path);
      const segMP4 = path.join(workDir, `seg_${i}.mp4`);
      await prepareSceneSegment({
        clipAbsPath: clipAbs,
        outSegmentMP4: segMP4,
        targetDuration: scene.duration,
        size,
        loopMode,
        bgColor: theme.bg0,
        workDir,
        sceneIdx: i,
      });
      segmentPaths.push(segMP4);
    }

    const concatListPath = path.join(workDir, 'concat.txt');
    await fs.writeFile(
      concatListPath,
      segmentPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'),
      'utf8'
    );

    const mp4Name = `${projectId}.mp4`;
    const thumbName = `${projectId}_thumb.jpg`;
    const absMP4 = path.join(absDir, mp4Name);
    const absThumb = path.join(absDir, thumbName);
    const tmpOut = path.join(workDir, 'final_colab_mux.mp4');

    // 4. Concat scene segments, burn synced .ass captions, and mux mastered -14 LUFS audio
    const escapedAss = escapeFFmpegFilterPath(assPath);
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-f', 'concat',
        '-safe', '0',
        '-i', concatListPath,
        '-i', masterM4a,
        '-vf', `subtitles='${escapedAss}'`,
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '20',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-shortest',
        '-movflags', '+faststart',
        tmpOut,
      ],
      { timeout: 240000 }
    );

    await fs.rename(tmpOut, absMP4);

    // 5. Extract hero thumbnail
    const heroTime = Math.min(totalDuration * 0.4, 1.5).toFixed(2);
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-ss', heroTime,
        '-i', absMP4,
        '-vframes', '1',
        '-q:v', '3',
        absThumb,
      ],
      { timeout: 30000 }
    ).catch(() => {});

    const stat = await fs.stat(absMP4);
    const renderMs = Date.now() - startedAt;
    const relMP4 = `${channelTenant}/${projectId}/${mp4Name}`;
    console.log(`[media-runner] composed Colab video ${projectId} (${totalDuration}s, ${size.width}x${size.height}, ${timelineScenes.length} scenes, ${loopMode}) in ${(renderMs / 1000).toFixed(1)}s`);

    return {
      ok: true,
      output_path: relMP4,
      metadata: {
        output_path: relMP4,
        thumbnail_path: `${channelTenant}/${projectId}/${thumbName}`,
        captions_srt: `${channelTenant}/${projectId}/composition/captions.srt`,
        format,
        tone,
        width: size.width,
        height: size.height,
        fps: FPS,
        render_ms: renderMs,
        scene_count: timelineScenes.length,
        has_voiceover: true,
        voice_engine: voiceEngineUsed,
        voice_name: voiceNameUsed,
        has_captions: true,
        has_music_bed: true,
        loudness_lufs: -14,
        total_duration_seconds: totalDuration,
        size_bytes: stat.size,
        engine: 'colab-gpu-ffmpeg-compose',
        colab_model: colabModel,
        loop_mode: loopMode,
      },
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
