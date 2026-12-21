import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 9100);
const RENDER_DIR = path.resolve(process.env.RENDER_ARTIFACTS_DIR || '/data/renders');
const SHARED_SECRET = (process.env.MEDIA_RUNNER_SECRET || '').trim();

const FORMAT_SIZES = {
  landscape: { width: 1280, height: 720, label: '16:9 HD' },
  vertical: { width: 720, height: 1280, label: '9:16 Shorts' },
  square: { width: 1080, height: 1080, label: '1:1 Square' },
};

const TONE_PALETTES = {
  polished: { bg: '#0f172a', accent: '#0d9488', text: '#f8fafc', muted: '#94a3b8' },
  cinematic: { bg: '#09090b', accent: '#e11d74', text: '#fafafa', muted: '#a1a1aa' },
  chaotic: { bg: '#1e1b4b', accent: '#f59e0b', text: '#fef3c7', muted: '#c7d2fe' },
  default: { bg: '#111827', accent: '#14b8a6', text: '#f9fafb', muted: '#9ca3af' },
};

function sendJSON(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 4 * 1024 * 1024) {
      throw new Error('Request payload too large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function verifyAuth(req, rawBody) {
  if (!SHARED_SECRET) return true;
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (bearer && bearer.length === SHARED_SECRET.length) {
    if (crypto.timingSafeEqual(Buffer.from(bearer), Buffer.from(SHARED_SECRET))) {
      return true;
    }
  }
  const sig = String(req.headers['x-creatoros-signature'] || '').trim();
  if (!sig) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', SHARED_SECRET).update(rawBody).digest('hex');
  if (sig.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

function escapeDrawtext(input) {
  return String(input || '')
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/\r?\n/g, ' ');
}

function wrapLine(text, maxChars = 42) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = (cur ? cur + ' ' : '') + w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3).join('\n');
}

function formatSrtTime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},000`;
}

async function buildHyperFramesComposition(compDir, projectId, script, shots, format, tone) {
  const size = FORMAT_SIZES[format] || FORMAT_SIZES.landscape;
  const pal = TONE_PALETTES[tone] || TONE_PALETTES.polished;
  await fs.mkdir(path.join(compDir, 'compositions'), { recursive: true });

  let cursor = 0;
  const hosts = [];
  const srtLines = [];

  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i] || {};
    const dur = Math.max(2, Math.min(30, Number(shot.duration_seconds) || 5));
    const sceneId = `scene_${i + 1}`;
    const heading = shot.section || `Scene ${i + 1}`;
    const cue = shot.narration_cue || '';
    const onScreen = Array.isArray(shot.on_screen_text) ? shot.on_screen_text.join(' · ') : '';

    hosts.push(
      `  <section class="clip" data-start="${cursor}" data-duration="${dur}" data-composition-id="${sceneId}" data-track-kind="graphics"></section>`
    );

    const sceneHtml = `<template>
  <style>
    #root {
      width: ${size.width}px;
      height: ${size.height}px;
      background: ${pal.bg};
      color: ${pal.text};
      font-family: system-ui, -apple-system, sans-serif;
      display: flex;
      flex-direction: column;
      justify-content: center;
      padding: 80px;
      box-sizing: border-box;
      border-top: 8px solid ${pal.accent};
    }
    .tag { font-size: 24px; letter-spacing: 0.14em; text-transform: uppercase; color: ${pal.accent}; font-weight: 700; }
    h1 { font-size: 56px; margin: 18px 0; line-height: 1.12; }
    p { font-size: 28px; color: ${pal.muted}; line-height: 1.45; max-width: 82%; }
  </style>
  <div id="root">
    <div class="tag">${heading}</div>
    <h1>${onScreen || script.title || heading}</h1>
    <p>${cue}</p>
  </div>
</template>
`;
    await fs.writeFile(path.join(compDir, 'compositions', `${sceneId}.html`), sceneHtml, 'utf8');

    srtLines.push(`${i + 1}\n${formatSrtTime(cursor)} --> ${formatSrtTime(cursor + dur)}\n${cue || heading}\n`);
    cursor += dur;
  }

  const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${script.title || projectId}</title></head>
<body>
<main id="video" data-duration="${Math.max(4, cursor)}" data-width="${size.width}" data-height="${size.height}" data-fps="30" data-tone="${tone}">
${hosts.join('\n')}
</main>
</body>
</html>
`;
  await fs.writeFile(path.join(compDir, 'index.html'), indexHtml, 'utf8');
  await fs.writeFile(path.join(compDir, 'captions.srt'), srtLines.join('\n'), 'utf8');
  return Math.max(4, cursor);
}

async function renderMP4ViaFFmpeg(outputMP4, script, shots, format, tone) {
  const size = FORMAT_SIZES[format] || FORMAT_SIZES.landscape;
  const pal = TONE_PALETTES[tone] || TONE_PALETTES.polished;

  const sceneFiles = [];
  const tmpDir = path.dirname(outputMP4);
  const workDir = path.join(tmpDir, `.work_${crypto.randomUUID()}`);
  await fs.mkdir(workDir, { recursive: true });

  try {
    const scenes = shots.length > 0 ? shots : [{ section: 'Intro', narration_cue: script.title || 'CreatorOS Render', duration_seconds: 5 }];
    // Limit per-scene render duration to keep draft previews crisp and fast
    for (let i = 0; i < Math.min(scenes.length, 12); i++) {
      const shot = scenes[i] || {};
      const dur = Math.max(2, Math.min(8, Number(shot.duration_seconds) || 4));
      const scenePath = path.join(workDir, `scene_${i}.mp4`);
      const titleLine = escapeDrawtext(wrapLine(shot.section || `Scene ${i + 1}`, 34));
      const bodyLine = escapeDrawtext(wrapLine(shot.narration_cue || script.hook || script.title || '', 48));

      const vf = [
        `drawbox=x=0:y=0:w=iw:h=10:color=${pal.accent}:t=fill`,
        `drawtext=text='${titleLine}':fontcolor=${pal.accent}:fontsize=36:x=80:y=h/2-90`,
        `drawtext=text='${bodyLine}':fontcolor=${pal.text}:fontsize=28:x=80:y=h/2-20`,
      ].join(',');

      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-f', 'lavfi',
          '-i', `color=c=${pal.bg}:s=${size.width}x${size.height}:d=${dur}:r=30`,
          '-f', 'lavfi',
          '-i', `anullsrc=r=44100:cl=stereo:d=${dur}`,
          '-vf', vf,
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-shortest',
          scenePath,
        ],
        { timeout: 60000 }
      );
      sceneFiles.push(scenePath);
    }

    const concatList = sceneFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n');
    const listFile = path.join(workDir, 'concat.txt');
    await fs.writeFile(listFile, concatList, 'utf8');

    await execFileAsync(
      'ffmpeg',
      ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', outputMP4],
      { timeout: 90000 }
    );
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function handleHyperFrames(input) {
  const projectId = String(input.project_id || '').trim();
  const channelTenant = String(input.channel?.tenant_id || 'default').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!/^[0-9a-fA-F-]{36}$/.test(projectId)) {
    throw new Error('Valid project_id UUID is required');
  }
  const format = FORMAT_SIZES[input.format] ? input.format : 'landscape';
  const tone = TONE_PALETTES[input.tone] ? input.tone : 'polished';
  const script = input.script || {};
  const shots = Array.isArray(input.shot_plan) ? input.shot_plan : [];

  const relDir = path.join(channelTenant, projectId);
  const absDir = path.join(RENDER_DIR, relDir);
  await fs.mkdir(absDir, { recursive: true });

  const totalSec = await buildHyperFramesComposition(path.join(absDir, 'composition'), projectId, script, shots, format, tone);
  const mp4Name = `${projectId}.mp4`;
  const absMP4 = path.join(absDir, mp4Name);
  await renderMP4ViaFFmpeg(absMP4, script, shots, format, tone);

  const stat = await fs.stat(absMP4);
  const relMP4 = `${channelTenant}/${projectId}/${mp4Name}`;
  return {
    ok: true,
    output_path: relMP4,
    metadata: {
      output_path: relMP4,
      composition_index: `${channelTenant}/${projectId}/composition/index.html`,
      captions_srt: `${channelTenant}/${projectId}/composition/captions.srt`,
      format,
      tone,
      total_duration_seconds: totalSec,
      size_bytes: stat.size,
      engine: 'hyperframes-brag-ffmpeg',
    },
  };
}

async function handleFFmpegPackage(input) {
  const projectId = String(input.project_id || '').trim();
  const channelTenant = String(input.channel?.tenant_id || 'default').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!/^[0-9a-fA-F-]{36}$/.test(projectId)) {
    throw new Error('Valid project_id UUID is required');
  }
  const res = await handleHyperFrames(input);
  const absMP4 = path.join(RENDER_DIR, res.output_path);
  const thumbPath = path.join(path.dirname(absMP4), `${projectId}_thumb.jpg`);
  await execFileAsync('ffmpeg', ['-y', '-ss', '1', '-i', absMP4, '-frames:v', '1', '-q:v', '2', thumbPath], { timeout: 30000 });
  return {
    ...res,
    metadata: {
      ...res.metadata,
      thumbnail_path: `${channelTenant}/${projectId}/${projectId}_thumb.jpg`,
      engine: 'ffmpeg-packager',
    },
  };
}

function cleanVTT(raw) {
  return raw
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      if (!t) return false;
      if (t === 'WEBVTT' || t.startsWith('Kind:') || t.startsWith('Language:')) return false;
      if (/^\d{2}:\d{2}/.test(t) && t.includes('-->')) return false;
      if (/^\d+$/.test(t)) return false;
      return true;
    })
    .map((l) => l.replace(/<[^>]+>/g, '').trim())
    .filter(Boolean)
    .filter((val, idx, arr) => idx === 0 || val !== arr[idx - 1])
    .join(' ')
    .slice(0, 12000);
}

async function handleYtDlp(input) {
  const rawUrl = String(input.url || '').trim();
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid YouTube URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('URL must be HTTP or HTTPS');
  }

  const tmpDir = path.join('/tmp', `yt_${crypto.randomUUID()}`);
  await fs.mkdir(tmpDir, { recursive: true });
  try {
    const { stdout } = await execFileAsync(
      'yt-dlp',
      [
        '--no-playlist',
        '--skip-download',
        '--write-auto-subs',
        '--write-subs',
        '--sub-langs', 'en.*,en',
        '--sub-format', 'vtt',
        '--print-json',
        '-o', path.join(tmpDir, '%(id)s.%(ext)s'),
        rawUrl,
      ],
      { timeout: 45000, maxBuffer: 10 * 1024 * 1024 }
    );

    const info = JSON.parse(stdout.trim().split('\n').pop() || '{}');
    let transcript = '';
    const files = await fs.readdir(tmpDir);
    const vttFile = files.find((f) => f.endsWith('.vtt'));
    if (vttFile) {
      const vttRaw = await fs.readFile(path.join(tmpDir, vttFile), 'utf8');
      transcript = cleanVTT(vttRaw);
    }

    const chapters = Array.isArray(info.chapters)
      ? info.chapters.map((c) => `${Math.floor(c.start_time || 0)}s ${c.title || ''}`.trim())
      : [];

    return {
      ok: true,
      metadata: {
        youtube_video_id: info.id || '',
        title: info.title || '',
        uploader: info.uploader || info.channel || '',
        duration_seconds: info.duration || 0,
        chapters,
        transcript_text: transcript,
        stats: {
          view_count: info.view_count || 0,
          like_count: info.like_count || 0,
          comment_count: info.comment_count || 0,
          upload_date: info.upload_date || '',
        },
      },
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const urlPath = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && urlPath.endsWith('/health')) {
      const [ff, yt] = await Promise.all([
        execFileAsync('ffmpeg', ['-version'], { timeout: 5000 }).then(() => true).catch(() => false),
        execFileAsync('yt-dlp', ['--version'], { timeout: 5000 }).then(() => true).catch(() => false),
      ]);
      return sendJSON(res, 200, {
        ok: ff,
        service: 'creatoros-media-runner',
        tools: { ffmpeg: ff, yt_dlp: yt },
        capabilities: ['hyperframes_html_bundle', 'ffmpeg_mp4_stitch', 'yt_dlp_extract', 'brag_tones'],
      });
    }

    if (req.method === 'POST' && urlPath.endsWith('/execute')) {
      const rawBody = await readBody(req);
      if (!verifyAuth(req, rawBody)) {
        return sendJSON(res, 401, { ok: false, message: 'Unauthorized plugin request' });
      }
      const body = JSON.parse(rawBody.toString('utf8'));
      const input = body.input || {};

      if (urlPath.includes('/hyperframes')) {
        return sendJSON(res, 200, await handleHyperFrames(input));
      }
      if (urlPath.includes('/ffmpeg')) {
        return sendJSON(res, 200, await handleFFmpegPackage(input));
      }
      if (urlPath.includes('/ytdlp')) {
        return sendJSON(res, 200, await handleYtDlp(input));
      }
      return sendJSON(res, 404, { ok: false, message: `Unknown runner plugin route: ${urlPath}` });
    }

    sendJSON(res, 404, { ok: false, message: 'Not found' });
  } catch (err) {
    sendJSON(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`CreatorOS media-runner listening on :${PORT} (artifacts: ${RENDER_DIR})`);
});
