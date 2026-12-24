"""
CreatorOS — Google Colab Remote GPU Video Server (HunyuanVideo & Diffusers)

Drop this script into a Google Colab cell (GPU runtime + mounted Google Drive)
to expose your Drive-hosted local video generation model over a Cloudflare
Quick Tunnel so CreatorOS can generate scene clips remotely.

Environment variables (optional):
  MODEL_PATH        Default: /content/drive/MyDrive/AI_Models/HunyuanVideo
  MODEL_TYPE        Default: hunyuan (hunyuan | wan | cogvideox | ltx | auto)
  API_KEY           Optional Bearer token (auto-generated if omitted and REQUIRE_AUTH=1)
  REQUIRE_AUTH      Default: 0 (set to 1 to require Bearer token)
  PORT              Default: 8787
  OUTPUT_DIR        Default: /tmp/creatoros_video_jobs
"""

from __future__ import annotations

import gc
import os
import queue
import re
import secrets
import shutil
import subprocess
import threading
import time
import traceback
import uuid
from pathlib import Path
from typing import Any

# Auto-install lightweight HTTP server deps when executed directly in Colab
try:
    import fastapi  # noqa: F401
    import uvicorn  # noqa: F401
except ImportError:
    subprocess.check_call(
        ["pip", "install", "-q", "fastapi", "uvicorn", "pydantic", "imageio[ffmpeg]"]
    )

import torch
import uvicorn
from diffusers.utils import export_to_video
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

MODEL_PATH = os.environ.get("MODEL_PATH", "/content/drive/MyDrive/AI_Models/HunyuanVideo")
MODEL_TYPE = os.environ.get("MODEL_TYPE", "hunyuan").strip().lower()
PORT = int(os.environ.get("PORT", "8787"))
OUTPUT_DIR = Path(os.environ.get("OUTPUT_DIR", "/tmp/creatoros_video_jobs"))
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

API_KEY = os.environ.get("API_KEY", "").strip()
if not API_KEY and os.environ.get("REQUIRE_AUTH", "0") == "1":
    API_KEY = secrets.token_urlsafe(32)

app = FastAPI(title="CreatorOS Colab GPU Video Server", version="1.0.0")

_pipe: Any = None
_model_label = os.path.basename(MODEL_PATH.rstrip("/")) or MODEL_TYPE
_jobs: dict[str, dict[str, Any]] = {}
_jobs_lock = threading.Lock()
_job_queue: queue.Queue[str] = queue.Queue()
_active_job_id: str | None = None
_cancel_flags: set[str] = set()


class VideoGenerationRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=2000)
    negative_prompt: str = Field(default="", max_length=1000)
    width: int = Field(default=720, ge=256, le=1280)
    height: int = Field(default=480, ge=256, le=1280)
    num_frames: int = Field(default=25, ge=9, le=129)
    fps: int = Field(default=8, ge=4, le=30)
    num_inference_steps: int = Field(default=20, ge=5, le=60)
    guidance_scale: float = Field(default=6.0, ge=1.0, le=20.0)
    seed: int | None = None


def _snap_hunyuan_frames(n: int) -> int:
    # HunyuanVideo / Wan / LTX temporal VAE requires 4k + 1 frames.
    n = max(9, min(129, int(n)))
    k = max(2, round((n - 1) / 4))
    return 4 * k + 1


def _snap_dim(v: int) -> int:
    v = max(256, min(1280, int(v)))
    return max(256, (v // 16) * 16)


def _verify_auth(authorization: str | None = Header(default=None)) -> None:
    if not API_KEY:
        return
    token = (authorization or "").strip()
    if token.lower().startswith("bearer "):
        token = token[7:].strip()
    if not secrets.compare_digest(token, API_KEY):
        raise HTTPException(status_code=401, detail="Invalid or missing Bearer token")


def _load_pipeline() -> Any:
    global _pipe
    if _pipe is not None:
        return _pipe

    if not os.path.exists(MODEL_PATH):
        raise RuntimeError(
            f"MODEL_PATH not found: {MODEL_PATH}. Mount Google Drive first or check the path."
        )

    print(f"[CreatorOS Colab] Loading {MODEL_TYPE} pipeline from {MODEL_PATH}...")
    dtype = torch.bfloat16 if torch.cuda.is_available() and torch.cuda.is_bf16_supported() else torch.float16
    if MODEL_TYPE == "hunyuan":
        from diffusers import HunyuanVideoPipeline

        # float16 works reliably on Colab T4, L4, and A100 GPUs
        pipe = HunyuanVideoPipeline.from_pretrained(MODEL_PATH, torch_dtype=torch.float16)
    elif MODEL_TYPE == "wan":
        from diffusers import WanPipeline

        pipe = WanPipeline.from_pretrained(MODEL_PATH, torch_dtype=dtype)
    elif MODEL_TYPE == "cogvideox":
        from diffusers import CogVideoXPipeline

        pipe = CogVideoXPipeline.from_pretrained(MODEL_PATH, torch_dtype=dtype)
    elif MODEL_TYPE == "ltx":
        from diffusers import LTXPipeline

        pipe = LTXPipeline.from_pretrained(MODEL_PATH, torch_dtype=dtype)
    else:
        from diffusers import DiffusionPipeline

        pipe = DiffusionPipeline.from_pretrained(MODEL_PATH, torch_dtype=torch.float16)

    if hasattr(pipe, "enable_model_cpu_offload"):
        pipe.enable_model_cpu_offload()
    if hasattr(pipe, "vae") and hasattr(pipe.vae, "enable_tiling"):
        pipe.vae.enable_tiling()
    if hasattr(pipe, "vae") and hasattr(pipe.vae, "enable_slicing"):
        pipe.vae.enable_slicing()

    _pipe = pipe
    print(f"[CreatorOS Colab] Pipeline ready ({_model_label}).")
    return _pipe


def _gpu_info() -> dict[str, Any]:
    if not torch.cuda.is_available():
        return {"device": "cpu", "gpu": "CPU (no CUDA)", "vram_gb": 0.0}
    props = torch.cuda.get_device_properties(0)
    return {
        "device": "cuda",
        "gpu": props.name,
        "vram_gb": round(props.total_memory / (1024**3), 1),
    }


def _cleanup_old_jobs(max_keep: int = 24) -> None:
    with _jobs_lock:
        finished = [
            (j.get("finished_at") or 0.0, jid)
            for jid, j in _jobs.items()
            if j.get("status") in {"succeeded", "failed", "cancelled"}
        ]
        if len(finished) <= max_keep:
            return
        finished.sort()
        for _, jid in finished[: len(finished) - max_keep]:
            entry = _jobs.pop(jid, None)
            if entry and entry.get("output_path"):
                try:
                    Path(entry["output_path"]).unlink(missing_ok=True)
                except OSError:
                    pass


def _worker_loop() -> None:
    global _active_job_id
    while True:
        job_id = _job_queue.get()
        with _jobs_lock:
            job = _jobs.get(job_id)
            if not job or job_id in _cancel_flags:
                if job:
                    job["status"] = "cancelled"
                    job["finished_at"] = time.time()
                _cancel_flags.discard(job_id)
                _job_queue.task_done()
                continue
            job["status"] = "running"
            job["started_at"] = time.time()
            _active_job_id = job_id

        try:
            pipe = _load_pipeline()
            req: VideoGenerationRequest = job["request"]
            num_frames = _snap_hunyuan_frames(req.num_frames)
            width = _snap_dim(req.width)
            height = _snap_dim(req.height)
            total_steps = int(req.num_inference_steps)

            gen = None
            if req.seed is not None:
                gen = torch.Generator(device="cpu").manual_seed(int(req.seed))

            def on_step_end(_pipe_inst: Any, step: int, _timestep: Any, callback_kwargs: dict[str, Any]) -> dict[str, Any]:
                if job_id in _cancel_flags:
                    raise RuntimeError("Job cancelled by client")
                completed = min(total_steps, step + 1)
                with _jobs_lock:
                    if job_id in _jobs:
                        _jobs[job_id]["step"] = completed
                        _jobs[job_id]["total_steps"] = total_steps
                        _jobs[job_id]["progress"] = round(completed / max(1, total_steps), 3)
                return callback_kwargs

            kwargs: dict[str, Any] = {
                "prompt": req.prompt,
                "height": height,
                "width": width,
                "num_frames": num_frames,
                "num_inference_steps": total_steps,
                "guidance_scale": float(req.guidance_scale),
                "callback_on_step_end": on_step_end,
            }
            if gen is not None:
                kwargs["generator"] = gen
            if req.negative_prompt and MODEL_TYPE != "hunyuan":
                kwargs["negative_prompt"] = req.negative_prompt

            result = pipe(**kwargs)
            frames = result.frames[0]
            out_file = OUTPUT_DIR / f"{job_id}.mp4"
            export_to_video(frames, str(out_file), fps=int(req.fps))

            with _jobs_lock:
                if job_id in _jobs:
                    _jobs[job_id]["status"] = "succeeded"
                    _jobs[job_id]["progress"] = 1.0
                    _jobs[job_id]["step"] = total_steps
                    _jobs[job_id]["output_path"] = str(out_file)
                    _jobs[job_id]["finished_at"] = time.time()
        except Exception as exc:
            err_text = str(exc)
            is_cancelled = job_id in _cancel_flags or "cancelled" in err_text.lower()
            if not is_cancelled:
                traceback.print_exc()
            with _jobs_lock:
                if job_id in _jobs:
                    _jobs[job_id]["status"] = "cancelled" if is_cancelled else "failed"
                    _jobs[job_id]["error"] = err_text[:1000]
                    _jobs[job_id]["finished_at"] = time.time()
        finally:
            _cancel_flags.discard(job_id)
            _active_job_id = None
            gc.collect()
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            _cleanup_old_jobs()
            _job_queue.task_done()


@app.get("/health", dependencies=[Depends(_verify_auth)])
def health() -> dict[str, Any]:
    info = _gpu_info()
    return {
        "ok": True,
        "status": "ready" if _pipe is not None else "loading",
        "model": _model_label,
        "model_type": MODEL_TYPE,
        "model_path": MODEL_PATH,
        "busy": _active_job_id is not None,
        "active_job_id": _active_job_id,
        **info,
    }


@app.post("/v1/videos/generations", status_code=202, dependencies=[Depends(_verify_auth)])
def create_generation(req: VideoGenerationRequest) -> dict[str, Any]:
    job_id = uuid.uuid4().hex
    with _jobs_lock:
        _jobs[job_id] = {
            "job_id": job_id,
            "status": "queued",
            "step": 0,
            "total_steps": req.num_inference_steps,
            "progress": 0.0,
            "error": None,
            "output_path": None,
            "created_at": time.time(),
            "started_at": None,
            "finished_at": None,
            "request": req,
        }
    _job_queue.put(job_id)
    return {"job_id": job_id, "status": "queued", "model": _model_label}


@app.get("/v1/videos/generations/{job_id}", dependencies=[Depends(_verify_auth)])
def get_generation(job_id: str) -> dict[str, Any]:
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Video generation job not found")
        elapsed = 0.0
        if job["started_at"]:
            end_t = job["finished_at"] or time.time()
            elapsed = round(max(0.0, end_t - job["started_at"]), 1)
        return {
            "job_id": job["job_id"],
            "status": job["status"],
            "step": job["step"],
            "total_steps": job["total_steps"],
            "progress": job["progress"],
            "elapsed_seconds": elapsed,
            "error": job["error"],
            "model": _model_label,
        }


@app.get("/v1/videos/generations/{job_id}/download", dependencies=[Depends(_verify_auth)])
def download_generation(job_id: str) -> FileResponse:
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Video generation job not found")
        if job["status"] != "succeeded" or not job["output_path"]:
            raise HTTPException(status_code=409, detail=f"Job is {job['status']}, not ready to download")
        out_path = job["output_path"]
    if not os.path.exists(out_path):
        raise HTTPException(status_code=404, detail="Generated MP4 file not found on disk")
    return FileResponse(out_path, media_type="video/mp4", filename=f"{job_id}.mp4")


@app.delete("/v1/videos/generations/{job_id}", dependencies=[Depends(_verify_auth)])
def cancel_generation(job_id: str) -> dict[str, Any]:
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            return {"cancelled": True, "job_id": job_id}
        _cancel_flags.add(job_id)
        if job["status"] == "queued":
            job["status"] = "cancelled"
            job["finished_at"] = time.time()
    return {"cancelled": True, "job_id": job_id}


def _start_cloudflare_tunnel(port: int) -> str | None:
    bin_path = shutil.which("cloudflared") or "/usr/local/bin/cloudflared"
    if not os.path.exists(bin_path):
        subprocess.check_call(
            [
                "wget",
                "-q",
                "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64",
                "-O",
                bin_path,
            ]
        )
        os.chmod(bin_path, 0o755)

    log_path = "/tmp/creatoros_colab_tunnel.log"
    log_fp = open(log_path, "w", encoding="utf-8")
    subprocess.Popen(
        [bin_path, "tunnel", "--url", f"http://127.0.0.1:{port}", "--http-host-header", f"localhost:{port}"],
        stdout=log_fp,
        stderr=subprocess.STDOUT,
    )
    for _ in range(35):
        time.sleep(1)
        try:
            content = Path(log_path).read_text(encoding="utf-8", errors="ignore")
            m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", content)
            if m:
                return m.group(0)
        except OSError:
            pass
    return None


def start_server() -> None:
    _load_pipeline()
    threading.Thread(target=_worker_loop, daemon=True).start()
    threading.Thread(
        target=lambda: uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning"),
        daemon=True,
    ).start()
    time.sleep(2)
    tunnel_url = _start_cloudflare_tunnel(PORT)
    gpu = _gpu_info()
    print("\n============================================================")
    print("  CreatorOS Colab GPU Video Server is LIVE")
    print("============================================================")
    print(f"  Model : {_model_label} ({MODEL_TYPE})")
    print(f"  GPU   : {gpu['gpu']} ({gpu['vram_gb']} GB VRAM)")
    if tunnel_url:
        print(f"  URL   : {tunnel_url}")
    else:
        print(f"  URL   : http://127.0.0.1:{PORT} (check /tmp/creatoros_colab_tunnel.log)")
    print(f"  Token : {API_KEY or '(none — open tunnel; set API_KEY to lock)'}")
    print("============================================================\n")


if __name__ == "__main__":
    start_server()
    try:
        while True:
            time.sleep(60)
    except KeyboardInterrupt:
        print("Shutting down CreatorOS Colab GPU Video Server.")
