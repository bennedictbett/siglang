import type { Curl, Handshape } from "./types.ts";

const c = (k: number, m: number, t: number): Curl => [k, m, t];
const all = (v: Curl): [Curl, Curl, Curl, Curl] => [v, v, v, v];

// Approximate one-handed manual alphabet shapes plus common lexical handshapes.
// PLACEHOLDER: verify every shape against KSL references / Deaf KSL signers.
export const HANDSHAPES: Record<string, Handshape> = {
  A: { thumb: 0, thumbOut: 0, fingers: all(1) },
  B: { thumb: 0.9, fingers: all(0) },
  C: { thumb: 0.2, thumbOut: 0.5, fingers: all(c(0.35, 0.45, 0.35)) },
  D: { thumb: 0.7, fingers: [0, c(0.5, 0.7, 0.5), c(0.5, 0.7, 0.5), c(0.5, 0.7, 0.5)] },
  E: { thumb: 1, fingers: all(c(0.3, 1, 1)) },
  F: { thumb: 0.6, thumbOut: 0.3, fingers: [c(0.5, 0.6, 0.5), 0, 0, 0], spread: 0.6 },
  G: { thumb: 0, thumbOut: 0.6, fingers: [0, 1, 1, 1] },
  H: { thumb: 0.8, fingers: [0, 0, 1, 1] },
  I: { thumb: 0.9, fingers: [1, 1, 1, 0] },
  K: { thumb: 0.2, thumbOut: 0.4, fingers: [0, c(0.4, 0, 0), 1, 1], spread: 0.6 },
  L: { thumb: 0, thumbOut: 1, fingers: [0, 1, 1, 1] },
  M: { thumb: 1, fingers: [c(0.6, 0.9, 0.8), c(0.6, 0.9, 0.8), c(0.6, 0.9, 0.8), 1] },
  N: { thumb: 1, fingers: [c(0.6, 0.9, 0.8), c(0.6, 0.9, 0.8), 1, 1] },
  O: { thumb: 0.45, thumbOut: 0.4, fingers: all(c(0.45, 0.7, 0.5)) },
  R: { thumb: 0.9, fingers: [0, 0, 1, 1], spread: -1 },
  S: { thumb: 0.8, fingers: all(1) },
  T: { thumb: 0.5, fingers: [c(0.8, 0.9, 0.6), 1, 1, 1] },
  U: { thumb: 0.9, fingers: [0, 0, 1, 1] },
  V: { thumb: 0.9, fingers: [0, 0, 1, 1], spread: 1 },
  W: { thumb: 0.9, fingers: [0, 0, 0, 1], spread: 0.8 },
  X: { thumb: 0.8, fingers: [c(0, 0.9, 0.9), 1, 1, 1] },
  Y: { thumb: 0, thumbOut: 1, fingers: [1, 1, 1, 0], spread: 1 },

  index: { thumb: 0.8, fingers: [0, 1, 1, 1] },
  open5: { thumb: 0, thumbOut: 0.8, fingers: all(0), spread: 1 },
  flatO: { thumb: 0.4, thumbOut: 0.3, fingers: all(c(0.6, 0.2, 0.1)) },
  claw: { thumb: 0.2, thumbOut: 0.7, fingers: all(c(0.2, 0.8, 0.6)), spread: 0.8 },
  bentB: { thumb: 0.6, fingers: all(c(0.9, 0, 0)) },
  noOpen: { thumb: 0, thumbOut: 0.6, fingers: [0, 0, 1, 1] },
  noClosed: { thumb: 0.4, thumbOut: 0.3, fingers: [c(0.5, 0.5, 0.3), c(0.5, 0.5, 0.3), 1, 1] },
  relaxed: { thumb: 0.2, thumbOut: 0.2, fingers: all(c(0.15, 0.25, 0.15)) },
};
