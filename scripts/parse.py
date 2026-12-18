"""Local-only readers. Emit one durable unit per page, section, or ASR window."""

import json, os, re, struct, sys, zipfile
from pathlib import Path

os.environ.update({"OMP_NUM_THREADS": "2", "HF_HUB_OFFLINE": "1", "TOKENIZERS_PARALLELISM": "false"})
sys.stdout.reconfigure(encoding="utf-8")
sys.stdin.reconfigure(encoding="utf-8")


def send(**o):
    print(json.dumps(o, ensure_ascii=False, default=str), flush=True)


def read_txt(b):
    if b.startswith((b"\xff\xfe", b"\xfe\xff")):
        return b.decode("utf-16", errors="replace")
    for enc in ("utf-8-sig", "gb18030", "big5"):
        try:
            return b.decode(enc)
        except UnicodeDecodeError:
            pass
    return b.decode("utf-8", errors="replace")


def clock(s):
    s = int(s)
    return f"{s // 3600:02}:{s // 60 % 60:02}:{s % 60:02}"


terms = []


def possible_terms(text):
    if not terms:
        return None
    from pypinyin import lazy_pinyin

    proposed = text
    for seq in re.findall(r"[\u4e00-\u9fff]{4,}", text):
        sounds = lazy_pinyin(seq)
        for term, pron in terms:
            n = len(term)
            if n > len(seq) or term in seq:
                continue
            for start in range(len(seq) - n + 1):
                sample = seq[start : start + n]
                if sample == term:
                    continue
                similar = sounds[start : start + n]
                # Match the entire course phrase, allowing one nasal-final variation.
                # This is a suggestion only. Never replace a learner's transcript in place.
                diff = [(a, b) for a, b in zip(similar, pron) if a != b]
                nasal = len(diff) == 1 and diff[0][0].rstrip("g") == diff[0][1].rstrip("g")
                if not diff or nasal:
                    proposed = proposed.replace(sample, term)
    return proposed if proposed != text else None


def unit(index, total, loc, text, start=None, end=None, sub=None, preserve=False):
    pieces = []
    for t, a, b in sub if sub is not None else [(text, start, end)]:
        t = t.replace("\x00", "")
        if not preserve:
            t = t.strip()
        while t:
            cut = min(len(t), 720)
            if cut < len(t):
                z = max(t.rfind(sign, 300, cut) for sign in ("\n", "。", "！", "；", ". ", "？"))
                if z > 0:
                    cut = z + 1
            p = t[:cut] if preserve else t[:cut].strip()
            if p.strip():
                pieces.append(
                    {
                        "loc": loc if a is None else clock(a) + " – " + clock(b),
                        "body": p,
                        "start": a,
                        "end": b,
                        "suggestion": possible_terms(p) if a is not None else None,
                    }
                )
            t = t[cut:] if preserve else t[cut:].lstrip()
    send(unit=index, total=max(total, index), parts=pieces)


def safezip(p):
    with zipfile.ZipFile(p) as z:
        items = z.infolist()
        if (
            len(items) > 30000
            or sum(i.file_size for i in items) > 1024**3
            or any(i.file_size > 300 * 1024**2 for i in items)
        ):
            raise ValueError("文档解压后过大，已保留原件，请拆分后重试")


def sections(text, skip, code=False):
    text = text.replace("\r\n", "\n")
    lines = text.splitlines()
    blocks = []
    current = []
    title = "正文"
    start = 1
    length = 0
    in_code = False
    for n, line in enumerate(lines, 1):
        heading = not code and not in_code and re.match(r"^(#{1,6}\s+|第.{1,12}[章节篇]\s*)", line)
        if heading or length > 5500:
            if current:
                blocks.append((title, start, n - 1, "\n".join(current)))
            current = []
            length = 0
            start = n
            if heading:
                title = line.strip("# ")[:100]
        current.append(line)
        length += len(line) + 1
        if line.startswith(chr(96) * 3):
            in_code = not in_code
    if current:
        blocks.append((title, start, len(lines), "\n".join(current)))
    for i, (title, start, end, t) in enumerate(blocks, 1):
        if i > skip:
            unit(i, len(blocks), f"{title} · 第 {start}–{end} 行", t, preserve=code)


engine = None


def ocr(image):
    global engine
    from PIL import ImageOps
    import numpy as np

    if image.width * image.height > 75000000:
        raise ValueError("图片分辨率过高，请拆分后识别")
    if engine is None:
        from rapidocr_onnxruntime import RapidOCR

        engine = RapidOCR(intra_op_num_threads=2, inter_op_num_threads=1, print_verbose=False)
    image = ImageOps.exif_transpose(image).convert("RGB")
    image.thumbnail((2800, 2800))
    rows, _ = engine(np.asarray(image))
    return "\n".join(r[1] for r in (rows or []))


def pdf(p, skip):
    import pymupdf
    from PIL import Image

    with pymupdf.open(p, filetype="pdf") as doc:
        if doc.needs_pass:
            raise ValueError("PDF 已加密，请先解除文档密码")
        for n in range(skip, len(doc)):
            pg = doc[n]
            t = pg.get_text("text", sort=True).strip()
            loc = f"第 {n + 1} 页"
            if len(t) < 25 and (pg.get_images() or not t):
                scale = min(2.6, 2400 / max(1, pg.rect.width, pg.rect.height))
                buf = pg.get_pixmap(
                    matrix=pymupdf.Matrix(scale, scale), alpha=False, colorspace=pymupdf.csRGB
                )
                found = ocr(Image.frombytes("RGB", (buf.width, buf.height), buf.samples))
                if found:
                    t = (t + "\n" + found).strip()
                    loc += " · OCR"
            unit(n + 1, len(doc), loc, t)


def legacy_word(p):
    import olefile

    with olefile.OleFileIO(p) as ole:
        data = ole.openstream("WordDocument").read()
        flags = struct.unpack_from("<H", data, 10)[0]
        if flags & 256:
            raise ValueError("Word 文件已加密")
        table = ole.openstream("1Table" if flags & 512 else "0Table").read()
        offset, length = struct.unpack_from("<II", data, 0x1A2)
        clx = table[offset : offset + length]
        i = 0
        while i < len(clx) and clx[i] == 1:
            i += 3 + struct.unpack_from("<H", clx, i + 1)[0]
        if not clx or i >= len(clx) or clx[i] != 2:
            raise ValueError("旧版 DOC 请另存为 DOCX")
        n = (struct.unpack_from("<I", clx, i + 1)[0] - 4) // 12
        if not 0 < n < 1000000:
            raise ValueError("DOC 索引不完整")
        blocks = []
        for k in range(n):
            cp, cp2 = struct.unpack_from("<II", clx, i + 5 + k * 4)
            fc = struct.unpack_from("<I", clx, i + 5 + (n + 1) * 4 + k * 8 + 2)[0]
            compressed = fc & 0x40000000
            start = (fc & 0x3FFFFFFF) // (2 if compressed else 1)
            b = data[start : start + max(0, cp2 - cp) * (1 if compressed else 2)]
            blocks.append(b.decode("cp1252" if compressed else "utf-16-le", errors="replace"))
        return "".join(blocks).replace("\r", "\n").replace("\x07", "\t")


def legacy_slides(p, skip):
    import olefile

    with olefile.OleFileIO(p) as ole:
        raw = ole.openstream("PowerPoint Document").read()
    groups = []

    def scan(a, b, depth):
        if depth > 22:
            return
        while a + 8 <= b:
            opts, kind, length = struct.unpack_from("<HHI", raw, a)
            a += 8
            end = a + length
            if end > b:
                break
            if kind == 1006:
                groups.append([])
            if opts & 15 == 15:
                scan(a, end, depth + 1)
            elif kind in (4000, 4008):
                if not groups:
                    groups.append([])
                groups[-1].append(
                    raw[a:end].decode("utf-16-le" if kind == 4000 else "cp1252", errors="replace")
                )
            a = end

    scan(0, len(raw), 0)
    for n, g in enumerate(groups, 1):
        if n > skip:
            unit(n, len(groups), f"第 {n} 张 · 旧版提取", "\n".join(g))


def office(p, kind, skip):
    if kind in ("docx", "xlsx", "pptx"):
        safezip(p)
    if kind == "doc":
        sections(legacy_word(p), skip)
        return
    if kind == "ppt":
        legacy_slides(p, skip)
        return
    if kind == "docx":
        from docx import Document
        from docx.table import Table

        doc = Document(p)
        text = []
        for item in doc.iter_inner_content():
            if isinstance(item, Table):
                for row in item.rows:
                    text.append(" | ".join(c.text for c in row.cells))
            else:
                lead = "## " if item.style and item.style.name.lower().startswith("heading") else ""
                text.append(lead + item.text)
        sections("\n".join(text), skip)
    elif kind == "pptx":
        from pptx import Presentation

        slides = Presentation(p).slides

        def walk(shapes):
            for s in shapes:
                if s.has_text_frame:
                    yield s.text
                elif s.has_table:
                    for row in s.table.rows:
                        yield " | ".join(c.text for c in row.cells)
                elif hasattr(s, "shapes"):
                    yield from walk(s.shapes)

        for n, slide in enumerate(slides, 1):
            if n <= skip:
                continue
            text = "\n".join(walk(slide.shapes))
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
                text += "\n讲者备注：" + slide.notes_slide.notes_text_frame.text
            unit(n, len(slides), f"第 {n} 张", text)
    else:
        if kind == "xls":
            import xlrd

            book = xlrd.open_workbook(file_contents=p.read_bytes(), on_demand=True)

            def sheet_rows(sheet):
                for k in range(sheet.nrows):
                    yield sheet.row_values(k)

            sheets = [(s.name, sheet_rows(s)) for s in book.sheets()]
        else:
            import openpyxl

            book = openpyxl.load_workbook(
                p.open("rb"), read_only=True, data_only=False, keep_links=False
            )
            sheets = [(s.title, s.iter_rows(values_only=True)) for s in book.worksheets]
        count = 0
        for title, rows in sheets:
            block = []
            start = 1
            for k, row in enumerate(rows, 1):
                if k > 200000 or len(row) > 8192:
                    raise ValueError("工作表过大，请分表导入")
                block.append(" | ".join(str(v) if v is not None else "" for v in row).rstrip(" |"))
                if len(block) >= 40:
                    count += 1
                    if count > skip:
                        unit(count, count + 1, f"{title} · 第 {start}–{k} 行", "\n".join(block))
                    block = []
                    start = k + 1
            if block:
                count += 1
                if count > skip:
                    unit(
                        count,
                        count + 1,
                        f"{title} · 第 {start}–{start + len(block) - 1} 行",
                        "\n".join(block),
                    )
        if hasattr(book, "close"):
            book.close()


def speech(p, skip, model_path, vocabulary="", mode="whisper"):
    # Decode audio only. Never edit, render or export any video.
    import av, numpy as np

    global terms
    from pypinyin import lazy_pinyin

    terms = [(name, lazy_pinyin(name)) for name in set(re.findall(r"[\u4e00-\u9fff]{4,14}", vocabulary))]
    from opencc import OpenCC

    convert = OpenCC("t2s")
    if mode == "sense":
        import sherpa_onnx
        from faster_whisper.vad import get_speech_timestamps, VadOptions

        model_path = model_path.parent / "speech_zh"
        if not (model_path / "model.int8.onnx").exists():
            raise ValueError("本地 SenseVoice 模型尚未安装")
        model = sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(model_path / "model.int8.onnx"),
            tokens=str(model_path / "tokens.txt"),
            num_threads=4,
            use_itn=True,
        )
    else:
        from faster_whisper import WhisperModel

        if not (model_path / "model.bin").exists():
            raise ValueError("本地语音模型尚未安装")
        model = WhisperModel(
            str(model_path), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True
        )
    span = 120
    rate = 16000
    with av.open(str(p), options={"protocol_whitelist": "file"}) as media:
        if not media.streams.audio:
            raise ValueError("资料没有音轨")
        channel = media.streams.audio[0]
        duration = float(media.duration or 0) / av.time_base
        total = max(1, int((duration + span - 0.001) // span))
        resample = av.audio.resampler.AudioResampler(format="s16", layout="mono", rate=rate)
        n = skip
        if skip:
            media.seek(int(skip * span * av.time_base), backward=True)

        def recognize(samples, i):
            base = (i - 1) * span
            wave = samples.astype(np.float32) / 32768
            if mode == "sense":
                windows = get_speech_timestamps(
                    wave, VadOptions(min_silence_duration_ms=500, max_speech_duration_s=25)
                )
                sub = []
                for window in windows:
                    a, b = window["start"], window["end"]
                    stream = model.create_stream()
                    stream.accept_waveform(rate, wave[a:b])
                    model.decode_stream(stream)
                    text = stream.result.text
                    sub.append(
                        (
                            convert.convert(text) if stream.result.lang == "<|zh|>" else text,
                            base + a / rate,
                            base + b / rate,
                        )
                    )
            else:
                segments, meta = model.transcribe(
                    wave,
                    beam_size=5,
                    condition_on_previous_text=False,
                    vad_filter=True,
                    vad_parameters={"min_silence_duration_ms": 600},
                )
                sub = [
                    (
                        convert.convert(s.text) if meta.language == "zh" else s.text,
                        base + s.start,
                        base + s.end,
                    )
                    for s in segments
                ]
            unit(i, total, "听写", "", sub=sub)

        buf = []
        size = 0
        for frame in media.decode(channel):
            if skip and frame.time is not None and frame.time < skip * span:
                continue
            for out in resample.resample(frame):
                v = out.to_ndarray().reshape(-1)
                buf.append(v)
                size += len(v)
                if size >= rate * span:
                    raw = np.concatenate(buf)
                    n += 1
                    recognize(raw[: rate * span], n)
                    buf = [raw[rate * span :]]
                    size = len(buf[0])
        if size:
            recognize(np.concatenate(buf), n + 1)


def parse(a):
    p = Path(a["path"])
    kind = a["kind"]
    skip = a.get("skip", 0)
    if kind == "pdf":
        pdf(p, skip)
    elif kind in ("docx", "pptx", "xlsx", "xls", "doc", "ppt"):
        office(p, kind, skip)
    elif kind == "image":
        from PIL import Image
        from pillow_heif import register_heif_opener

        register_heif_opener()
        with Image.open(p) as im:
            n = getattr(im, "n_frames", 1)
            if getattr(im, "is_animated", False) and im.format != "TIFF":
                n = 1
            for i in range(skip, n):
                im.seek(i)
                unit(i + 1, n, "原图 · OCR" if n == 1 else f"第 {i + 1} 页 · OCR", ocr(im))
    elif kind in ("video", "audio"):
        speech(
            p, skip, Path(a["models"]) / "asr", a.get("vocabulary", "")[:220], a.get("engine", "whisper")
        )
    elif kind in ("text", "code", "web", "subtitle"):
        if p.stat().st_size > 64 * 1024**2:
            raise ValueError("文本大于 64 MB，请分段导入")
        raw = read_txt(p.read_bytes())
        if kind == "web":
            from bs4 import BeautifulSoup

            doc = BeautifulSoup(raw, "html.parser")
            for tag in doc.select("script,style,noscript,nav,footer,iframe,object,template,form,svg"):
                tag.decompose()
            raw = (doc.title.get_text(" ", strip=True) + "\n" if doc.title else "") + (
                doc.find("article") or doc.find("main") or doc
            ).get_text("\n", strip=True)
        if kind == "subtitle":

            def secs(s):
                vals = [float(v) for v in s.replace(",", ".").split(":")]
                return sum(v * 60**i for i, v in enumerate(reversed(vals)))

            blocks = re.split(r"\n\s*\n", raw.replace("\r", ""))
            for i, block in enumerate(blocks, 1):
                match = re.search(r"([\d:]+[,.]\d+)\s+-->\s+([\d:]+[,.]\d+)[^\n]*\n", block)
                if match and i > skip:
                    unit(i, len(blocks), "", block[match.end() :], secs(match[1]), secs(match[2]))
        else:
            sections(raw, skip, kind == "code")
    else:
        raise ValueError("原件已保存，暂不支持该格式的正文提取")


def embeds(directory):
    import numpy as np, onnxruntime as ort, base64
    from tokenizers import Tokenizer

    t = Tokenizer.from_file(str(directory / "tokenizer.json"))
    t.enable_truncation(max_length=512)
    t.enable_padding()
    op = ort.SessionOptions()
    op.intra_op_num_threads = 3
    op.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(directory / "model_quantized.onnx"), sess_options=op, providers=["CPUExecutionProvider"]
    )
    for line in sys.stdin:
        try:
            texts = json.loads(line)["texts"]
            a = t.encode_batch(texts)
            values = {
                "input_ids": [x.ids for x in a],
                "attention_mask": [x.attention_mask for x in a],
                "token_type_ids": [x.type_ids for x in a],
            }
            data = {i.name: np.asarray(values[i.name], dtype=np.int64) for i in session.get_inputs()}
            y = session.run(None, data)[0]
            if y.ndim == 3:
                y = y[:, 0, :]
            y = y / np.maximum(np.linalg.norm(y, axis=1, keepdims=True), 1e-12)
            send(vectors=[base64.b64encode(v.astype("<f4").tobytes()).decode() for v in y])
        except Exception as e:
            send(error=str(e)[:300])


def main():
    if sys.argv[1] == "embed":
        embeds(Path(sys.argv[2]))
        return
    args = json.loads(sys.stdin.readline())
    if sys.argv[1] == "lesson-photo":
        import base64, io
        from PIL import Image

        raw = base64.b64decode(args["data"], validate=True)
        with Image.open(io.BytesIO(raw), formats=["PNG"]) as photo:
            if photo.width * photo.height > 6000000 or max(photo.size) > 3200:
                raise ValueError("请裁剪后再试")
            image = photo.convert("RGB")
            image.info.clear()
            out = io.BytesIO()
            image.save(out, format="PNG")
            text = ocr(image) if args.get("ocr") else ""
            send(data=base64.b64encode(out.getvalue()).decode("ascii"), text=text[:12000])
    elif sys.argv[1] == "preview":
        import pymupdf

        with pymupdf.open(args["path"], filetype="pdf") as d:
            page = d[args["page"] - 1]
            s = min(2.7, 1800 / max(1, page.rect.width, page.rect.height))
            page.get_pixmap(matrix=pymupdf.Matrix(s, s), alpha=False).save(args["out"], output="png")
            send(pages=len(d))
    else:
        parse(args)
    send(done=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        send(error=(type(exc).__name__ + ": " + str(exc))[:480])
        sys.exit(1)
