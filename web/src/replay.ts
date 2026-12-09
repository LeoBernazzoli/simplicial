// Replay (#284): what a finished run looked like at any time, and moving a playhead through it.
//
// The samples are already in the trace store (traces.ts): replay reads them at t instead of at
// their end. Station changes arrive as scene.patch messages; this keeps them with the run clock,
// so the scene can be put back at t too. Records let a run be saved and opened again later.

import type { Entity, EntityPatch } from "./protocol.ts";
import type { Channel, TraceStore } from "./traces.ts";

/** The playhead: where a replay is and whether it runs (how fast: `Playback`). */
export type ReplayState = {
  active: boolean;
  playing: boolean;
  /** Sim time, in the run's clock. */
  time: number;
  /** The run's span (the trace store's). */
  from: number;
  to: number;
};

/** How a replay plays, as the user picked it: kept when a replay ends, so the next one plays the same. */
export type Playback = {
  /** Sim seconds per wall second. */
  speed: number;
  /** At the end, play on from the start. */
  loop: boolean;
};

/** The speeds a replay goes at (times real time), as the run notch offers for a run's pacing. */
export const REPLAY_SPEEDS = [0.1, 0.5, 1, 2, 10] as const;

/** One frame of station changes, at the run clock when it arrived. */
export type EntityFrame = { t: number; entities: EntityPatch[] };

/** The Station's history a run keeps at most (#289): this many frames or about this many bytes, whichever comes first. */
export const MAX_FRAMES = 20000;
export const MAX_BYTES = 64 * 1024 * 1024;
/** A keyframe (the whole scene) every this many frames: the scene at any time costs at most this many patches. */
export const KEY_EVERY = 256;

export type ReplayBudget = { maxFrames?: number; maxBytes?: number; keyEvery?: number };

/** About how many bytes a value takes in memory: what the budget counts (a number 8, a string 2 a character, a field 16). */
export function sizeOf(v: unknown): number {
  if (typeof v === "string") return 16 + 2 * v.length;
  if (ArrayBuffer.isView(v)) return 16 + v.byteLength;
  if (Array.isArray(v)) {
    let n = 16;
    for (const x of v) n += sizeOf(x);
    return n;
  }
  if (v && typeof v === "object") {
    let n = 32;
    for (const [, x] of Object.entries(v)) n += 16 + sizeOf(x);
    return n;
  }
  return 8;
}

/** A patch's entities with `later`'s on top, field by field by id (later fields win): the frame both together make. */
function merged(entities: EntityPatch[], later: EntityPatch[]): EntityPatch[] {
  const out = [...entities];
  const at = new Map(out.map((p, i) => [p.id, i]));
  for (const p of later) {
    const i = at.get(p.id);
    if (i === undefined) {
      at.set(p.id, out.length);
      out.push(p);
    } else out[i] = { ...out[i], ...p };
  }
  return out;
}

/** A frame's entities applied to a scene (in place): a known entity takes its fields, a whole new one joins. */
function apply(out: Record<string, Entity>, entities: EntityPatch[]): void {
  for (const p of entities) {
    const before = out[p.id];
    if (before) out[p.id] = { ...before, ...p };
    else if (p.shape && p.pos) out[p.id] = p as Entity;
  }
}

/**
 * Station history for a run (#284): the scene as it was when the run started, then each patch at
 * the time it arrived. `entitiesAt` rebuilds the scene at any point, so scrubbing moves the
 * Station back as well as the scopes.
 *
 * It has a budget (#289): past `maxFrames` frames or about `maxBytes`, it merges each pair of neighbouring frames into
 * the later one (the first frame and the last stay) and from then on keeps one frame in two of what comes, doubling each
 * time, so a long run keeps its whole span evenly, as a Scope's TraceBuffer does. Merging is exact at each kept time:
 * only the moves in between go. A keyframe every `keyEvery` frames keeps `entitiesAt` short wherever the playhead is.
 */
export class ReplayStore {
  base: Record<string, Entity> = {};
  frames: EntityFrame[] = [];
  /** About the bytes the frames take (`sizeOf`). */
  bytes = 0;
  /** It keeps 1 frame in this many: 1 until the history fills its budget. */
  thinned = 1;
  readonly maxFrames: number;
  readonly maxBytes: number;
  readonly keyEvery: number;
  /** Each frame's `sizeOf`. */
  private sizes: number[] = [];
  /** Frames merged into the last one since it was opened: a new one opens once it holds `thinned`. */
  private open = 0;
  /** keys[k] (k ≥ 1): the scene before frames[k * keyEvery]. */
  private keys: Record<string, Entity>[] = [];

  constructor(budget: ReplayBudget = {}) {
    this.maxFrames = Math.max(3, budget.maxFrames ?? MAX_FRAMES);
    this.maxBytes = budget.maxBytes ?? MAX_BYTES;
    this.keyEvery = Math.max(1, budget.keyEvery ?? KEY_EVERY);
  }

  /** A new run starts from the scene on screen now. */
  reset(base: Record<string, Entity> = {}): void {
    this.base = { ...base };
    this.frames = [];
    this.sizes = [];
    this.keys = [];
    this.bytes = 0;
    this.thinned = 1;
    this.open = 0;
  }

  clear(): void {
    this.reset();
  }

  /** A scene.patch during a run: its entities at the run clock (`t`). */
  add(t: number, entities: EntityPatch[]): void {
    if (!entities.length || !Number.isFinite(t)) return;
    // Patches are sent in clock order; a late batch still goes after what it follows.
    const n = this.frames.length;
    const last = this.frames[n - 1];
    if (last && (last.t === t || (n > 1 && this.open < this.thinned))) {
      // the same time, or thinned and the last frame still open: it takes this patch too, at the later time
      this.frames[n - 1] = { t: Math.max(last.t, t), entities: merged(last.entities, entities) };
      this.resize(n - 1);
      this.open++;
    } else {
      this.frames.push({ t, entities: [...entities] });
      this.sizes.push(0);
      this.resize(n);
      this.open = 1;
      if (n > 0 && n % this.keyEvery === 0) this.keys[n / this.keyEvery] = this.sceneAfter(n - 1);
    }
    while (this.frames.length > this.maxFrames || (this.bytes > this.maxBytes && this.frames.length > 2)) this.thin();
  }

  /** The scene at `t`: the run's base, with every patch up to t applied. */
  entitiesAt(t: number): Record<string, Entity> {
    return this.sceneAfter(this.lastAt(t));
  }

  /** Whether this run moved the station at all: without a patch, replaying the scene is pointless. */
  get moved(): boolean {
    return this.frames.length > 0;
  }

  /** The index of the last frame at or before `t` (the frames are in clock order); -1 before the first. */
  private lastAt(t: number): number {
    let lo = 0;
    let hi = this.frames.length - 1;
    if (hi < 0 || !(this.frames[0].t <= t)) return -1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.frames[mid].t <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** The scene with frames 0 to `j` applied, from the keyframe before them. */
  private sceneAfter(j: number): Record<string, Entity> {
    const k = Math.min(Math.floor((j + 1) / this.keyEvery), this.keys.length - 1);
    const from = k >= 1 && this.keys[k] ? k * this.keyEvery : 0;
    const out: Record<string, Entity> = { ...(from ? this.keys[k] : this.base) };
    for (let i = from; i <= j; i++) apply(out, this.frames[i].entities);
    return out;
  }

  private resize(i: number): void {
    const size = 24 + sizeOf(this.frames[i].entities);
    this.bytes += size - this.sizes[i];
    this.sizes[i] = size;
  }

  /** Merge each pair of neighbouring frames into the later one, past the first; the last stays as it is. */
  private thin(): void {
    const frames = this.frames;
    const out: EntityFrame[] = [frames[0]];
    for (let i = 1; i < frames.length; i += 2)
      out.push(
        i + 1 < frames.length
          ? { t: frames[i + 1].t, entities: merged(frames[i].entities, frames[i + 1].entities) }
          : frames[i],
      );
    this.frames = out;
    this.thinned *= 2;
    this.open = this.thinned;
    this.sizes = out.map(() => 0);
    this.bytes = 0;
    out.forEach((_, i) => this.resize(i));
    // the keyframes again, in one pass
    this.keys = [];
    const scene: Record<string, Entity> = { ...this.base };
    for (let i = 0; i < out.length; i++) {
      if (i > 0 && i % this.keyEvery === 0) this.keys[i / this.keyEvery] = { ...scene };
      apply(scene, out[i].entities);
    }
  }

  /** The span the Station's history covers (#289): from the run's start (its base, at 0) to its last change; null when it never moved. */
  span(): [number, number] | null {
    if (!this.frames.length) return null;
    return [Math.min(0, this.frames[0].t), this.frames[this.frames.length - 1].t];
  }

  /** The spacing of the Station's changes: the middle of the gaps between its last frames; undefined with fewer than two. */
  step(): number | undefined {
    const gaps: number[] = [];
    for (let i = Math.max(1, this.frames.length - 200); i < this.frames.length; i++) {
      const d = this.frames[i].t - this.frames[i - 1].t;
      if (d > 0 && Number.isFinite(d)) gaps.push(d);
    }
    if (!gaps.length) return undefined;
    gaps.sort((a, b) => a - b);
    return gaps[Math.floor(gaps.length / 2)];
  }
}

/** What the notch's ⋯ says once the Station's history thinned (#289): how much of the run it keeps; nothing before. */
export function thinNote(thinned: number, span: [number, number] | null, frames: number): string | undefined {
  if (thinned <= 1 || !span || frames < 2) return undefined;
  const length = span[1] - span[0];
  return `The Station's replay keeps 1 frame in ${thinned} of this run (${+length.toFixed(1)} s): a frame each ${(length / frames).toFixed(2)} s.`;
}

/**
 * A run's timeline (#289): the span its monitors sampled and its Station moved, together. A flow with no Scope whose
 * Station moved replays too; null when the run neither plotted nor moved anything.
 */
export function runSpan(traces: TraceStore, scene: ReplayStore): [number, number] | null {
  const a = traces.span();
  const b = scene.span();
  if (!a || !b) return a ?? b;
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
}

/** A scalar or vector value as a wire probe or readout writes it. */
export function formatProbe(v: number | number[] | unknown): string {
  const one = (x: number) =>
    Number.isFinite(x)
      ? Math.abs(x) >= 1e4 || (x !== 0 && Math.abs(x) < 1e-3)
        ? x.toExponential(2)
        : x.toFixed(3)
      : "–";
  if (typeof v === "number") return one(v);
  if (Array.isArray(v)) return `[${v.map((x) => (typeof x === "number" ? one(x) : String(x))).join(", ")}]`;
  return v === undefined ? "" : String(v);
}

/** A `signal` sample as a record keeps it (protocol shape, `type` implied): a number, text or a vector. */
export type RecordSignal = {
  node: string;
  port?: string;
  t: number;
  v: number | string | number[];
  components?: { id: string; unit?: string }[];
};

/** A channel as a record keeps it: lossless, including a vector's component names. */
export type RecordChannel = { node: string; id: string; label: string; unit?: string; t: number[]; v: number[] };

/** One saved replay (see the `record.json` proposal in #277; replay needs signals, the Station's moves, or both). */
export type ReplayRecord = {
  paperboat: number;
  engine?: string;
  run?: { id?: string; status?: string; started?: number };
  /** Channels from a Paperboat replay export. */
  channels?: RecordChannel[];
  /** Signals from another writer (a run record): each may carry its own `type`. */
  signals?: RecordSignal[];
  /** The station at the run start, and its changes over the run. */
  scene?: {
    base?: Record<string, Entity>;
    frames?: EntityFrame[] /** It kept 1 frame in this many (#289). */;
    thinned?: number;
  };
};

/** A named error for a record that cannot be replayed (as #277 asks: a missing or invalid record fails by name). */
export class RecordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecordError";
  }
}

/** Every channel of every monitor, as a record keeps them. */
export function channelsOf(traces: TraceStore): RecordChannel[] {
  const out: RecordChannel[] = [];
  for (const node of traces.nodes())
    for (const c of traces.channels(node) as readonly Channel[])
      out.push({
        node,
        id: c.id,
        label: c.label,
        ...(c.unit ? { unit: c.unit } : {}),
        t: Array.from(c.buf.times),
        v: Array.from(c.buf.values),
      });
  return out;
}

/** A run's samples and station history as one JSON record. */
export function recordOf(
  engine: string,
  id: string | undefined,
  status: string | undefined,
  started: number | undefined,
  traces: TraceStore,
  scene: ReplayStore,
): ReplayRecord {
  return {
    paperboat: 0,
    ...(engine ? { engine } : {}),
    run: { ...(id ? { id } : {}), ...(status ? { status } : {}), ...(started ? { started } : {}) },
    channels: channelsOf(traces),
    ...(scene.moved || Object.keys(scene.base).length ? { scene: { base: scene.base, frames: scene.frames } } : {}),
  };
}

const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isSignalValue = (x: unknown): x is number | string | number[] =>
  isNumber(x) || typeof x === "string" || (Array.isArray(x) && x.every(isNumber));

/** Parse a record file, with a named error for what makes it unreplayable. */
export function parseRecord(text: string): ReplayRecord {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new RecordError("the record is not JSON");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new RecordError("the record is not an object");
  const r = raw as Record<string, unknown>;
  if (r.paperboat !== undefined && r.paperboat !== 0)
    throw new RecordError(`unknown record version ${String(r.paperboat)}`);

  const record: ReplayRecord = { paperboat: 0, ...(typeof r.engine === "string" ? { engine: r.engine } : {}) };
  if (r.run && typeof r.run === "object") {
    const run = r.run as Record<string, unknown>;
    record.run = {
      ...(typeof run.id === "string" ? { id: run.id } : {}),
      ...(typeof run.status === "string" ? { status: run.status } : {}),
      ...(isNumber(run.started) ? { started: run.started } : {}),
    };
  }

  if (Array.isArray(r.channels)) {
    record.channels = r.channels.map((item, i) => {
      const c = item as Record<string, unknown>;
      if (!c || typeof c !== "object" || typeof c.node !== "string" || typeof c.id !== "string")
        throw new RecordError(`channel ${i + 1} has no node and id`);
      if (!Array.isArray(c.t) || !Array.isArray(c.v) || c.t.length !== c.v.length)
        throw new RecordError(`channel ${c.node}.${c.id} has no matching t and v`);
      const t = c.t.filter(isNumber);
      const v = c.v.filter(isNumber);
      if (t.length !== c.t.length || v.length !== c.v.length)
        throw new RecordError(`channel ${c.node}.${c.id} has a non-numeric sample`);
      return {
        node: c.node,
        id: c.id,
        label: typeof c.label === "string" ? c.label : c.id,
        ...(typeof c.unit === "string" ? { unit: c.unit } : {}),
        t,
        v,
      };
    });
  }

  if (Array.isArray(r.signals)) {
    record.signals = r.signals.map((item, i) => {
      const s = item as Record<string, unknown>;
      if (!s || typeof s !== "object" || typeof s.node !== "string" || !isNumber(s.t) || !isSignalValue(s.v))
        throw new RecordError(`signal ${i + 1} is not a signal sample`);
      return {
        node: s.node,
        ...(typeof s.port === "string" ? { port: s.port } : {}),
        t: s.t,
        v: s.v,
        ...(Array.isArray(s.components)
          ? {
              components: s.components.map((c: unknown, index: number) => {
                const one = (c && typeof c === "object" ? c : {}) as { id?: unknown; unit?: unknown };
                return {
                  id: typeof one.id === "string" ? one.id : String(index),
                  ...(typeof one.unit === "string" ? { unit: one.unit } : {}),
                };
              }),
            }
          : {}),
      };
    });
  }

  if (r.scene && typeof r.scene === "object") {
    const scene = r.scene as Record<string, unknown>;
    const base =
      scene.base && typeof scene.base === "object" && !Array.isArray(scene.base)
        ? (scene.base as Record<string, Entity>)
        : {};
    const frames: EntityFrame[] = [];
    if (Array.isArray(scene.frames))
      for (const [i, item] of scene.frames.entries()) {
        const f = item as Record<string, unknown>;
        if (!f || !isNumber(f.t) || !Array.isArray(f.entities))
          throw new RecordError(`scene frame ${i + 1} has no t and entities`);
        frames.push({ t: f.t, entities: f.entities as EntityPatch[] });
      }
    const thinned =
      Number.isInteger(scene.thinned) && (scene.thinned as number) > 1 ? (scene.thinned as number) : undefined;
    record.scene = {
      ...(Object.keys(base).length ? { base } : {}),
      ...(frames.length ? { frames } : {}),
      ...(thinned ? { thinned } : {}),
    };
  }
  // A flow with no Scope records only its Station's moves (#289): either is something to replay.
  if (!record.channels?.length && !record.signals?.length && !record.scene?.frames?.length)
    throw new RecordError("the record has no signals and no Station moves: nothing to replay");
  return record;
}
