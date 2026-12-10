"""Build a bounded contact sheet for the macOS dashboard's visual model."""
import json
import sys
from pathlib import Path
from PIL import Image, ImageDraw

def sheet(source, dest):
    source, dest = Path(source), Path(dest)
    if dest != Path(str(source) + ".png") or source.stat().st_size > 2 * 1024 * 1024:
        raise ValueError("invalid input")
    with Image.open(source) as img:
        if img.width * img.height > 4_194_304:
            raise ValueError("image too large")
        count = img.n_frames if getattr(img, "is_animated", False) else 1
        if not 1 <= count <= 300 or img.width * img.height * count > 150_000_000:
            raise ValueError("animation too large")
        n = min(6, count)
        cols = min(3, n)
        output = Image.new("RGB", (384 * cols, 416 * ((n + cols - 1) // cols)), "white")
        draw = ImageDraw.Draw(output)
        for i in range(n):
            img.seek(i * (count - 1) // max(1, n - 1))
            frame = img.convert("RGBA")
            frame.thumbnail((384, 384))
            x, y = 384 * (i % cols), 416 * (i // cols)
            output.paste(frame, (x + (384 - frame.width) // 2, y + (384 - frame.height) // 2), frame)
            draw.text((x + 8, y + 388), f"{i + 1} / {n}", fill="black")
        with dest.open("xb") as handle:
            output.save(handle, format="PNG")
    return {"ok": True, "frames": n, "totalFrames": count}

if __name__ == "__main__":
    try:
        print(json.dumps(sheet(*sys.argv[1:])))
    except Exception:
        sys.exit(2)
