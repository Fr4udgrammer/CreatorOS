#!/usr/bin/env python3
"""Generate neural TTS audio + word-level timing metadata via ElevenLabs or edge-tts.

Usage:
  tts.py --text "..." --voice "en-US-ChristopherNeural" --rate "+0%" --pitch "+0Hz" --out-audio out.mp3 --out-words out.json
  ELEVENLABS_API_KEY=... tts.py --provider elevenlabs --text "..." --voice "JBFqnCBsd6RMkjVDRZzb" --model-id "eleven_multilingual_v2" --out-audio out.mp3 --out-words out.json
"""
import argparse
import asyncio
import base64
import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request


def alignment_to_words(alignment: dict):
    if not isinstance(alignment, dict):
        return []
    chars = alignment.get("characters") or []
    starts = alignment.get("character_start_times_seconds") or []
    ends = alignment.get("character_end_times_seconds") or []
    n = min(len(chars), len(starts), len(ends))
    if n == 0:
        return []

    words = []
    buf = []
    word_start = None
    word_end = None

    for i in range(n):
        ch = str(chars[i])
        st = float(starts[i])
        en = float(ends[i])
        if ch.isspace():
            if buf:
                words.append({
                    "text": "".join(buf),
                    "start": round(word_start, 4),
                    "end": round(max(word_end, word_start + 0.08), 4),
                })
                buf = []
                word_start = None
                word_end = None
        else:
            if word_start is None:
                word_start = st
            word_end = en
            buf.append(ch)

    if buf and word_start is not None:
        words.append({
            "text": "".join(buf),
            "start": round(word_start, 4),
            "end": round(max(word_end, word_start + 0.08), 4),
        })
    return words


def synthesize_elevenlabs(
    text: str,
    voice_id: str,
    model_id: str,
    base_url: str,
    api_key: str,
    out_audio: str,
    stability=None,
    similarity_boost=None,
):
    clean_base = (base_url or "https://api.elevenlabs.io").rstrip("/")
    safe_voice = urllib.parse.quote(voice_id.strip(), safe="")
    url = f"{clean_base}/v1/text-to-speech/{safe_voice}/with-timestamps?output_format=mp3_44100_128"

    payload = {
        "text": text,
        "model_id": model_id or "eleven_multilingual_v2",
    }
    voice_settings = {}
    if stability is not None:
        voice_settings["stability"] = stability
    if similarity_boost is not None:
        voice_settings["similarity_boost"] = similarity_boost
    if voice_settings:
        payload["voice_settings"] = voice_settings

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "xi-api-key": api_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            raw = resp.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", errors="ignore")[:300]
        except Exception:
            pass
        raise RuntimeError(f"ElevenLabs HTTP {exc.code}: {body}") from None

    data = json.loads(raw)
    audio_b64 = data.get("audio_base64") or ""
    if not audio_b64:
        raise RuntimeError("ElevenLabs response missing audio_base64")

    audio_bytes = base64.b64decode(audio_b64)
    if len(audio_bytes) < 256:
        raise RuntimeError("ElevenLabs returned empty audio")

    with open(out_audio, "wb") as f:
        f.write(audio_bytes)

    alignment = data.get("normalized_alignment") or data.get("alignment") or {}
    return alignment_to_words(alignment)


async def synthesize_edge(text: str, voice: str, rate: str, pitch: str, out_audio: str):
    import edge_tts

    # Use boundary='WordBoundary' if supported by installed edge-tts version
    try:
        comm = edge_tts.Communicate(text=text, voice=voice, rate=rate, pitch=pitch, boundary="WordBoundary")
    except TypeError:
        comm = edge_tts.Communicate(text=text, voice=voice, rate=rate, pitch=pitch)

    words = []
    audio_bytes = bytearray()

    async for chunk in comm.stream():
        ctype = chunk.get("type")
        if ctype == "audio":
            audio_bytes.extend(chunk["data"])
        elif ctype == "WordBoundary":
            offset_sec = float(chunk.get("offset", 0)) / 10_000_000.0
            dur_sec = float(chunk.get("duration", 0)) / 10_000_000.0
            word_text = str(chunk.get("text", "")).strip()
            if word_text:
                words.append({
                    "text": word_text,
                    "start": round(offset_sec, 4),
                    "end": round(offset_sec + max(dur_sec, 0.08), 4),
                })

    if len(audio_bytes) < 256:
        raise RuntimeError("edge-tts returned empty audio")

    with open(out_audio, "wb") as f:
        f.write(audio_bytes)

    return words


def synthesize_espeak_fallback(text: str, out_audio: str):
    tmp_wav = out_audio + ".espeak.wav"
    try:
        subprocess.run(
            ["espeak-ng", "-s", "158", "-v", "en-us", "-w", tmp_wav, text],
            check=True,
            timeout=30,
        )
        subprocess.run(
            ["ffmpeg", "-y", "-i", tmp_wav, "-ar", "44100", "-ac", "1", "-b:a", "128k", out_audio],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=30,
        )
    finally:
        if os.path.exists(tmp_wav):
            os.remove(tmp_wav)


def probe_duration(path: str) -> float:
    out = subprocess.check_output(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            path,
        ],
        text=True,
        timeout=15,
    ).strip()
    return max(0.5, float(out))


def estimate_word_timings(text: str, total_dur: float):
    tokens = [w for w in text.split() if w.strip()]
    if not tokens:
        return []
    weights = [max(1, len(w.strip(".,!?;:\"'()—-"))) + (2 if w.endswith((".", "!", "?")) else (1 if w.endswith((",", ";", ":")) else 0)) for w in tokens]
    total_w = float(sum(weights))
    cursor = 0.0
    out = []
    for tok, w in zip(tokens, weights):
        dur = (w / total_w) * total_dur
        out.append({
            "text": tok,
            "start": round(cursor, 4),
            "end": round(cursor + dur, 4),
        })
        cursor += dur
    return out


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--provider", default="edge-tts")
    parser.add_argument("--text", required=True)
    parser.add_argument("--voice", default="en-US-ChristopherNeural")
    parser.add_argument("--fallback-voice", default="en-US-ChristopherNeural")
    parser.add_argument("--rate", default="+0%")
    parser.add_argument("--pitch", default="+0Hz")
    parser.add_argument("--base-url", default="https://api.elevenlabs.io")
    parser.add_argument("--model-id", default="eleven_multilingual_v2")
    parser.add_argument("--stability", type=float, default=None)
    parser.add_argument("--similarity-boost", type=float, default=None)
    parser.add_argument("--out-audio", required=True)
    parser.add_argument("--out-words", required=True)
    args = parser.parse_args()

    text = args.text.strip()
    if not text:
        raise ValueError("TTS text cannot be empty")

    engine = "edge-tts"
    used_voice = args.voice
    words = []
    last_err = None

    if args.provider == "elevenlabs":
        api_key = os.environ.get("ELEVENLABS_API_KEY", "").strip()
        if not api_key:
            last_err = RuntimeError("ELEVENLABS_API_KEY env var not set")
        else:
            for attempt in range(2):
                try:
                    words = await asyncio.to_thread(
                        synthesize_elevenlabs,
                        text,
                        args.voice,
                        args.model_id,
                        args.base_url,
                        api_key,
                        args.out_audio,
                        args.stability,
                        args.similarity_boost,
                    )
                    engine = "elevenlabs"
                    used_voice = args.voice
                    last_err = None
                    break
                except Exception as exc:
                    last_err = exc
                    if attempt == 0:
                        await asyncio.sleep(1.0)

        if last_err is not None:
            sys.stderr.write(f"[tts] elevenlabs failed ({last_err}); falling back to edge-tts\n")

    if engine != "elevenlabs":
        edge_voice = args.fallback_voice if args.provider == "elevenlabs" else args.voice
        used_voice = edge_voice
        last_err = None
        for attempt in range(2):
            try:
                words = await synthesize_edge(text, edge_voice, args.rate, args.pitch, args.out_audio)
                engine = "edge-tts"
                last_err = None
                break
            except Exception as exc:
                last_err = exc
                if attempt == 0:
                    await asyncio.sleep(0.8)

        if last_err is not None:
            engine = "espeak-ng-fallback"
            used_voice = "espeak-ng:en-us"
            synthesize_espeak_fallback(text, args.out_audio)
            sys.stderr.write(f"[tts] edge-tts failed ({last_err}); used espeak-ng fallback\n")

    dur = probe_duration(args.out_audio)
    if not words:
        words = estimate_word_timings(text, dur)

    payload = {
        "engine": engine,
        "voice": used_voice,
        "duration": round(dur, 4),
        "words": words,
    }
    with open(args.out_words, "w", encoding="utf-8") as f:
        json.dump(payload, f)


if __name__ == "__main__":
    asyncio.run(main())
