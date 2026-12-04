"""Serve NARA's per-NPC VoxCPM2 voices on an authenticated Modal endpoint."""

import base64
from functools import lru_cache
from io import BytesIO
from pathlib import Path, PurePosixPath
import re
import subprocess
import time
from urllib.parse import urlsplit

import modal


MODEL = "openbmb/VoxCPM2"
MODEL_DIR = "/opt/nara/voxcpm2"
GGUF_REPO = "ggml-org/VoxCPM2-GGUF"
GGUF_REVISION = "7ea3060b0878d56dc14325b24daadd18de7a943c"
BASE_MODEL = "VoxCPM2-Q8_0.gguf"
AUDIO_MODEL = "mmproj-VoxCPM2-BF16.gguf"
LLAMA_RELEASE = "b12973"
LLAMA_SHA256 = "ab43171d0d7abe93d89c5eb87f4e0979ed1f576a151e60ffda3562d6fd347b04"
LLAMA_ARCHIVE = f"llama-{LLAMA_RELEASE}-bin-ubuntu-x64.tar.gz"
LLAMA_DIR = "/opt/nara/llama"
LOCAL_SERVER = "http://127.0.0.1:8765"
CPU_THREADS = 10
REFERENCE_DIR = PurePosixPath("/opt/nara/voices")
SOURCE_REFERENCES = Path(__file__).resolve().parents[1] / "webxr/public/media/voices"
REFERENCE_HOST = "nara-studio-webxr.netlify.app"
REFERENCE_PATH = re.compile(r"/media/voices/((?:Female|Male)_Adult_(?:0[1-9]|1[0-5])/feedback_(?:id|en)\.ogg)")
SAMPLE_RATE = 48_000


def download_model():
    from huggingface_hub import snapshot_download

    snapshot_download(GGUF_REPO, revision=GGUF_REVISION, local_dir=MODEL_DIR,
                      allow_patterns=[BASE_MODEL, AUDIO_MODEL])


def speech_input(payload):
    if not isinstance(payload, dict) or payload.get("model") != MODEL:
        raise ValueError("Use the configured VoxCPM2 model.")
    if payload.get("response_format") != "pcm" or payload.get("stream") is not True:
        raise ValueError("Request a streaming PCM response.")
    text = payload.get("input")
    if not isinstance(text, str) or not 2 <= len(text.strip()) <= 1200:
        raise ValueError("The dialogue text is missing or too long.")
    reference = payload.get("ref_audio")
    parsed = urlsplit(reference) if isinstance(reference, str) else None
    match = REFERENCE_PATH.fullmatch(parsed.path) if parsed else None
    if not match or parsed.scheme != "https" or parsed.netloc != REFERENCE_HOST or parsed.query or parsed.fragment:
        raise ValueError("Use a published NARA voice reference.")
    return text.strip(), REFERENCE_DIR / match[1]


@lru_cache(maxsize=60)
def speaker_wav(reference):
    import soundfile as sf

    with sf.SoundFile(str(reference)) as source:
        rate = source.samplerate
        samples = source.read(rate * 4, dtype="int16")
    wav = BytesIO()
    sf.write(wav, samples, rate, format="WAV", subtype="PCM_16")
    return base64.b64encode(wav.getvalue()).decode("ascii")


def speech_api(client):
    from httpx import HTTPError
    from fastapi import FastAPI, HTTPException, Request
    from fastapi.responses import StreamingResponse

    service = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @service.post("/v1/audio/speech")
    async def speak(request: Request):
        try:
            text, reference = speech_input(await request.json())
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        tts_request = client.build_request("POST", "/tts", json={
            "input": text,
            "speaker_ref_b64": speaker_wav(reference),
            "flow_steps": 4,
            "response_format": "pcm16",
            "stream": True,
        })
        try:
            upstream = await client.send(tts_request, stream=True)
        except HTTPError as error:
            raise HTTPException(status_code=502, detail="VoxCPM2 did not respond.") from error
        if not upstream.is_success or f"rate={SAMPLE_RATE}" not in upstream.headers.get("content-type", ""):
            await upstream.aclose()
            raise HTTPException(status_code=502, detail="VoxCPM2 did not return 48 kHz PCM.")

        async def pcm():
            try:
                async for chunk in upstream.aiter_bytes():
                    yield chunk
            finally:
                await upstream.aclose()

        return StreamingResponse(pcm(), media_type="audio/pcm", headers={
            "X-Nara-Sample-Rate": str(SAMPLE_RATE),
            # Synthesis on CPU is slower than playback, so start after receiving the complete line.
            "X-Nara-Audio-Buffer": "full",
        })

    return service


image = (
    modal.Image.from_registry("ubuntu:24.04", add_python="3.11")
    .apt_install("ca-certificates", "curl", "libgomp1", "libsndfile1")
    .uv_pip_install("huggingface-hub==1.3.2", "soundfile>=0.13,<0.14", "fastapi>=0.115,<1", "httpx==0.28.1")
    .run_commands(
        f"curl --fail --silent --show-error --location --retry 2 --output /tmp/llama.tar.gz "
        f"https://github.com/ggml-org/llama.cpp/releases/download/{LLAMA_RELEASE}/{LLAMA_ARCHIVE}",
        f"echo '{LLAMA_SHA256}  /tmp/llama.tar.gz' | sha256sum -c -",
        f"mkdir -p {LLAMA_DIR} && tar -xzf /tmp/llama.tar.gz -C {LLAMA_DIR} --strip-components=1",
        f"test -x {LLAMA_DIR}/llama-server && rm /tmp/llama.tar.gz",
    )
    .env({"LD_LIBRARY_PATH": LLAMA_DIR, "OMP_NUM_THREADS": str(CPU_THREADS)})
    .run_function(download_model, cpu=2, memory=4096, timeout=900)
    .add_local_dir(SOURCE_REFERENCES, str(REFERENCE_DIR), copy=True)
)
app = modal.App("nara-webxr-voxcpm2")


@app.cls(image=image, cpu=CPU_THREADS, memory=6144, min_containers=0, max_containers=1,
         scaledown_window=12, startup_timeout=120, timeout=55)
class Voice:
    @modal.enter()
    def load(self):
        import httpx

        self.server = subprocess.Popen([
            f"{LLAMA_DIR}/llama-server",
            "--model", f"{MODEL_DIR}/{BASE_MODEL}", "--mmproj", f"{MODEL_DIR}/{AUDIO_MODEL}",
            "--host", "127.0.0.1", "--port", "8765", "--threads", str(CPU_THREADS),
            "--ctx-size", "2048", "--parallel", "1", "--n-gpu-layers", "0",
            "--no-mmproj-offload", "--no-ui", "--no-warmup",
        ])
        deadline = time.monotonic() + 80
        with httpx.Client(base_url=LOCAL_SERVER, timeout=2, trust_env=False) as server:
            while self.server.poll() is None and time.monotonic() < deadline:
                try:
                    if server.get("/health").is_success:
                        return
                except httpx.HTTPError:
                    pass
                time.sleep(0.2)
        raise RuntimeError("The local VoxCPM2 runtime failed to start.")

    @modal.exit()
    def stop(self):
        if self.server.poll() is None:
            self.server.terminate()

    @modal.asgi_app(requires_proxy_auth=True, label="speech")
    def api(self):
        import httpx

        return speech_api(httpx.AsyncClient(base_url=LOCAL_SERVER, timeout=43, trust_env=False))
