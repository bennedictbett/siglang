/**
 * Signer-video playback model: manifest parsing and gloss -> video-segment planning.
 * Pure logic (no DOM) so it can be unit tested with `npm test`.
 *
 * Manifest format (web/public/signs/manifest.json):
 *   {
 *     "signer": "optional credit",
 *     "clips":   { "HELLO": { "src": "hello.mp4", "start": 0.2, "end": 1.4 }, ... },
 *     "letters": { "A": { "src": "letters/a.mp4" }, ... }   // optional, used to fingerspell
 *   }
 * `src` is relative to the manifest. `start`/`end` (seconds) trim the clip; both optional.
 */

export interface VideoClip {
  src: string;
  start: number;
  end?: number;
}

export interface SignManifest {
  signer?: string;
  clips: Map<string, VideoClip>;
  letters: Map<string, VideoClip>;
}

export type SegmentKind = "sign" | "spelled" | "missing";

export interface PlannedSegment {
  /** Index into the gloss list this segment came from. */
  item: number;
  /** Text to show while the segment plays (the gloss, or the letter when spelling). */
  label: string;
  kind: SegmentKind;
  clip?: VideoClip;
}

/** Only same-folder relative paths: no schemes, protocol-relative URLs, absolute paths or "..". */
function safeRelativePath(src: unknown): src is string {
  return (
    typeof src === "string" &&
    src.length > 0 &&
    !/^[a-z][a-z0-9+.-]*:/i.test(src) &&
    !src.startsWith("/") &&
    !src.startsWith("\\") &&
    !src.split(/[\\/]/).includes("..")
  );
}

function parseClip(raw: unknown): VideoClip | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { src, start, end } = raw as Record<string, unknown>;
  if (!safeRelativePath(src)) return undefined;
  const s = typeof start === "number" && Number.isFinite(start) && start >= 0 ? start : 0;
  const e = typeof end === "number" && Number.isFinite(end) && end > s ? end : undefined;
  return { src, start: s, end: e };
}

function parseClipMap(raw: unknown, keyOk: (k: string) => boolean): Map<string, VideoClip> {
  const out = new Map<string, VideoClip>();
  if (typeof raw !== "object" || raw === null) return out;
  for (const [key, value] of Object.entries(raw)) {
    const k = key.trim().toUpperCase();
    const clip = parseClip(value);
    if (clip && keyOk(k)) out.set(k, clip);
  }
  return out;
}

/** Invalid entries are skipped rather than failing the whole manifest. */
export function parseManifest(raw: unknown): SignManifest {
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    signer: typeof obj.signer === "string" ? obj.signer : undefined,
    clips: parseClipMap(obj.clips, (k) => /^[A-Z0-9][A-Z0-9-]*$/.test(k)),
    letters: parseClipMap(obj.letters, (k) => /^[A-Z]$/.test(k)),
  };
}

export function manifestGlosses(m: SignManifest): string[] {
  return [...m.clips.keys()].sort();
}

/**
 * Turns glosses into the clips to play. `itemOffset` is the index of the first gloss in the whole
 * running session, so segments keep pointing at the right chip when translations are appended.
 * A gloss without a clip is fingerspelled when every letter has a clip, otherwise it becomes a
 * "missing" segment (the player shows a text card).
 */
export function planVideoSequence(gloss: string[], manifest: SignManifest, itemOffset = 0): PlannedSegment[] {
  const out: PlannedSegment[] = [];
  gloss.forEach((raw, i) => {
    const item = itemOffset + i;
    const g = raw.trim().toUpperCase();
    const clip = manifest.clips.get(g);
    if (clip) {
      out.push({ item, label: g, kind: "sign", clip });
      return;
    }
    const letters = /^[A-Z]+$/.test(g) ? [...g] : [];
    const letterClips = letters.map((l) => manifest.letters.get(l));
    if (letters.length && letterClips.every(Boolean)) {
      letters.forEach((l, i) => out.push({ item, label: l, kind: "spelled", clip: letterClips[i] }));
      return;
    }
    out.push({ item, label: g, kind: "missing" });
  });
  return out;
}

export function missingGlosses(plan: PlannedSegment[]): string[] {
  return [...new Set(plan.filter((s) => s.kind === "missing").map((s) => s.label))];
}
