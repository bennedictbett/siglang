"""Generate clearly-labelled PLACEHOLDER clips for testing Signer videos mode.

These are coloured cards with the word on them, not signs. Output goes to web/public/signs/
(git-ignored) together with a manifest.json. Requires ffmpeg on PATH.

    python tools/make_demo_clips.py [--words HELLO NOT ...] [--out DIR]
"""

from __future__ import annotations

import argparse
import colorsys
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = ROOT / "web" / "public" / "signs"
DEFAULT_WORDS = [
    "HELLO", "MY", "NAME", "YOU", "WHAT", "NOT", "WANT", "WATER", "HOME", "SCHOOL",
    "FRIEND", "UNDERSTAND", "THANK-YOU", "TOMORROW", "GO",
]
FONTS = [
    "C:/Windows/Fonts/arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
]


def find_font() -> str:
    for f in FONTS:
        if Path(f).exists():
            return f
    sys.exit("no usable font found; edit FONTS in tools/make_demo_clips.py")


def colour(i: int) -> str:
    r, g, b = colorsys.hsv_to_rgb((i * 0.137) % 1, 0.55, 0.55)
    return f"0x{int(r * 255):02x}{int(g * 255):02x}{int(b * 255):02x}"


def make_clip(path: Path, text: str, i: int, seconds: float, font: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg_font = font.replace(":", r"\:")
    vf = (
        f"drawtext=fontfile='{ffmpeg_font}':text='{text}':fontcolor=white:fontsize=120:"
        "x=(w-text_w)/2:y=(h-text_h)/2,"
        f"drawtext=fontfile='{ffmpeg_font}':text='DEMO PLACEHOLDER - NOT A SIGN':fontcolor=white@0.8:fontsize=24:"
        "x=(w-text_w)/2:y=h-60"
    )
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", f"color=c={colour(i)}:s=1280x720:r=30:d={seconds}",
            "-vf", vf, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-an", str(path),
        ],
        check=True,
    )


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--words", nargs="+", default=DEFAULT_WORDS)
    p.add_argument("--out", type=Path, default=DEFAULT_OUT)
    p.add_argument("--no-letters", action="store_true")
    args = p.parse_args()
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg not found on PATH")
    font = find_font()

    clips: dict[str, dict] = {}
    for i, word in enumerate(args.words):
        name = f"{word.lower()}.mp4"
        make_clip(args.out / name, word, i, 1.2, font)
        clips[word] = {"src": name, "start": 0.1, "end": 1.1}
    letters: dict[str, dict] = {}
    if not args.no_letters:
        for i, ch in enumerate("ABCDEFGHIJKLMNOPQRSTUVWXYZ"):
            make_clip(args.out / "letters" / f"{ch.lower()}.mp4", ch, i, 0.6, font)
            letters[ch] = {"src": f"letters/{ch.lower()}.mp4"}

    manifest = {"signer": "DEMO placeholders (not KSL)", "clips": clips, "letters": letters}
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"wrote {len(clips)} clips and {len(letters)} letters to {args.out}")


if __name__ == "__main__":
    main()
