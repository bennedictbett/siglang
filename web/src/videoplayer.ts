import { ClipCache } from "./clipcache.ts";
import type { PlannedSegment, VideoClip } from "./signvideo.ts";

const MISSING_CARD_SECONDS = 0.9;
const END_EPSILON = 0.03;
const LOAD_TIMEOUT_MS = 8000;

/** Loads `url` into `video` and seeks to `start`; resolves false on error or timeout. */
function prepare(video: HTMLVideoElement, url: string, start: number): Promise<boolean> {
  return new Promise((resolve) => {
    let timeout = 0;
    const finish = (ok: boolean) => {
      clearTimeout(timeout);
      video.removeEventListener("loadeddata", onLoaded);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      resolve(ok);
    };
    const onSeeked = () => finish(true);
    const onError = () => finish(false);
    const onLoaded = () => {
      if (start > 0) {
        video.addEventListener("seeked", onSeeked, { once: true });
        video.currentTime = start;
      } else {
        finish(true);
      }
    };
    video.addEventListener("loadeddata", onLoaded, { once: true });
    video.addEventListener("error", onError, { once: true });
    timeout = window.setTimeout(() => finish(false), LOAD_TIMEOUT_MS);
    video.pause();
    video.src = url;
    video.load();
  });
}

/**
 * Plays signer-video segments back to back. Two <video> elements alternate: while one plays,
 * the next clip is loaded and seeked on the other, then swapped in when the current clip ends.
 * Segments without a clip (or whose video fails to load) show a text card instead.
 */
export class VideoPlayer {
  private readonly videos: [HTMLVideoElement, HTMLVideoElement];
  private readonly card: HTMLDivElement;
  private readonly baseUrl: string;
  private readonly onSegment: (seg: PlannedSegment | undefined) => void;
  private readonly cache = new ClipCache();
  private active = 0;
  private plan: PlannedSegment[] = [];
  private rate = 1;
  private run = 0;
  private raf = 0;
  private timer = 0;
  private idle = true;
  private preloaded: { index: number; ready: Promise<boolean> } | undefined;

  constructor(container: HTMLElement, baseUrl: string, onSegment: (seg: PlannedSegment | undefined) => void) {
    this.baseUrl = baseUrl;
    this.onSegment = onSegment;
    const make = () => {
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      container.appendChild(v);
      return v;
    };
    this.videos = [make(), make()];
    this.card = document.createElement("div");
    this.card.className = "sign-card";
    this.card.hidden = true;
    container.appendChild(this.card);
  }

  /** Downloads clips in the background so the first signs of a sentence start without a wait. */
  prefetch(clips: VideoClip[]) {
    void this.cache.warm(clips.map((c) => new URL(c.src, this.baseUrl).href));
  }

  play(plan: PlannedSegment[], rate: number) {
    this.stop();
    this.warmPlan(plan);
    this.plan = plan;
    this.rate = rate;
    this.idle = false;
    const run = ++this.run;
    void this.startSegment(0, run);
  }

  /** Adds segments after the current ones; starts them right away if the player had run out. */
  enqueue(plan: PlannedSegment[], rate: number) {
    if (!plan.length) return;
    this.warmPlan(plan);
    this.setRate(rate);
    const from = this.plan.length;
    this.plan = [...this.plan, ...plan];
    if (this.idle) {
      this.idle = false;
      void this.startSegment(from, this.run);
    }
  }

  replay() {
    if (this.plan.length) this.play(this.plan, this.rate);
  }

  setRate(rate: number) {
    this.rate = rate;
    for (const v of this.videos) v.playbackRate = rate;
  }

  stop() {
    this.run++;
    this.idle = true;
    this.plan = [];
    cancelAnimationFrame(this.raf);
    clearTimeout(this.timer);
    this.preloaded = undefined;
    for (const v of this.videos) v.pause();
    this.card.hidden = true;
  }

  private url(seg: PlannedSegment): string | undefined {
    return seg.clip && new URL(seg.clip.src, this.baseUrl).href;
  }

  /** Starts downloading every clip of a plan at once; the first clip gets a head start. */
  private warmPlan(plan: PlannedSegment[]) {
    for (const seg of plan) {
      const url = this.url(seg);
      if (url) void this.cache.get(url);
    }
  }

  /** Loads the clip from the cache (or the network on a miss) into `video`, seeked to `start`. */
  private async load(video: HTMLVideoElement, url: string, start: number): Promise<boolean> {
    return prepare(video, await this.cache.get(url), start);
  }

  private preloadNext(index: number) {
    const seg = this.plan[index];
    const url = seg && this.url(seg);
    if (!seg?.clip || !url) {
      this.preloaded = undefined;
      return;
    }
    const standby = this.videos[1 - this.active];
    this.preloaded = { index, ready: this.load(standby, url, seg.clip.start) };
  }

  private showCard(seg: PlannedSegment, run: number, next: number) {
    this.onSegment(seg);
    this.card.textContent = seg.label;
    this.card.hidden = false;
    for (const v of this.videos) v.classList.remove("active");
    this.timer = window.setTimeout(() => void this.startSegment(next, run), (MISSING_CARD_SECONDS / this.rate) * 1000);
    this.preloadNext(next);
  }

  private async startSegment(index: number, run: number) {
    if (run !== this.run) return;
    if (index >= this.plan.length) {
      this.idle = true;
      this.onSegment(undefined);
      return;
    }
    const seg = this.plan[index];
    const url = this.url(seg);
    if (!seg.clip || !url) {
      this.showCard(seg, run, index + 1);
      return;
    }
    this.onSegment(seg);

    const standby = this.videos[1 - this.active];
    const ready =
      this.preloaded?.index === index ? this.preloaded.ready : this.load(standby, url, seg.clip.start);
    const ok = await ready;
    if (run !== this.run) return;
    if (!ok) {
      this.showCard({ ...seg, kind: "missing" }, run, index + 1);
      return;
    }

    standby.playbackRate = this.rate;
    try {
      await standby.play();
    } catch {
      if (run !== this.run) return;
      this.showCard({ ...seg, kind: "missing" }, run, index + 1);
      return;
    }
    if (run !== this.run) return;
    this.card.hidden = true;
    this.videos[this.active].classList.remove("active");
    this.videos[this.active].pause();
    standby.classList.add("active");
    this.active = 1 - this.active;
    this.preloadNext(index + 1);

    const watch = () => {
      if (run !== this.run) return;
      const end = seg.clip?.end ?? standby.duration;
      if (standby.ended || standby.currentTime >= end - END_EPSILON) {
        void this.startSegment(index + 1, run);
        return;
      }
      this.raf = requestAnimationFrame(watch);
    };
    this.raf = requestAnimationFrame(watch);
  }
}
