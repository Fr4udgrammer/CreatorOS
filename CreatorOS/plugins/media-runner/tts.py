#!/usr/bin/env python3
"""Generate neural TTS audio + word-level timing metadata via edge-tts.

Usage:
  tts.py --text "..." --voice "en-US-ChristopherNeural" --rate "+0%" --pitch "+0Hz" --out-audio out.mp3 --out-words out.json
"""
import argparse
import asyncio
import json
import os
import subprocess
import sys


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
    parser.add_argument("--text", required=True)
    parser.add_argument("--voice", default="en-US-ChristopherNeural")
    parser.add_argument("--rate", default="+0%")
    parser.add_argument("--pitch", default="+0Hz")
    parser.add_argument("--out-audio", required=True)
    parser.add_argument("--out-words", required=True)
    args = parser.parse_args()

    text = args.text.strip()
    if not text:
        raise ValueError("TTS text cannot be empty")

    engine = "edge-tts"
    words = []
    last_err = None

    for attempt in range(2):
        try:
            words = await synthesize_edge(text, args.voice, args.rate, args.pitch, args.out_audio)
            last_err = None
            break
        except Exception as exc:
            last_err = exc
            if attempt == 0:
                await asyncio.sleep(0.8)

    if last_err is not None:
        engine = "espeak-ng-fallback"
        synthesize_espeak_fallback(text, args.out_audio)
        sys.stderr.write(f"[tts] edge-tts failed ({last_err}); used espeak-ng fallback\n")

    dur = probe_duration(args.out_audio)
    if not words:
        words = estimate_word_timings(text, dur)

    payload = {
        "engine": engine,
        "voice": args.voice if engine == "edge-tts" else "espeak-ng:en-us",
        "duration": round(dur, 4),
        "words": words,
    }
    with open(args.out_words, "w", encoding="utf-8") as f:
        json.dump(payload, f)


if __name__ == "__main__":
    asyncio.run(main())
