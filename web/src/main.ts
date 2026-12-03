import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  browserSpeechSupported,
  health,
  startBrowserSpeech,
  startLiveSpeech,
  startRecording,
  transcribe,
  translate,
  type TranslateResult,
} from "./api.ts";
import { Avatar } from "./avatar.ts";
import { VrmAvatar, type Nmm } from "./vrmAvatar.ts";
import { signGlosses } from "./lexicon.ts";
import { extendTimeline, REST, sample, segmentAt, type Timeline } from "./timeline.ts";
import { manifestGlosses, missingGlosses, parseManifest, planVideoSequence, type PlannedSegment, type SignManifest } from "./signvideo.ts";
import { VideoPlayer } from "./videoplayer.ts";
import "./style.css";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $("stage");
const recordBtn = $<HTMLButtonElement>("record");
const liveBtn = $<HTMLButtonElement>("live");
const interimEl = $("interim");
const textForm = $<HTMLFormElement>("text-form");
const textInput = $<HTMLInputElement>("text");
const speed = $<HTMLInputElement>("speed");
const replayBtn = $<HTMLButtonElement>("replay");
const statusEl = $("status");
const transcriptEl = $("transcript");
const glossEl = $("gloss");
const captionEl = $("caption");
const modeSel = $<HTMLSelectElement>("mode");
const modeNote = $("mode-note");
const vocabEl = $("vocab");
vocabEl.textContent = signGlosses().join(", ");

// ---- 3D scene ----
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
stage.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xeef2f5);
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 20);
camera.position.set(0, 1.35, 2.1);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.3, 0);
controls.update();
scene.add(new THREE.HemisphereLight(0xffffff, 0x99aabb, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.8);
sun.position.set(1, 3, 2);
scene.add(sun);
const floor = new THREE.Mesh(new THREE.CircleGeometry(1.2, 48), new THREE.MeshStandardMaterial({ color: 0xd5dde3 }));
floor.rotation.x = -Math.PI / 2;
floor.position.y = 0.83;
scene.add(floor);

interface Signer {
  root: THREE.Object3D;
  apply(pose: ReturnType<typeof sample>): void;
  update(dt: number, nmm?: Nmm): void;
}

let avatar: Signer = new Avatar();
scene.add(avatar.root);
avatar.apply({ right: REST, left: REST });

VrmAvatar.load("/avatar.vrm")
  .then((vrm) => {
    scene.remove(avatar.root);
    avatar = vrm;
    scene.add(vrm.root);
    vrm.apply({ right: REST, left: REST });
    vrm.lookAt(camera);
    floor.position.y = 0;
    const faceY = vrm.eyeHeight;
    controls.target.set(0, faceY - 0.4, 0);
    camera.position.set(0, faceY - 0.3, 2.05);
    controls.update();
  })
  .catch((err) => console.warn("VRM avatar not loaded, using the procedural avatar:", err));

function resize() {
  const { clientWidth: w, clientHeight: h } = stage;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);

// ---- Playback ----
type Mode = "avatar" | "video";
const MANIFEST_URL = "/signs/manifest.json";
let mode: Mode = "avatar";
let manifest: SignManifest | undefined;
let timeline: Timeline | undefined;
let playhead = 0;
let last = performance.now();
const nmmByItem = new Map<number, Nmm>();

const videoPlayer = new VideoPlayer($("video-stage"), new URL(MANIFEST_URL, location.href).href, onVideoSegment);

function onVideoSegment(seg: PlannedSegment | undefined) {
  for (const chip of glossEl.children) {
    const el = chip as HTMLElement;
    const on = seg?.item === Number(el.dataset.item);
    el.classList.toggle("active", on);
    if (on && seg.kind !== "sign") el.classList.add(seg.kind);
  }
  captionEl.textContent = !seg
    ? ""
    : seg.kind === "spelled"
      ? `${seg.label} (spelling)`
      : seg.kind === "missing"
        ? `${seg.label} (no video)`
        : seg.label;
}

/** Facial marker for the sign at the playhead, held briefly across the gaps between signs. */
function nmmAt(time: number): Nmm | undefined {
  const seg = timeline?.segments.find((s) => time >= s.start - 0.15 && time <= s.end + 0.25);
  return seg ? nmmByItem.get(seg.item) : undefined;
}

const MAX_CHIPS = 40;
const MAX_HISTORY = 50;
let itemCount = 0;
let history: TranslateResult[] = [];

/** Replaces whatever is showing with a new translation. */
function play(result: TranslateResult) {
  timeline = undefined;
  itemCount = 0;
  history = [];
  nmmByItem.clear();
  videoPlayer.stop();
  glossEl.replaceChildren();
  transcriptEl.textContent = "";
  setStatus("");
  enqueue(result);
  if (!result.gloss.length) setStatus("Nothing to sign.");
}

/** Appends a translation to the signing queue; the signer keeps going without restarting. */
function enqueue(result: TranslateResult) {
  if (result.text) {
    const prev = transcriptEl.textContent === "—" ? "" : transcriptEl.textContent ?? "";
    transcriptEl.textContent = `${prev} ${result.text}`.trim().slice(-400);
  }
  if (!result.gloss.length) return;
  history = [...history, result].slice(-MAX_HISTORY);
  const offset = itemCount;
  itemCount += result.gloss.length;
  result.signs?.forEach((s, i) => s.nmm && nmmByItem.set(offset + i, s.nmm));
  glossEl.append(
    ...result.gloss.map((g, i) => {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.dataset.item = String(offset + i);
      chip.textContent = g;
      const nmm = result.signs?.[i]?.nmm;
      if (nmm) {
        chip.dataset.nmm = nmm;
        chip.title = nmm;
      }
      return chip;
    }),
  );
  while (glossEl.children.length > MAX_CHIPS) glossEl.firstElementChild?.remove();
  replayBtn.disabled = false;

  if (mode === "video" && manifest) {
    const plan = planVideoSequence(result.gloss, manifest, offset);
    const missing = missingGlosses(plan);
    if (missing.length) setStatus(`No signer video yet for: ${missing.join(", ")}`);
    videoPlayer.enqueue(plan, Number(speed.value));
    return;
  }
  const next = extendTimeline(timeline, result.gloss, offset, playhead);
  timeline = next.timeline;
  if (next.restart) playhead = 0;
}

/** Clears a "working…" status once a result has arrived, leaving any other message alone. */
function doneWorking() {
  if (statusEl.textContent?.endsWith("…") && !statusEl.classList.contains("error")) setStatus("");
}

/** Speeds playback up a little when the signer falls behind the speaker. */
function catchUp(): number {
  if (!timeline) return 1;
  const backlog = timeline.duration - playhead;
  return backlog > 4 ? Math.min(1.5, 1 + (backlog - 4) / 8) : 1;
}

function setMode(next: Mode) {
  mode = next;
  localStorage.setItem("siglang.mode", next);
  modeSel.value = next;
  const video = next === "video";
  $("video-stage").hidden = !video;
  renderer.domElement.style.display = video ? "none" : "";
  vocabEl.textContent = (video && manifest ? manifestGlosses(manifest) : signGlosses()).join(", ");
  videoPlayer.stop();
  if (video && manifest) videoPlayer.prefetch([...manifest.clips.values(), ...manifest.letters.values()]);
  timeline = undefined;
  captionEl.textContent = "";
  const shown = history;
  if (shown.length) {
    play(shown[0]);
    for (const r of shown.slice(1)) enqueue(r);
  }
}

modeSel.onchange = () => setMode(modeSel.value as Mode);
speed.oninput = () => videoPlayer.setRate(Number(speed.value));

fetch(MANIFEST_URL)
  .then(async (r) => {
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) throw new Error("no manifest");
    const m = parseManifest(await r.json());
    if (!m.clips.size) throw new Error("empty manifest");
    manifest = m;
    modeNote.textContent = `${m.clips.size} signs${m.signer ? ` · signer: ${m.signer}` : ""}. Words without a video show a text card.`;
    if (localStorage.getItem("siglang.mode") === "video") setMode("video");
  })
  .catch(() => {
    modeSel.options[1].disabled = true;
    modeNote.textContent = "Signer videos: none yet. Add clips to web/public/signs/ (see README there).";
  });

function updateHighlight() {
  const seg = timeline && segmentAt(timeline, playhead);
  for (const chip of glossEl.children) {
    const el = chip as HTMLElement;
    el.classList.toggle("active", seg?.item === Number(el.dataset.item));
    if (seg?.item === Number(el.dataset.item) && seg.fingerspelled) el.classList.add("spelled");
  }
  captionEl.textContent = seg ? (seg.fingerspelled ? `${seg.label} (spelling)` : seg.label) : "";
}

function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (timeline && playhead <= timeline.duration) {
    playhead += dt * Number(speed.value) * catchUp();
    avatar.apply(sample(timeline, playhead));
    updateHighlight();
  }
  avatar.update(dt, timeline && playhead <= timeline.duration ? nmmAt(playhead) : undefined);
  if (mode === "avatar") renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

replayBtn.onclick = () => {
  if (mode === "video") videoPlayer.replay();
  else playhead = 0;
};

// ---- Input ----
function setStatus(msg: string, error = false) {
  statusEl.textContent = msg;
  statusEl.classList.toggle("error", error);
}

textForm.onsubmit = async (e) => {
  e.preventDefault();
  const text = textInput.value.trim();
  if (!text) return;
  try {
    setStatus("Translating…");
    const result = await translate(text);
    if (live) enqueue(result);
    else play(result);
    doneWorking();
  } catch (err) {
    setStatus(String(err), true);
  }
};

let useServerSpeech = false;
let recording: { stop: () => Promise<TranslateResult> } | undefined;

function resetRecordBtn() {
  recording = undefined;
  recordBtn.classList.remove("recording");
  recordBtn.textContent = "🎤 Speak";
}

recordBtn.onclick = async () => {
  try {
    if (!recording) {
      if (useServerSpeech) {
        const r = await startRecording();
        recording = { stop: async () => transcribe(await r.stop()) };
      } else {
        const r = startBrowserSpeech();
        recording = { stop: async () => translate(await r.stop()) };
      }
      recordBtn.classList.add("recording");
      recordBtn.textContent = "■ Stop";
      setStatus("Listening… click Stop when done.");
      return;
    }
    const rec = recording;
    resetRecordBtn();
    setStatus("Transcribing and translating…");
    play(await rec.stop());
    doneWorking();
  } catch (err) {
    resetRecordBtn();
    setStatus(String(err), true);
  }
};

// ---- Hands-free live mode ----
let live: { stop: () => void } | undefined;
let liveQueue: Promise<void> = Promise.resolve();

function stopLive(msg = "") {
  live?.stop();
  live = undefined;
  liveBtn.classList.remove("on");
  liveBtn.textContent = "🔴 Live";
  recordBtn.disabled = false;
  interimEl.textContent = "";
  setStatus(msg, Boolean(msg));
}

// Streaming: while a phrase is still being spoken, send each run of words the recognizer has
// settled on (all but the last word, which may still change) instead of waiting for a pause.
const STREAM_MIN_WORDS = 2;
const STREAM_MAX_WAIT_MS = 900;
let sentWords = 0;
let lastSentAt = 0;

const words = (text: string) => text.split(/\s+/).filter(Boolean);

function sendLive(text: string) {
  lastSentAt = performance.now();
  // Translate chunks in parallel but sign them in the order they were spoken.
  const pending = translate(text);
  liveQueue = liveQueue.then(async () => {
    try {
      enqueue(await pending);
    } catch (err) {
      setStatus(String(err), true);
    }
  });
}

liveBtn.onclick = () => {
  if (live) return stopLive();
  sentWords = 0;
  live = startLiveSpeech({
    onInterim: (text) => {
      interimEl.textContent = text;
      const w = words(text);
      const stable = w.length - 1;
      const waiting = stable - sentWords;
      if (waiting >= STREAM_MIN_WORDS || (waiting > 0 && performance.now() - lastSentAt > STREAM_MAX_WAIT_MS)) {
        sendLive(w.slice(sentWords, stable).join(" "));
        sentWords = stable;
      }
    },
    onPhrase: (text) => {
      const rest = words(text).slice(sentWords).join(" ");
      sentWords = 0;
      interimEl.textContent = "";
      if (rest) sendLive(rest);
    },
    onError: (msg) => stopLive(msg),
  });
  liveBtn.classList.add("on");
  liveBtn.textContent = "■ Stop live";
  recordBtn.disabled = true;
  setStatus("Live: just talk — signing follows a few words behind you.");
};

health()
  .then((h) => {
    useServerSpeech = h.transcription;
    const tr = h.llm ? "Azure OpenAI translation" : "word-rule translation";
    if (h.transcription) {
      setStatus(`Voice: Azure Whisper · ${tr}`);
    } else if (browserSpeechSupported()) {
      setStatus(`Voice: browser speech recognition · ${tr}`);
    }
    if (!browserSpeechSupported()) {
      liveBtn.disabled = true;
      liveBtn.title = "Live mode needs browser speech recognition (Chrome/Edge)";
    }
    if (!h.transcription && !browserSpeechSupported()) {
      recordBtn.disabled = true;
      recordBtn.title = "Use Chrome/Edge, or set AZURE_OPENAI_TRANSCRIBE_DEPLOYMENT";
      setStatus("Voice unavailable in this browser (try Chrome/Edge). Typing still works.");
    }
  })
  .catch(() => setStatus("Backend not reachable on :8080 — start it with `go run .` in server/.", true));
