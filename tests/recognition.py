"""Optional offline comparison against a synthetic speech fixture, never a personal recording."""

from pathlib import Path
import av
import numpy as np
import sherpa_onnx as sherpa
from faster_whisper.vad import get_speech_timestamps, VadOptions

root = Path(__file__).resolve().parents[1]
model_dir = root / ".runtime" / "models" / "speech_zh"
model = sherpa.OfflineRecognizer.from_sense_voice(
    model=str(model_dir / "model.int8.onnx"),
    tokens=str(model_dir / "tokens.txt"),
    num_threads=4,
    use_itn=True,
)
for name in ("class.wav", "spoken.mp4"):
    target = root / "verification" / "fixtures" / name
    if not target.exists():
        continue
    with av.open(str(target), options={"protocol_whitelist": "file"}) as media:
        sr = av.audio.resampler.AudioResampler(format="s16", layout="mono", rate=16000)
        a = (
            np.concatenate(
                [o.to_ndarray().reshape(-1) for f in media.decode(audio=0) for o in sr.resample(f)]
            ).astype(np.float32)
            / 32768
        )
    windows = get_speech_timestamps(a, VadOptions(min_silence_duration_ms=500, max_speech_duration_s=25))
    for window in windows:
        s = model.create_stream()
        s.accept_waveform(16000, a[window["start"] : window["end"]])
        model.decode_stream(s)
        print(
            name,
            window["start"] / 16000,
            window["end"] / 16000,
            s.result.lang,
            s.result.text if name == "class.wav" else len(s.result.text),
        )
