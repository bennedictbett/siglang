import * as THREE from "three";
import { HANDSHAPES } from "./handshapes.ts";
import { fingerspell, getSign, LOC } from "./lexicon.ts";
import type { Curl, HandPose, Handshape, SignClip, Vec3 } from "./types.ts";

export interface ResolvedShape {
  thumb: number;
  thumbOut: number;
  spread: number;
  fingers: Vec3[]; // 4 x [knuckle, middle, tip]
}

export interface ResolvedPose {
  pos: Vec3;
  rot: THREE.Quaternion;
  shape: ResolvedShape;
}

export interface Frame {
  time: number;
  right: ResolvedPose;
  left: ResolvedPose;
}

export interface Segment {
  label: string;
  /** Index into the gloss list this segment came from. */
  item: number;
  fingerspelled: boolean;
  start: number;
  end: number;
}

export interface Timeline {
  frames: Frame[];
  segments: Segment[];
  duration: number;
}

const LEAD_IN = 0.25;
const GAP_BETWEEN_SIGNS = 0.22;
const GAP_BETWEEN_LETTERS = 0.1;
const LEAD_OUT = 0.45;
const DEG = Math.PI / 180;

const curl3 = (c: Curl): Vec3 => (typeof c === "number" ? [c, c, c] : [...c]);

export function resolveShape(shape: string | Handshape): ResolvedShape {
  const hs = typeof shape === "string" ? HANDSHAPES[shape] ?? HANDSHAPES.relaxed : shape;
  return {
    thumb: hs.thumb,
    thumbOut: hs.thumbOut ?? 0,
    spread: hs.spread ?? 0,
    fingers: hs.fingers.map(curl3),
  };
}

function resolvePose(p: HandPose): ResolvedPose {
  const r = p.rot ?? [0, 0, 0];
  const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0] * DEG, r[1] * DEG, r[2] * DEG, "XYZ"));
  return { pos: [...p.pos], rot, shape: resolveShape(p.shape) };
}

// Arms hanging: fingers down, palm toward the thigh, thumb forward.
export const REST: ResolvedPose = resolvePose({ pos: LOC.rest, rot: [180, -90, 0], shape: "relaxed" });

/** Expands a gloss sequence into clips, fingerspelling glosses that have no sign. */
export function glossToClips(gloss: string[]): { label: string; item: number; fingerspelled: boolean; clip: SignClip }[] {
  const out: { label: string; item: number; fingerspelled: boolean; clip: SignClip }[] = [];
  gloss.forEach((g, item) => {
    const sign = getSign(g);
    if (sign) {
      out.push({ label: g, item, fingerspelled: false, clip: sign });
      return;
    }
    for (const clip of fingerspell(g.replace(/-/g, ""))) {
      out.push({ label: clip.gloss, item, fingerspelled: true, clip });
    }
  });
  return out;
}

export function buildTimeline(gloss: string[], itemOffset = 0): Timeline {
  const frames: Frame[] = [{ time: 0, right: REST, left: REST }];
  const segments: Segment[] = [];
  const t = layoutClips(frames, segments, LEAD_IN, gloss, itemOffset) + LEAD_OUT;
  frames.push({ time: t, right: REST, left: REST });
  return { frames, segments, duration: t };
}

/**
 * Appends signs to a timeline that may be playing, without disturbing what is already on screen.
 * Returns a fresh timeline (and restart=true) if the old one has finished.
 */
export function extendTimeline(
  tl: Timeline | undefined,
  gloss: string[],
  itemOffset: number,
  playhead: number,
): { timeline: Timeline; restart: boolean } {
  if (!tl || playhead >= tl.duration) return { timeline: buildTimeline(gloss, itemOffset), restart: true };
  if (!gloss.length) return { timeline: tl, restart: false };

  const frames = tl.frames.slice(0, -1); // drop the trailing return-to-rest
  const lastKept = frames[frames.length - 1];
  if (playhead > lastKept.time) {
    // Already relaxing toward rest: freeze the current pose so the hands continue from where they are.
    frames.push({ ...sample(tl, playhead), time: playhead });
  }
  const start = frames[frames.length - 1].time + GAP_BETWEEN_SIGNS;
  const segments = [...tl.segments];
  const t = layoutClips(frames, segments, start, gloss, itemOffset) + LEAD_OUT;
  frames.push({ time: t, right: REST, left: REST });
  return { timeline: { frames, segments, duration: t }, restart: false };
}

/** Lays out the clips for `gloss` starting at time t; returns the end time of the last clip. */
function layoutClips(frames: Frame[], segments: Segment[], t: number, gloss: string[], itemOffset: number): number {
  let prev: { item: number; fingerspelled: boolean } | undefined;

  for (const e of glossToClips(gloss)) {
    const entry = { ...e, item: e.item + itemOffset };
    if (prev) {
      t += prev.item === entry.item && entry.fingerspelled ? GAP_BETWEEN_LETTERS : GAP_BETWEEN_SIGNS;
    }
    const kfs = [...entry.clip.keyframes].sort((a, b) => a.t - b.t);
    const firstR = kfs.find((k) => k.right)?.right;
    const firstL = kfs.find((k) => k.left)?.left;
    let lastR = firstR ? resolvePose(firstR) : REST;
    let lastL = firstL ? resolvePose(firstL) : REST;
    const start = t;
    for (const kf of kfs) {
      if (kf.right) lastR = resolvePose(kf.right);
      if (kf.left) lastL = resolvePose(kf.left);
      frames.push({ time: start + kf.t * entry.clip.duration, right: lastR, left: lastL });
    }
    t = start + entry.clip.duration;
    segments.push({ label: entry.label, item: entry.item, fingerspelled: entry.fingerspelled, start, end: t });
    prev = entry;
  }
  return t;
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const lerp3 = (a: Vec3, b: Vec3, u: number): Vec3 => [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];
const smooth = (u: number) => u * u * (3 - 2 * u);

function lerpPose(a: ResolvedPose, b: ResolvedPose, u: number): ResolvedPose {
  return {
    pos: lerp3(a.pos, b.pos, u),
    rot: a.rot.clone().slerp(b.rot, u),
    shape: {
      thumb: lerp(a.shape.thumb, b.shape.thumb, u),
      thumbOut: lerp(a.shape.thumbOut, b.shape.thumbOut, u),
      spread: lerp(a.shape.spread, b.shape.spread, u),
      fingers: a.shape.fingers.map((f, i) => lerp3(f, b.shape.fingers[i], u)),
    },
  };
}

export function sample(tl: Timeline, time: number): { right: ResolvedPose; left: ResolvedPose } {
  const f = tl.frames;
  if (time <= f[0].time) return f[0];
  for (let i = 1; i < f.length; i++) {
    if (time <= f[i].time) {
      const a = f[i - 1];
      const b = f[i];
      const span = b.time - a.time;
      const u = span > 0 ? smooth((time - a.time) / span) : 1;
      return { right: lerpPose(a.right, b.right, u), left: lerpPose(a.left, b.left, u) };
    }
  }
  return f[f.length - 1];
}

export function segmentAt(tl: Timeline, time: number): Segment | undefined {
  return tl.segments.find((s) => time >= s.start && time <= s.end);
}
