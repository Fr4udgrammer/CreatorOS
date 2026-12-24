import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { composeColabVideoProject } from './colab_compose.mjs';
import { renderAnimatedProject } from './renderer.mjs';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 9100);
const RENDER_DIR = path.resolve(process.env.RENDER_ARTIFACTS_DIR || '/data/renders');
const SHARED_SECRET = (process.env.MEDIA_RUNNER_SECRET || '').trim();
const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/chromium-browser';
const TTS_PYTHON = process.env.TTS_PYTHON || '/opt/tts-venv/bin/python';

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

async function handleHyperFrames(input, signal) {
  return renderAnimatedProject({
    renderDir: RENDER_DIR,
    input,
    engineLabel: 'hyperframes-chromium-tts',
    signal,
  });
}

async function handleFFmpegPackage(input, signal) {
  return renderAnimatedProject({
    renderDir: RENDER_DIR,
    input,
    engineLabel: 'ffmpeg-packager-chromium-tts',
    signal,
  });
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
      const [ff, yt, chrome, tts, espeak] = await Promise.all([
        execFileAsync('ffmpeg', ['-version'], { timeout: 5000 }).then(() => true).catch(() => false),
        execFileAsync('yt-dlp', ['--version'], { timeout: 5000 }).then(() => true).catch(() => false),
        execFileAsync(CHROME_PATH, ['--version'], { timeout: 5000 }).then(() => true).catch(() => false),
        execFileAsync(TTS_PYTHON, ['-c', 'import edge_tts'], { timeout: 5000 }).then(() => true).catch(() => false),
        execFileAsync('espeak-ng', ['--version'], { timeout: 5000 }).then(() => true).catch(() => false),
      ]);
      return sendJSON(res, 200, {
        ok: ff && chrome,
        service: 'creatoros-media-runner',
        version: '2.0.0',
        tools: {
          ffmpeg: ff,
          yt_dlp: yt,
          chromium: chrome,
          edge_tts: tts,
          espeak_ng: espeak,
        },
        capabilities: [
          'hyperframes_html_bundle',
          'chromium_30fps_animation',
          'edge_tts_neural_voiceover',
          'elevenlabs_tts',
          'word_level_karaoke_captions',
          'ambient_music_bed',
          'loudnorm_14_lufs',
          'hero_thumbnail',
          'yt_dlp_extract',
          'brag_tones',
        ],
      });
    }

    if (req.method === 'POST' && urlPath.endsWith('/execute')) {
      const rawBody = await readBody(req);
      if (!verifyAuth(req, rawBody)) {
        return sendJSON(res, 401, { ok: false, message: 'Unauthorized plugin request' });
      }
      const body = JSON.parse(rawBody.toString('utf8'));
      const input = body.input || {};
      const reqAbort = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) reqAbort.abort();
      });

      if (urlPath.includes('/colab-video')) {
        return sendJSON(res, 200, await composeColabVideoProject({ renderDir: RENDER_DIR, input, signal: reqAbort.signal }));
      }
      if (urlPath.includes('/hyperframes')) {
        return sendJSON(res, 200, await handleHyperFrames(input, reqAbort.signal));
      }
      if (urlPath.includes('/ffmpeg')) {
        return sendJSON(res, 200, await handleFFmpegPackage(input, reqAbort.signal));
      }
      if (urlPath.includes('/ytdlp')) {
        return sendJSON(res, 200, await handleYtDlp(input));
      }
      return sendJSON(res, 404, { ok: false, message: `Unknown runner plugin route: ${urlPath}` });
    }

    sendJSON(res, 404, { ok: false, message: 'Not found' });
  } catch (err) {
    console.error('[media-runner] error:', err);
    if (!res.writableEnded && !res.destroyed) {
      sendJSON(res, 500, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`CreatorOS media-runner v2 listening on :${PORT} (artifacts: ${RENDER_DIR})`);
});
