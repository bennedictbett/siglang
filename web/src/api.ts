export type Nmm = "brow-down" | "brow-up" | "head-shake" | "head-nod";

export interface SignToken {
  gloss: string;
  /** Non-manual marker (facial/head grammar) that accompanies this sign. */
  nmm?: Nmm;
}

export interface TranslateResult {
  text: string;
  gloss: string[];
  signs?: SignToken[];
}

async function parse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as T;
}

export async function health(): Promise<{ transcription: boolean; llm: boolean }> {
  return parse(await fetch("/api/health"));
}

export async function translate(text: string): Promise<TranslateResult> {
  return parse(
    await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }),
  );
}

export async function transcribe(audio: Blob): Promise<TranslateResult> {
  const ext = audio.type.includes("mp4") ? "mp4" : audio.type.includes("ogg") ? "ogg" : "webm";
  const form = new FormData();
  form.append("audio", audio, `speech.${ext}`);
  return parse(await fetch("/api/transcribe", { method: "POST", body: form }));
}

/** Records microphone audio until stop() is called. */
export async function startRecording(): Promise<{ stop: () => Promise<Blob> }> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const type = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start();
  return {
    stop: () =>
      new Promise((resolve) => {
        rec.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          resolve(new Blob(chunks, { type: rec.mimeType }));
        };
        rec.stop();
      }),
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

/** Browser speech recognition (Chrome/Edge/Safari), used when the server has no transcription model. */
export function browserSpeechSupported(): boolean {
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition);
}

export function startBrowserSpeech(lang = "en-KE"): { stop: () => Promise<string> } {
  const w = window as unknown as Record<string, new () => SpeechRecognitionLike>;
  const rec = new (w.SpeechRecognition ?? w.webkitSpeechRecognition)();
  rec.lang = lang;
  rec.interimResults = false;
  rec.continuous = true;
  let text = "";
  let error: string | undefined;
  let done: (() => void) | undefined;
  const ended = new Promise<void>((r) => (done = r));
  rec.onresult = (e) => {
    text = Array.from(e.results, (r) => r[0].transcript).join(" ");
  };
  rec.onerror = (e) => (error = e.error);
  rec.onend = () => done?.();
  rec.start();
  return {
    stop: async () => {
      rec.stop();
      await ended;
      if (error && error !== "no-speech" && error !== "aborted") throw new Error(`Speech recognition: ${error}`);
      return text.trim();
    },
  };
}
