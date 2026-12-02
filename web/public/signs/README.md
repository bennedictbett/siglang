# Signer video clips

Drop recorded KSL signer clips here to use **Signer videos** mode in the UI. Every sign shown comes
from a real recording, so it is only as correct as the signer and the recording.

Files in this folder, other than this README and `manifest.example.json`, are git-ignored until the team
decides where videos live (Git LFS or object storage: they are too big for a normal repo).

## Manifest

`manifest.json` maps glosses to clips. `src` is relative to this folder.

```json
{
  "signer": "Name or credit of the signer",
  "clips": {
    "HELLO":     { "src": "hello.mp4", "start": 0.2, "end": 1.4 },
    "THANK-YOU": { "src": "thank-you.mp4" }
  },
  "letters": {
    "A": { "src": "letters/a.mp4" }
  }
}
```

- `start` / `end` (seconds) trim the clip; both are optional.
- `letters` are optional. If every letter of an unknown word has a clip, the word is fingerspelled;
  otherwise the UI shows a text card for it.
- Keys are uppercase glosses and must match what the translator emits (see `translator/app/prompt.py`).
  The translator's vocabulary includes every gloss listed here, so it will use them.
- `src` must be a plain relative path (no `..`, no `https://`, no leading `/`).

## Recording tips

Same framing, lighting, background and clothing for every clip. Hands and face fully visible.
Start and end with hands at rest so clips cut together cleanly, and use `start` / `end` to trim.
Use MP4 (H.264) or WebM, 720p, no audio needed.

## Placeholder clips for testing

`python tools/make_demo_clips.py` writes clearly-labelled **placeholder** clips (coloured cards with the
word on them, not signs) and a `manifest.json`, for testing the player. Needs `ffmpeg`.
