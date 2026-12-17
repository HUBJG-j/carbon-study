"""Download the pinned local inference models. No user files are read."""

from pathlib import Path
import argparse, hashlib, subprocess, os, shutil
from concurrent.futures import ThreadPoolExecutor

BASE = Path(__file__).resolve().parents[1] / ".runtime" / "models"
MODELS = {
    "speech_zh": (
        "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17",
        "2365baeacb507f821a0c8120fcee3d484dba7a07",
        [
            ("tokens.txt", 315894, "2cfc92fc2ff26aaa690b7c01fd96b41109413881"),
            (
                "model.int8.onnx",
                239233841,
                "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51",
            ),
        ],
    ),
    "embed": (
        "Xenova/bge-small-zh-v1.5",
        "75c43b069aac4d136ba6bc1122f995fedcfd2781",
        [
            ("tokenizer.json", 439125, "cdb3043fc938fc918c06e66cf704c2ba58f88747"),
            (
                "onnx/model_quantized.onnx",
                24010842,
                "15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc",
            ),
        ],
    ),
    "asr": (
        "Systran/faster-whisper-small",
        "536b0662742c02347bc0e980a01041f333bce120",
        [
            ("config.json", 2370, "e5047537059bd8f182d9ca64c470201585015187"),
            ("tokenizer.json", 2203239, "7818adb6de9fa3064d3ff81226fdd675be1f6344"),
            ("vocabulary.txt", 459861, "c9074644d9d1205686f16d411564729461324b75"),
            ("model.bin", 483546902, "3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671"),
        ],
    ),
}


def verify(path, size, digest):
    if not path.exists() or path.stat().st_size != size:
        return False
    with path.open("rb") as f:
        if len(digest) == 40:
            return hashlib.sha1(f"blob {size}\0".encode() + f.read()).hexdigest() == digest
        return hashlib.file_digest(f, "sha256").hexdigest() == digest


def ranged(url, temp, size):
    # Bounded ranges let a broken long-running transfer resume without losing completed blocks.
    chunk = 8 * 1024 * 1024
    blocks = list(range(0, size, chunk))

    def one(start):
        target = temp.with_name(temp.name + "." + str(start))
        count = min(chunk, size - start)
        if target.is_file() and target.stat().st_size == count:
            return target
        subprocess.run(
            [
                "curl",
                "-fsSL",
                "--proto",
                "=https",
                "--connect-timeout",
                "25",
                "--max-time",
                "200",
                "--retry",
                "6",
                "--retry-all-errors",
                "--max-filesize",
                str(count),
                "--range",
                f"{start}-{start + count - 1}",
                "-o",
                str(target),
                url,
            ],
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            check=True,
        )
        if target.stat().st_size != count:
            raise RuntimeError("incomplete block: " + str(start))
        print("block", start, count, flush=True)
        return target

    with ThreadPoolExecutor(max_workers=4) as pool:
        files = list(pool.map(one, blocks))
    with temp.open("wb") as out:
        for part in files:
            with part.open("rb") as inp:
                shutil.copyfileobj(inp, out)
    for part in files:
        part.unlink()


def install(key):
    repo, ref, files = MODELS[key]
    (BASE / key).mkdir(parents=True, exist_ok=True)
    for name, size, digest in files:
        dst = BASE / key / Path(name).name
        if verify(dst, size, digest):
            print("verified", name, flush=True)
            continue
        temp = dst.with_suffix(dst.suffix + ".part")
        if temp.exists() and temp.stat().st_size >= size and not verify(temp, size, digest):
            temp.unlink()
        if not verify(temp, size, digest):
            url = f"https://huggingface.co/{repo}/resolve/{ref}/{name}?download=true"
            if size > 50000000:
                ranged(url, temp, size)
            else:
                subprocess.run(
                    [
                        "curl",
                        "-fLsS",
                        "--proto",
                        "=https",
                        "--retry",
                        "5",
                        "--retry-all-errors",
                        "--connect-timeout",
                        "30",
                        "-C",
                        "-",
                        "-o",
                        str(temp),
                        url,
                    ],
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                    check=True,
                )
        if not verify(temp, size, digest):
            raise RuntimeError("checksum mismatch: " + name)
        os.replace(temp, dst)
        print("installed", name, size, flush=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("model", nargs="?", default="all", choices=["all", *MODELS])
    which = ap.parse_args().model
    for k in MODELS:
        if which in ("all", k):
            install(k)
