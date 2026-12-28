"""One local-only model per process. Send no raw content to logs or disk."""
import base64
import io
import json
import sys
from pathlib import Path

import av
import numpy as np
from faster_whisper import WhisperModel

model = WhisperModel(str(Path(__file__).resolve().parents[1] / ".local-models" / "small"),
                     device="cpu", compute_type="int8", cpu_threads=8, local_files_only=True)


def decode(data):
    # Only the Ogg demuxer and in-memory bytes, never paths or playlist URLs.
    samples = []
    count = 0
    resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
    with av.open(io.BytesIO(data), format="ogg", mode="r") as container:
        if len(container.streams) != 1 or len(container.streams.audio) != 1:
            return None
        for frame in container.decode(audio=0):
            frame.pts = None
            for converted in resampler.resample(frame):
                count += converted.samples
                if count > 30 * 16000:
                    return None
                samples.append(converted.to_ndarray().flatten())
        for converted in resampler.resample(None):
            samples.append(converted.to_ndarray().flatten())
    if not samples:
        return None
    audio = np.concatenate(samples).astype(np.float32) / 32768.0
    if not 16000 <= len(audio) <= 30 * 16000:
        return None
    return audio


def transcribe(line):
    data = base64.b64decode(line.strip(), validate=True)
    audio = decode(data)
    if audio is None:
        return None
    segments, _ = model.transcribe(audio, language="id", beam_size=1, temperature=0,
                                   without_timestamps=True, condition_on_previous_text=False)
    parts = list(segments)
    if not parts or any(s.no_speech_prob > .45 or s.compression_ratio > 2.4 for s in parts):
        return None
    return dict(text=" ".join(s.text.strip() for s in parts),
                quality=min(s.avg_logprob for s in parts), seconds=len(audio) / 16000)


print("ready", flush=True)
for line in sys.stdin.buffer:
    try:
        result = transcribe(line)
    except Exception:
        result = None
    print(json.dumps(result, ensure_ascii=True), flush=True)
