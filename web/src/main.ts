import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  browserSpeechSupported,
  health,
  startBrowserSpeech,
  startRecording,
  transcribe,
  translate,
  type TranslateResult,
} from "./api.ts";
import { Avatar } from "./avatar.ts";
import { signGlosses } from "./lexicon.ts";
import { buildTimeline, REST, sample, segmentAt, type Timeline } from "./timeline.ts";
import "./style.css";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $("stage");
const recordBtn = $<HTMLButtonElement>("record");
const textForm = $<HTMLFormElement>("text-form");
const textInput = $<HTMLInputElement>("text");
const speed = $<HTMLInputElement>("speed");
const replayBtn = $<HTMLButtonElement>("replay");
const statusEl = $("status");
const transcriptEl = $("transcript");
const glossEl = $("gloss");
const captionEl = $("caption");
$("vocab").textContent = signGlosses().join(", ");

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

const avatar = new Avatar();
scene.add(avatar.root);
avatar.apply({ right: REST, left: REST });

function resize() {
  const { clientWidth: w, clientHeight: h } = stage;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);

// ---- Playback ----
let timeline: Timeline | undefined;
let playhead = 0;
let last = performance.now();

function play(result: TranslateResult) {
  transcriptEl.textContent = result.text || "—";
  glossEl.replaceChildren(
    ...result.gloss.map((g, i) => {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.dataset.item = String(i);
      chip.textContent = g;
      const nmm = result.signs?.[i]?.nmm;
      if (nmm) {
        chip.dataset.nmm = nmm;
        chip.title = nmm;
      }
      return chip;
    }),
  );
  timeline = buildTimeline(result.gloss);
  playhead = 0;
  replayBtn.disabled = result.gloss.length === 0;
  if (!result.gloss.length) setStatus("Nothing to sign.");
}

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
    playhead += dt * Number(speed.value);
    avatar.apply(sample(timeline, playhead));
    updateHighlight();
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

replayBtn.onclick = () => {
  playhead = 0;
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
    play(await translate(text));
    setStatus("");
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
    setStatus("");
  } catch (err) {
    resetRecordBtn();
    setStatus(String(err), true);
  }
};

health()
  .then((h) => {
    useServerSpeech = h.transcription;
    const tr = h.llm ? "Azure OpenAI translation" : "word-rule translation";
    if (h.transcription) {
      setStatus(`Voice: Azure Whisper · ${tr}`);
    } else if (browserSpeechSupported()) {
      setStatus(`Voice: browser speech recognition · ${tr}`);
    } else {
      recordBtn.disabled = true;
      recordBtn.title = "Use Chrome/Edge, or set AZURE_OPENAI_TRANSCRIBE_DEPLOYMENT";
      setStatus("Voice unavailable in this browser (try Chrome/Edge). Typing still works.");
    }
  })
  .catch(() => setStatus("Backend not reachable on :8080 — start it with `go run .` in server/.", true));
