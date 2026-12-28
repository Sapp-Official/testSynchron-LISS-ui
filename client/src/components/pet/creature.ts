import { spinAt } from "../ambient/ringSpin";
import { homeFor, pickTrick, type Doing, type Trick } from "./brain";
import { drawPet, heart, REST, type Eyes, type Hat, type Look, type Mouth, type PetKind, type Pose, type Prop } from "./draw";
import { onAsked, petHears } from "./ears";

// These live in the newer app's ring module. Here the ring is the day ring in the Now dial, so they are kept small.
const beeAt: { now: { x: number; y: number } | null } = { now: null };
const scrubbedTo = () => null as number | null;
const subscribeScrub = (_tell: () => void) => () => {};

/**
 * The ring's pet, alive. It stands on the outside of the ring as if the ring were a small planet, walks round it, and jumps the gaps
 * between the arcs. It has a small canvas of its own that's moved about rather than one the size of the page, so it costs very little.
 *
 * Each frame it decides what it would like its pose to be, and the pose it has eases towards that. Everything interrupts cleanly
 * because nothing is ever set outright.
 */

const TAU = Math.PI * 2;
const TUBE = 0.144;
/** The canvas, in body radiuses. Room for a backflip and whatever's floating off the top of it. */
const ROOM = 11.6;
/** How far either side of an arc's middle it'll stand. Past this the end is too round. */
const FOOTING = 23;

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (from: number, to: number, x: number) => { const t = clamp((x - from) / (to - from)); return t * t * (3 - 2 * t); };
/** Up and back down again, between two times. */
const bump = (from: number, to: number, x: number) => Math.sin(clamp((x - from) / (to - from)) * Math.PI);
const mod = (a: number, n: number) => ((a % n) + n) % n;
const nearer = (angle: number) => angle - TAU * Math.round(angle / TAU);

type Bit = { kind: "heart" | "z" | "note" | "spark" | "puff" | "crumb" | "star" | "sweat" | "text" | "grain"; x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; colour: string; text?: string; fall?: number };
type Want = Pose & { eyes: Eyes; mouth: Mouth; prop: Prop | null; hat: Hat | null; pack: boolean; says?: string; used: number; lift: number; wag: number };

export type Creature = {
  update: (doing: Doing, kind: PetKind) => void;
  pat: () => void;
  destroy: () => void;
};

/** `host` is the ring's box and `spot` is the button that goes where the pet is. */
export const createCreature = (host: HTMLElement, spot: HTMLElement, first: { doing: Doing; kind: PetKind; hatch: boolean; still: boolean }): Creature => {
  const canvas = document.createElement("canvas");
  canvas.className = "pet__canvas";
  canvas.setAttribute("aria-hidden", "true");
  host.append(canvas);
  const ctx = canvas.getContext("2d")!;
  const root = document.documentElement;
  let look: Look = { kind: first.kind, paper: !root.classList.contains("dark") };
  let doing = first.doing;

  // ---- Its size and where it is
  let u = 14;
  let ring = 300;
  let floor = 76;
  let dpr = 1;
  const measure = () => {
    ring = host.offsetWidth || 300;
    floor = host.offsetHeight || 76;
    u = clamp(ring * 0.042, 12, 19);
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.style.width = canvas.style.height = `${ROOM * u}px`;
    canvas.width = canvas.height = Math.round(ROOM * u * dpr);
  };
  measure();
  const R = () => (ring / 2) / (1 + TUBE);
  /** Degrees round the ring for each body radius walked. */
  const degreesFor = (units: number) => ((units * u) / (R() * (1 + TUBE))) * (180 / Math.PI);

  let home = homeFor(null);
  let deg = home;
  let rot = 0;
  let x = 0;
  let y = 0;
  let go: { to: number; speed: number } | null = null;
  let jump: { from: number; to: number; t: number; length: number; height: number } | null = null;
  let held: { x: number; y: number; vx: number; vy: number } | null = null;
  /** Thrown, or dropped: it falls to the ring and rolls until it stops. */
  let loose: { speed: number; alt: number; fall: number; rolled: number } | null = null;
  let stride = 0;
  let facing = 0;

  const joinedAfter = (_slot: number) => true;
  /** The outside of the ring under it, which rounds off towards the end of each arc. */
  const surface = (d: number) => {
    const slot = Math.floor(d / 72);
    const from = d - (72 * slot + 36);
    if (from > 0 ? joinedAfter(slot) : joinedAfter(slot - 1)) return 1 + TUBE;
    return 1 + TUBE * Math.sqrt(1 - clamp((Math.abs(from) - 21) / 8.25) ** 2);
  };
  /** The nearest place it can stand. */
  const footing = (d: number) => {
    const slot = Math.floor(d / 72);
    const middle = 72 * slot + 36;
    const from = d - middle;
    if (Math.abs(from) <= FOOTING || (from > 0 ? joinedAfter(slot) : joinedAfter(slot - 1))) return d;
    return middle + Math.sign(from) * FOOTING;
  };
  /** The pet walks along a flat ledge (the shelf on Home) rather than round a ring. Degrees run left to right. */
  const trackWidth = () => Math.max(80, ring - 40);
  const point = (d: number, out: number) => ({
    x: ring / 2 + (d / 360) * trackWidth(),
    y: floor - 6 - (out - (1 + TUBE)) * 10 * u,
  });

  // ---- What it looks like
  const pose: Pose = { ...REST };
  let want: Want;
  let eyes: Eyes = "open";
  let mouth: Mouth = "smile";
  const worn = { prop: null as Prop | null, propIn: 0, propT: 0, hat: null as Hat | null, hatIn: 0, pack: 0, says: undefined as string | undefined, used: 0 };
  let squash = 0;
  let squashing = 0;
  let ear = 0;
  let earing = 0;
  let lift = 0;
  let size = first.hatch ? 0 : 1;
  let blink = 2;
  /** Shutting its eyes to open them as another sort. */
  let closing = 0;
  let bits: Bit[] = [];
  let flyer: { x: number; y: number } | null = null;

  const emit = (kind: Bit["kind"], more: Partial<Bit> = {}) => {
    if (bits.length < 60) bits.push({ kind, x: 0, y: -2.1, vx: 0, vy: -0.9, age: 0, life: 1.5, size: 0.3, colour: "#ec7f8f", ...more });
  };
  const burst = (many: number, kind: Bit["kind"], speed: number, more: Partial<Bit> = {}, colours = ["#f0bd4a", "#e8705c", "#6fb1e0", "#86b765"]) => {
    for (let i = 0; i < many; i++) {
      const a = (i / many) * TAU + Math.random() * 0.5;
      emit(kind, { x: Math.cos(a) * 0.6, y: -1 + Math.sin(a) * 0.6, vx: Math.cos(a) * speed * (0.6 + Math.random() * 0.6), vy: Math.sin(a) * speed * (0.6 + Math.random() * 0.6) - 0.6, life: 0.55 + Math.random() * 0.35, size: 0.09 + Math.random() * 0.07, colour: colours[i % colours.length], fall: 3, ...more });
    }
  };
  const thump = (by: number) => { squashing += by; };
  const dust = () => { for (const side of [-1, 1]) for (let i = 0; i < 3; i++) emit("puff", { x: side * 0.7, y: -0.1, vx: side * (1.1 + i * 0.7), vy: -0.35 - Math.random() * 0.5, life: 0.36 + i * 0.06, size: 0.13 + Math.random() * 0.07, colour: look.paper ? "#a89a82" : "#8f8778" }); };

  // ---- Tricks. `t` is seconds in, `k` is how far through. `w` is what it wants to look like.
  let trick: { name: Trick; t: number; length: number; dir: 1 | -1; from: number } | null = null;
  let recent: Trick[] = [];
  let before = 0;
  /** Once, as `t` goes past `when`. */
  const cue = (t: number, when: number, run: () => void) => { if (before < when && t >= when) run(); };
  const notes = (t: number, gap: number) => { if (Math.floor(before / gap) !== Math.floor(t / gap)) emit("note", { x: (Math.random() - 0.5) * 2, y: -2.4, vx: (Math.random() - 0.5) * 0.7, vy: -0.8, size: 0.34, life: 1.5, colour: ["#b79be8", "#6fb1e0", "#f0bd4a"][Math.floor(Math.random() * 3)] }); };
  const happy = (w: Want) => { w.eyes = "happy"; w.blush = 0.9; };

  const TRICKS: Record<Trick, { length: number; play: (w: Want, t: number, k: number, dir: 1 | -1, from: number) => boolean | void }> = {
    look: { length: 3, play: (w, t) => { const at = t < 0.9 ? -1 : t < 2 ? 1 : 0; w.lookX = at; w.turn = at * 0.55; w.lookY = -0.15; w.ears = at ? 0.7 : 0; } },
    hop: { length: 1.05, play: (w, t) => { w.lift = Math.abs(Math.sin(t * 6)) * 0.62; w.ears = 0.6; happy(w); if (Math.floor(before * 6 / Math.PI) !== Math.floor(t * 6 / Math.PI)) thump(4); } },
    wave: { length: 1.9, play: (w, t) => { w.pawR = 0.86 + Math.sin(t * 15) * 0.16; w.lean = 0.07; w.mouth = "open"; happy(w); w.ears = 0.4; } },
    yawn: { length: 2.3, play: (w, t) => { const y1 = bump(0.2, 2, t); w.gape = y1; w.eyes = "shut"; w.pawL = w.pawR = y1 * 0.7; w.squash = -y1 * 0.2; w.ears = -y1 * 0.4; w.prop = null; } },
    stretch: { length: 2.5, play: (w, t) => { const down = bump(0, 1.1, t); const up = bump(1, 2.4, t); w.squash = down * 0.42 - up * 0.42; w.pawL = w.pawR = up; w.eyes = "shut"; w.ears = up - down * 0.6; w.mouth = up > 0.3 ? "cat" : "flat"; w.prop = null; } },
    scratch: { length: 1.6, play: (w, t) => { const on = t < 1.35 ? 1 : 0; w.lean = 0.2 * on; w.footR = on * (1.5 + Math.sin(t * 40) * 0.5); w.eyes = on ? "shut" : "happy"; w.mouth = "cat"; w.ears = -0.3 * on; w.squash = 0.08 + Math.sin(t * 40) * 0.02; } },
    sneeze: { length: 2.3, play: (w, t) => {
      if (t < 0.95) { w.lean = -0.16; w.gape = 0.45 * smooth(0.2, 0.9, t); w.lids = 0.55; w.squash = -0.2; w.pawL = w.pawR = 0.3; }
      else if (t < 1.3) { w.eyes = "shut"; w.lean = 0.24; w.gape = 0.5; }
      else { w.eyes = "wide"; w.mouth = "o"; w.blush = 1; w.lookX = Math.sin(t * 7) * 0.7; }
      cue(t, 0.98, () => { thump(9); for (let i = 0; i < 12; i++) emit("grain", { x: 0.5, y: -0.9, vx: 2.4 + Math.random() * 3, vy: (Math.random() - 0.6) * 2.4, life: 0.4 + Math.random() * 0.3, size: 0.06 + Math.random() * 0.05, fall: 4 }); });
    } },
    tail: { length: 2.8, play: (w, t) => { if (t < 2) { w.turn = Math.sin(t * 10); w.lookX = Math.sin(t * 10) * 0.8; w.lookY = 0.4; w.lift = Math.abs(Math.sin(t * 10)) * 0.2; w.mouth = "open"; w.wag = 1; } else { w.eyes = "dizzy"; w.mouth = "o"; w.lean = Math.sin(t * 6) * 0.14; } } },
    roll: { length: 2.4, play: (w, t, _k, dir, from) => { const there = smooth(0, 1.05, t) - smooth(1.3, 2.35, t); pose.spin = there * TAU * dir; deg = from + degreesFor(there * TAU * 0.72) * dir; w.eyes = "happy"; w.mouth = "open"; w.curl = 0.4 * bump(0, 2.4, t); w.prop = null; } },
    dance: { length: 4.2, play: (w, t) => { const b = t * 6.6; w.lean = Math.sin(b / 2) * 0.17; w.pawL = clamp(Math.sin(b / 2)); w.pawR = clamp(-Math.sin(b / 2)); w.lift = Math.abs(Math.sin(b / 2)) * 0.24; w.squash = Math.cos(b) * 0.08; w.footL = clamp(Math.sin(b / 2)); w.footR = clamp(-Math.sin(b / 2)); w.wag = 1; happy(w); w.prop = null; notes(t, 0.55); } },
    juggle: { length: 4.4, play: (w, t) => { if (doing.prop !== "juggle") w.prop = t < 4 ? "juggle" : null; w.lookY = -0.9; w.lookX = Math.sin(t * 6) * 0.5; w.pawL = 0.35 + Math.sin(t * 9) * 0.25; w.pawR = 0.35 - Math.sin(t * 9) * 0.25; w.mouth = "cat"; } },
    bubble: { length: 3.7, play: (w, t) => { w.prop = t < 2.75 ? "bubble" : null; w.lookX = 0.5; w.lookY = -0.4; if (t < 2.6) { w.mouth = "o"; w.squash = Math.sin(t * 5) * 0.04; w.blush = 1; } else { w.eyes = "wide"; w.mouth = "open"; w.ears = 1; } cue(t, 2.75, () => { worn.propIn = 0; for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; emit("spark", { x: 1.37 + Math.cos(a) * 0.6, y: -1.6 + Math.sin(a) * 0.6, vx: Math.cos(a) * 1.6, vy: Math.sin(a) * 1.6, life: 0.35, size: 0.07, colour: "#a6d6f0" }); } }); } },
    kick: { length: 4.4, play: (w, t) => { w.sit = 1; w.footL = 0.5 + Math.sin(t * 5) * 0.5; w.footR = 0.5 - Math.sin(t * 5) * 0.5; w.lean = Math.sin(t * 2.5) * 0.05; } },
    handstand: { length: 3.4, play: (w, t) => { const up = smooth(0, 0.6, t) - smooth(2.8, 3.35, t); pose.spin = up * Math.PI; w.lift = up * (look.kind === "bunny" ? 1.05 : look.kind === "sprout" ? 0.8 : 0.4); w.lean = up * Math.sin(t * 5) * 0.08; w.footL = up * Math.sin(t * 6) * 0.8; w.footR = -up * Math.sin(t * 6) * 0.8; w.pawL = w.pawR = up; w.eyes = up > 0.9 ? "happy" : "open"; w.mouth = "cat"; w.prop = null; w.hat = null; } },
    nap: { length: 9, play: (w, t) => { w.curl = 1; w.eyes = "shut"; w.mouth = "flat"; w.ears = -0.7; w.prop = null; if (t > 1.2 && Math.floor(before / 1.9) !== Math.floor(t / 1.9)) snore(); } },
    stroll: { length: 9, play: (w, t, _k, dir) => { cue(t, 0.01, () => { go = { to: footing(home + dir * (10 + Math.random() * 12)), speed: 15 }; }); w.mouth = "smile"; return t > 0.5 && !go && !jump && t > 2.4; } },
    lap: { length: 26, play: (w, t, _k, dir) => { cue(t, 0.01, () => { go = { to: deg + dir * 360, speed: 46 }; }); w.mouth = "open"; if (t > 0.5 && !go && !jump) { deg -= dir * 360; return true; } } },
    hiccup: { length: 2.8, play: (w, t) => { w.eyes = "wide"; w.mouth = "o"; w.blush = 1; for (const at of [0.35, 1.2, 1.9]) { w.lift += bump(at, at + 0.26, t) * 0.38; cue(t, at, () => { thump(-6); emit("text", { text: "hic", y: -2.7, size: 0.5, life: 0.7, vy: -0.6, colour: look.paper ? "#56524d" : "#ada69a" }); }); } } },
    think: { length: 3.3, play: (w, t) => { w.pawR = t < 2.2 ? 0.42 : 0.95; w.lookY = -0.8; w.lookX = t < 2.2 ? 0.6 : 0; w.lean = t < 2.2 ? 0.06 : 0; w.mouth = t < 2.2 ? "flat" : "open"; if (t >= 2.2) { w.eyes = "wide"; w.ears = 1; } cue(t, 0.5, () => emit("text", { text: "?", y: -2.7, size: 0.85, life: 1.5, vy: -0.25, colour: "#b79be8" })); cue(t, 2.2, () => { thump(-5); emit("text", { text: "!", y: -2.7, size: 0.9, life: 0.9, vy: -0.35, colour: "#f0bd4a" }); }); } },
    bow: { length: 1.7, play: (w, t) => { const b = bump(0.1, 1.5, t); w.lean = b * 0.5; w.pawR = b * 0.2; w.hold = b * 0.6; w.eyes = "happy"; w.squash = b * 0.12; w.prop = null; } },
    rope: { length: 4.6, play: (w, t) => { w.prop = t < 4.2 ? "rope" : null; const a = worn.propT * 7.6; if (worn.prop === "rope") w.lift = Math.max(0, Math.sin(a + 0.25)) * 0.62; w.pawL = w.pawR = 0.18; w.mouth = "open"; w.eyes = "happy"; } },
    hoop: { length: 4.4, play: (w, t) => { w.prop = t < 4 ? "hoop" : null; w.lean = Math.sin(t * 7 + 0.7) * 0.1; w.pawL = w.pawR = 0.85; w.squash = Math.sin(t * 14) * 0.03; happy(w); } },
    ball: { length: 4.6, play: (w, t) => { w.prop = t < 4.2 ? "ball" : null; w.turn = 0.7; w.lookX = 0.8; w.lookY = 0.5 - Math.abs(Math.sin(worn.propT * 4.2)) * 1; w.pawR = 0.2 + Math.abs(Math.sin(worn.propT * 4.2)) * 0.3; w.mouth = "cat"; } },
    butterfly: { length: 6, play: (w, t) => {
      const gone = smooth(4.4, 6, t);
      flyer = { x: Math.sin(t * 1.7) * 1.9 + gone * 4, y: -3.1 + Math.sin(t * 3.1) * 0.6 + (1 - smooth(0, 1, t)) * -2.2 - gone * 2.6 };
      w.lookX = clamp(flyer.x / 2, -1, 1); w.turn = w.lookX * 0.5; w.lookY = -0.9; w.ears = 0.8; w.mouth = "open"; w.prop = null;
      if (t > 3 && t < 4.4) { w.lift = Math.abs(Math.sin((t - 3) * 4.5)) * 0.8; w.pawL = w.pawR = 1; }
      if (t > 4.6) { w.pawR = 0.85 + Math.sin(t * 14) * 0.15; w.eyes = "happy"; }
    } },
    cartwheel: { length: 1.15, play: (w, t, k, dir, from) => { pose.spin = smooth(0, 1, k) * TAU * dir; w.lift = Math.sin(k * Math.PI) * 0.75; deg = from + dir * degreesFor(smooth(0, 1, k) * 2.6); w.pawL = w.pawR = 1; happy(w); w.prop = null; cue(t, 1.05, () => { thump(6); dust(); }); } },
    peek: { length: 3.6, play: (w, t) => { const under = smooth(0, 0.45, t) - smooth(2.7, 2.95, t); w.lift = -under * 1.18; w.lookX = t < 1.4 ? -1 : t < 2.3 ? 1 : 0; w.eyes = "wide"; w.ears = 0.6; w.prop = null; cue(t, 2.8, () => { thump(-10); burst(8, "spark", 2); }); if (t > 2.8) { happy(w); w.pawL = w.pawR = 1; w.lift = bump(2.8, 3.3, t) * 0.7; } } },
    sing: { length: 3.8, play: (w, t) => { w.eyes = "happy"; w.gape = 0.3 + Math.abs(Math.sin(t * 5)) * 0.55; w.lean = Math.sin(t * 2.6) * 0.1; w.pawL = 0.3; w.pawR = 0.3; w.prop = null; notes(t, 0.42); } },
    stargaze: { length: 5.5, play: (w, t) => { w.sit = 1; w.lean = -0.14; w.lookY = -1; w.lookX = 0.3; w.eyes = t > 3 && t < 4.2 ? "wide" : "open"; cue(t, 0.4, () => { for (let i = 0; i < 5; i++) emit("star", { x: -2.4 + i * 1.2, y: -3.6 - ((i * 7) % 3) * 0.5, vx: 0, vy: 0, life: 4.6 - i * 0.2, size: 0.13 + (i % 2) * 0.06, colour: look.paper ? "#b57b08" : "#ffe9a8" }); }); cue(t, 3, () => emit("star", { x: 2.6, y: -4.6, vx: -5.5, vy: 1.8, life: 0.65, size: 0.2, colour: look.paper ? "#b57b08" : "#fff6d8" })); } },
    flop: { length: 4.4, play: (w, t, _k, dir) => { const down = smooth(0, 0.35, t) - smooth(3.6, 4.2, t); pose.spin = down * 1.45 * dir; w.lift = -down * 0.02; w.eyes = t > 0.4 && t < 3.4 ? "happy" : "open"; w.footL = down * (0.5 + Math.sin(t * 6) * 0.6); w.footR = down * (0.5 - Math.sin(t * 6) * 0.6); w.prop = null; w.hat = null; cue(t, 0.33, () => { thump(5); dust(); }); } },

    pat: { length: 1.15, play: (w, t) => { happy(w); w.blush = 1; w.squash = 0.12; w.ears = -0.25; w.mouth = "cat"; w.wag = 1; cue(t, 0.05, () => { thump(5); emit("heart", { x: 0.2, y: -2.3, vx: 0.25, vy: -1.1, size: 0.44, life: 1.25 }); }); } },
    giggle: { length: 1.25, play: (w, t) => { happy(w); w.blush = 1; w.mouth = "open"; w.lean = Math.sin(t * 26) * 0.07 * (1 - t / 1.25); w.squash = 0.1 + Math.sin(t * 26) * 0.05; w.pawL = w.pawR = 0.3; } },
    purr: { length: Infinity, play: (w, t) => { happy(w); w.blush = 1; w.squash = 0.14 + Math.sin(t * 34) * 0.012; w.lean = Math.sin(t * 2.2) * 0.07; w.ears = -0.35; w.mouth = "cat"; w.wag = 1; w.prop = null; if (Math.floor(before / 0.75) !== Math.floor(t / 0.75)) emit("heart", { x: (Math.random() - 0.5) * 1.8, y: -2.2, vx: (Math.random() - 0.5) * 0.5, vy: -1, size: 0.3 + Math.random() * 0.18, life: 1.4 }); } },
    flip: { length: 0.95, play: (w, t, k, dir) => { pose.spin = -smooth(0.05, 0.95, k) * TAU * dir; w.lift = Math.sin(k * Math.PI) * 2.1; w.squash = -0.12; w.pawL = w.pawR = 0.9; w.eyes = "happy"; w.mouth = "open"; w.prop = null; cue(t, 0.9, () => { thump(9); dust(); }); } },
    dizzy: { length: 2.6, play: (w, t) => { w.eyes = "dizzy"; w.mouth = "o"; w.lean = Math.sin(t * 5) * 0.2 * (1 - t / 3); w.ears = -0.5; if (Math.floor(before / 0.5) !== Math.floor(t / 0.5)) emit("star", { x: Math.sin(t * 5) * 1.1, y: -2.35, vx: Math.cos(t * 5) * 1.2, vy: -0.15, size: 0.19, life: 0.8, colour: "#f0bd4a" }); } },
    startle: { length: 0.85, play: (w, t) => { w.lift = bump(0, 0.42, t) * 0.75; w.eyes = "wide"; w.mouth = "o"; w.ears = 1; w.pawL = w.pawR = 0.5; cue(t, 0.02, () => { thump(-7); emit("text", { text: "!", y: -2.9, size: 0.85, life: 0.7, vy: -0.3, colour: "#f0bd4a" }); }); cue(t, 0.42, () => thump(5)); } },
    cheer: { length: 2, play: (w, t) => { w.lift = Math.abs(Math.sin(t * 5.2)) * 0.95; w.pawL = w.pawR = 1; w.mouth = "open"; happy(w); w.ears = 1; w.prop = null; for (const at of [0.25, 0.85, 1.45]) cue(t, at, () => burst(7, "spark", 2.3)); if (Math.floor(before * 5.2 / Math.PI) !== Math.floor(t * 5.2 / Math.PI)) thump(5); } },
    cling: { length: Infinity, play: (w, t) => { w.squash = 0.32; w.eyes = t < 0.4 ? "wide" : "shut"; w.mouth = "flat"; w.ears = -0.9; w.pawL = w.pawR = 0; w.lean = -Math.sign(spinAt().speed || -1) * 0.2; w.prop = null; } },
    grumble: { length: 1.9, play: (w, t) => { w.curl = 0.8; w.eyes = t < 1.3 ? "open" : "shut"; w.lids = 0.5; w.lookY = -0.5; w.mouth = "flat"; w.ears = -0.4; cue(t, 0.1, () => { thump(3); emit("text", { text: "zz?", y: -2, size: 0.5, life: 1.1, vy: -0.4, colour: "#b79be8" }); }); } },
    squint: { length: 2.6, play: (w, t) => { if (look.paper) { w.hat = t > 0.35 && t < 2.3 ? "sunglasses" : (doing.hat ?? null); w.lids = t < 0.5 ? 0.7 : 0; w.pawR = t < 0.5 ? 0.7 : 0; w.mouth = "cat"; } else { w.eyes = "wide"; w.lookX = Math.sin(t * 4) * 0.8; w.ears = 0.8; } } },
    hatch: { length: 3.4, play: (w, t) => {
      if (t < 1.25 && Math.random() < 0.75) { const a = Math.random() * TAU; const far = 2.6 + Math.random() * 1.8; const c = look.paper ? "#5d5044" : "#efe4d0"; emit("grain", { x: Math.cos(a) * far, y: -1 + Math.sin(a) * far, vx: -Math.cos(a) * far * 2, vy: -Math.sin(a) * far * 2, life: 0.48, size: 0.07 + Math.random() * 0.05, colour: Math.random() < 0.25 ? "#f0bd4a" : c }); }
      size = t < 1.2 ? smooth(0.35, 1.2, t) * 0.42 : 1;
      w.curl = t < 1.2 ? 1 : 0; w.eyes = t < 1.7 ? "shut" : t < 2.2 ? "wide" : "happy";
      cue(t, 1.2, () => { squash = 0.5; thump(-14); burst(16, "spark", 3.4); dust(); });
      if (t > 1.2 && t < 1.8) w.lift = bump(1.2, 1.75, t) * 0.8;
      if (t > 2.1) { w.pawR = 0.86 + Math.sin(t * 15) * 0.16; w.mouth = "open"; }
    } },
    pi: { length: 3, play: (w, t) => { w.prop = "pie"; w.hold = 1; w.hat = "glasses"; w.lookY = t < 1.6 ? -0.8 : 0.4; happy(w); w.lift = Math.abs(Math.sin(t * 5)) * 0.15; } },
    land: { length: 0.8, play: (w, t) => { w.lean = Math.sin(t * 34) * 0.12 * (1 - t / 0.8); w.eyes = "shut"; w.ears = -0.3; } },
    puff: { length: 1.2, play: (w, t) => { w.squash = -0.12 * bump(0, 1, t); w.eyes = "happy"; w.mouth = "cat"; w.pawL = w.pawR = bump(0, 0.8, t) * 0.5; } },
  };
  const snore = () => emit("z", { x: 0.7, y: -1.5, vx: 0.45, vy: -0.75, size: 0.42, life: 2.4, colour: look.paper ? "#7d6fb0" : "#b79be8" });

  const start = (name: Trick) => {
    if (jump) { deg = jump.to; jump = null; }
    go = null;
    // The ones that go somewhere go towards the middle of the arc, where there's room.
    const middle = 72 * Math.floor(deg / 72) + 36;
    const dir = name === "roll" || name === "cartwheel" ? (deg > middle ? -1 : 1) : Math.random() < 0.5 ? 1 : -1;
    trick = { name, t: 0, length: TRICKS[name].length, dir, from: deg };
    before = 0;
    flyer = null;
  };
  const stopTrick = () => { trick = null; flyer = null; pose.spin = nearer(pose.spin); };

  // ---- What it does the rest of the time
  let since = 0;
  let wait = first.still ? Infinity : 2.5;
  let awakeUntil = 0;
  const clock = () => performance.now() / 1000;
  const sleeping = () => doing.id === "asleep" && clock() > awakeUntil;

  const settle = (w: Want, t: number) => {
    w.prop = doing.prop ?? null;
    w.hat = doing.hat ?? null;
    w.pack = doing.pack ?? false;
    w.says = doing.speech;
    if (sleeping()) {
      w.curl = 1; w.eyes = "shut"; w.mouth = "flat"; w.ears = -0.7; w.squash = Math.sin(t * 1.35) * 0.07; w.wag = 0;
      if (Math.floor(before / 2.7) !== Math.floor(t / 2.7)) snore();
      return;
    }
    if (doing.id === "asleep") { w.hat = doing.hat ?? null; w.lids = 0.4; w.sit = 1; return; }
    w.squash += Math.sin(t * 2.4) * 0.022;
    switch (doing.id) {
      case "waking": w.lids = 0.3; w.gape = 0.25; w.pawR = 0.28; w.hold = 0; break;
      case "ready": w.footR = Math.max(0, Math.sin(t * 3)) * 0.3; w.ears = 0.3; break;
      case "nearly": w.lookY = 0.9; w.ears = 0.8; w.footR = Math.max(0, Math.sin(t * 9)) * 0.7; w.mouth = "flat"; break;
      case "resting": w.sit = 1; w.lean = Math.sin(t * 2.6) * 0.09; w.eyes = "happy"; if (Math.floor(before / 2.2) !== Math.floor(t / 2.2)) notes(t, 0.01); break;
      case "moving": w.lookX = 0.6; w.turn = 0.4; w.footL = Math.max(0, Math.sin(t * 7)) * 0.4; w.footR = Math.max(0, -Math.sin(t * 7)) * 0.4; break;
      case "party": case "playing": w.ears = 0.2; w.wag = 0.6; break;
      case "evening": w.sit = 1; w.hold = 0.6; w.lookY = -0.3; break;
      case "lazing": w.sit = 1; w.lean = -0.2; w.footR = Math.max(0, Math.sin(t * 2)) * 0.5; w.mouth = "cat"; break;
      case "eating": case "holiday": case "hive": {
        // One bite at a time, a look at what's left, and then a satisfied sort of pause before the next one.
        const bite = t % 2.1;
        const meal = (t % 17) / 14;
        w.sit = 1; w.hold = 1; w.used = clamp(meal);
        if (doing.id === "hive") w.used = 0;
        const biting = meal < 1 && bite < 0.4;
        w.lookY = biting ? 0.2 : 0.3;
        if (biting) { w.gape = bump(0, 0.4, bite) * 0.8; w.lean = 0.07; } else if (bite < 1.6 && meal < 1) { w.squash += Math.sin(t * 17) * 0.028; w.mouth = "cat"; }
        if (meal >= 1 && doing.id !== "hive") { w.prop = null; happy(w); w.hold = 0.7; w.mouth = "cat"; }
        if (Math.floor((before + 1.75) / 2.1) !== Math.floor((t + 1.75) / 2.1) && meal < 1 && doing.prop !== "juice") for (let i = 0; i < 3; i++) emit("crumb", { x: (Math.random() - 0.5) * 0.6, y: -0.75, vx: (Math.random() - 0.5) * 1.4, vy: -0.4, life: 0.5, size: 0.055, fall: 5, colour: doing.id === "hive" ? "#f0bd4a" : "#e2c48e" });
        break;
      }
      case "studying": {
        if (doing.prop === "ball") { w.turn = 0.7; w.lookX = 0.8; w.lookY = 0.6 - Math.abs(Math.sin(worn.propT * 4.2)); w.pawR = 0.2 + Math.abs(Math.sin(worn.propT * 4.2)) * 0.3; break; }
        w.sit = 1;
        if (doing.prop === "juggle") { w.eyes = "happy"; w.lean = Math.sin(t * 3) * 0.1; w.prop = null; if (Math.floor(before / 1.7) !== Math.floor(t / 1.7)) notes(t, 0.01); break; }
        if (doing.prop === "bubble-talk") { w.gape = Math.max(0, Math.sin(t * 7)) * (t % 4 < 2 ? 0.5 : 0); w.pawR = t % 4 < 2 ? 0.5 : 0; if (t % 4 > 2.6) w.prop = null; break; }
        if (doing.prop === "blocks") { w.turn = 0.4; w.lookX = 0.8; w.lookY = 0.3; w.pawR = 0.25 + Math.max(0, Math.sin(t * 2.6)) * 0.4; break; }
        w.hold = 1;
        w.lookY = doing.prop === "camera" ? -0.1 : 0.75;
        w.lookX = doing.prop === "book" ? Math.sin(t * 1.6) * 0.5 : doing.prop === "pencil" ? 0.2 : 0;
        if (doing.prop === "coins") { w.hold = 0.4; w.lookY = Math.sin(t * 5.2) * 0.6; }
        break;
      }
    }
  };

  /** The same, without anything that happens now and then. */
  const settled = () => { before = since; settle(want, since); };

  // ---- Getting about
  const walk = (dt: number) => {
    if (jump) {
      jump.t += dt;
      const k = Math.min(1, jump.t / jump.length);
      deg = mix(jump.from, jump.to, k);
      if (k >= 1) { jump = null; thump(7); dust(); }
      return;
    }
    if (!go) { stride = 0; return; }
    const left = go.to - deg;
    const dir = Math.sign(left) || 1;
    facing = dir;
    if (Math.abs(left) < 0.5) { deg = go.to; go = null; return; }
    const slot = Math.floor(deg / 72);
    const middle = 72 * slot + 36;
    const gap = dir > 0 ? !joinedAfter(slot) : !joinedAfter(slot - 1);
    const past = (deg - middle) * dir;
    if (gap && past >= FOOTING - 0.4 && (go.to - middle) * dir > FOOTING + 1) {
      const to = middle + dir * (72 - FOOTING);
      jump = { from: deg, to, t: 0, length: 0.4 + Math.abs(to - deg) * 0.0052, height: 1.55 };
      thump(-6);
      return;
    }
    const speed = Math.min(go.speed, Math.abs(left) * 5 + 5);
    deg += dir * speed * dt;
    stride += (speed * dt) / degreesFor(1);
  };

  // ---- What people do to it
  let press: { x: number; y: number; at: number; moved: boolean; timer?: ReturnType<typeof setTimeout>; trail: { x: number; y: number; t: number }[] } | null = null;
  let taps = 0;
  let tapped = 0;
  const pointer = { x: 0, y: 0, at: -1e9 };
  const local = (event: PointerEvent) => { const box = host.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
  const buzz = (ms: number) => { if ("vibrate" in navigator) navigator.vibrate(ms); };

  const tap = () => {
    const now = clock();
    taps = now - tapped < 2.4 ? taps + 1 : 1;
    tapped = now;
    buzz(6);
    if (sleeping()) {
      if (taps < 3) return start("grumble");
      awakeUntil = now + 24;
      return start("stretch");
    }
    if (taps === 1) return start("pat");
    if (taps === 2) return start("giggle");
    if (taps === 3) return start("flip");
    if (taps >= 9) { taps = 0; return start("dizzy"); }
    const next = pickTrick(["giggle", "flip", "cartwheel", "tail", "hop", "pat", "cheer"], recent.slice(-2));
    if (next) { recent = [...recent, next].slice(-6); start(next); }
  };
  const down = (event: PointerEvent) => {
    if (event.button) return;
    event.stopPropagation();
    event.preventDefault();
    try { spot.setPointerCapture(event.pointerId); } catch { /* It's already gone. */ }
    const at = local(event);
    press = { ...at, at: performance.now(), moved: false, trail: [{ ...at, t: performance.now() }] };
    press.timer = setTimeout(() => { if (press && !press.moved) { if (sleeping()) awakeUntil = 0; start(sleeping() ? "grumble" : "purr"); buzz(10); } }, 380);
    run();
  };
  const move = (event: PointerEvent) => {
    if (!press) return;
    const at = local(event);
    const now = performance.now();
    press.trail = [...press.trail.filter((p) => now - p.t < 90), { ...at, t: now }];
    if (!press.moved && Math.hypot(at.x - press.x, at.y - press.y) < 8) return;
    if (!press.moved) {
      press.moved = true;
      clearTimeout(press.timer);
      stopTrick();
      go = jump = loose = null;
      if (doing.id === "asleep") awakeUntil = clock() + 20;
      held = { x: at.x, y: at.y, vx: 0, vy: 0 };
      spot.dataset.held = "";
      buzz(8);
    }
    held = { ...held!, x: at.x, y: at.y };
  };
  const up = (event: PointerEvent) => {
    if (!press) return;
    const { moved, trail, timer } = press;
    clearTimeout(timer);
    press = null;
    if (!moved) {
      if (trick?.name === "purr") { stopTrick(); start("puff"); } else if (event.type === "pointerup") tap();
      return;
    }
    delete spot.dataset.held;
    const [a, b] = [trail[0], trail[trail.length - 1]];
    const seconds = Math.max(0.016, (b.t - a.t) / 1000);
    const stale = performance.now() - b.t > 80;
    const [vx, vy] = stale ? [0, 0] : [(b.x - a.x) / seconds, (b.y - a.y) / seconds];
    held = null;
    // Dropped: it falls back to the shelf where it was let go of, and slides along it.
    deg = nearestTo(((x - ring / 2) / trackWidth()) * 360);
    loose = { alt: Math.max(0, floor - 6 - y) / u, fall: clamp(vy / u, -30, 26), speed: clamp(vx * (360 / trackWidth()), -620, 620), rolled: 0 };
    if (loose.alt < 0) loose.fall = Math.max(loose.fall, 9);
  };
  /** The same place on the ring, counted the way that's closest to home, so it never goes the long way round. */
  const nearestTo = (d: number) => d + 360 * Math.round((home - d) / 360);
  const onPointer = (event: PointerEvent) => { const at = local(event); Object.assign(pointer, at, { at: performance.now() }); };

  if (!first.still) {
    spot.addEventListener("pointerdown", down);
    spot.addEventListener("pointermove", move);
    spot.addEventListener("pointerup", up);
    spot.addEventListener("pointercancel", up);
    window.addEventListener("pointermove", onPointer, { passive: true });
  }

  const fall = (dt: number) => {
    if (!loose) return;
    const inside = loose.alt < 0;
    loose.fall -= inside ? 0 : 40 * dt;
    loose.alt += loose.fall * dt;
    if (inside && loose.alt >= 0) loose.fall = 5;
    if (!inside && loose.alt <= 0) {
      loose.alt = 0;
      const hard = -loose.fall;
      if (hard > 3) { thump(Math.min(13, hard * 0.7)); dust(); }
      loose.fall = hard > 5 ? hard * 0.34 : 0;
    }
    const ground = loose.alt <= 0.02;
    loose.speed *= Math.exp(-dt * (ground ? 1.5 : 0.25));
    const by = loose.speed * dt;
    deg += by;
    const turned = by / degreesFor(1);
    pose.spin += turned * (Math.abs(loose.speed) > 40 ? 1 : 0);
    loose.rolled += Math.abs(turned);
    if (ground && Math.abs(loose.speed) < 30 && loose.fall < 1) {
      const { rolled } = loose;
      loose = null;
      pose.spin = nearer(pose.spin);
      deg = nearestTo(deg);
      if (footing(deg) !== deg) { const to = footing(deg); jump = { from: deg, to, t: 0, length: 0.26, height: 0.5 }; }
      start(rolled > 9 ? "dizzy" : rolled > 2 ? "land" : "puff");
    }
  };

  // ---- Things it notices
  let wasSpinning = false;
  const chasing = false;
  const stops = first.still ? [] : [
    petHears((news) => { if (!held && !loose && !sleeping()) start(news === "done" ? "cheer" : "startle"); run(); }),
  ];
  const nearestHome = (h: number) => h + 360 * Math.round((deg - h) / 360);
  if (!first.still) onAsked<Trick>((name) => { if (!held && !loose) { recent = [...recent, name].slice(-6); start(name); wait = 6; run(); } });
  const themed = new MutationObserver(() => {
    const paper = !root.classList.contains("dark");
    if (paper === look.paper) return;
    look = { ...look, paper };
    if (first.still) return still();
    if (!sleeping() && !held && !loose && !trick) start("squint");
    run();
  });
  themed.observe(root, { attributes: true, attributeFilter: ["class"] });

  // ---- One frame
  let last = performance.now();
  let drawn = 0;
  let raf = 0;
  let seen = true;
  let time = 0;

  const think = (dt: number) => {
    want = { ...REST, eyes: "open", mouth: "smile", prop: null, hat: null, pack: false, used: 0, lift: 0, wag: 0.25 };
    const spin = spinAt();
    const knob = null;
    home = nearestHome(homeFor(knob, nearer((home * Math.PI) / 180)));

    if (spin.active && !held && !loose) { if (trick?.name !== "cling") start("cling"); }
    else if (wasSpinning && trick?.name === "cling") start("dizzy");
    wasSpinning = spin.active;

    if (held) {
      settled();
      const t = time;
      Object.assign(want, { prop: null, sit: 0, curl: 0, eyes: Math.abs(held.vx) + Math.abs(held.vy) > 340 ? "wide" : "open", mouth: "open", pawL: 0.75 + Math.sin(t * 9) * 0.12, pawR: 0.75 - Math.sin(t * 9) * 0.12, squash: -0.16, footL: Math.sin(t * 8) * 0.8, footR: -Math.sin(t * 8) * 0.8, ears: 0.2, says: undefined, lift: 0, lids: 0, lean: 0 });
      return;
    }
    if (loose) { settled(); Object.assign(want, { prop: null, sit: 0, curl: 0.35, eyes: "wide", mouth: "open", ears: -0.4, lift: 0, lids: 0 }); return; }

    if (trick) {
      settled();
      Object.assign(want, { sit: 0, curl: 0, hold: 0, lean: 0, lids: 0, gape: 0, footL: 0, footR: 0, eyes: "open", mouth: "smile", lookX: 0, lookY: 0, turn: 0, pawL: 0, pawR: 0, lift: 0, says: undefined });
      if (want.prop === "bubble-talk") want.prop = null;
      const { play } = TRICKS[trick.name];
      before = trick.t;
      trick.t += dt;
      const over = play(want, trick.t, clamp(trick.t / trick.length), trick.dir, trick.from);
      if (over || trick.t >= trick.length) { size = 1; stopTrick(); since = Math.floor(since / 17) * 17; wait = doing.every[0] + Math.random() * (doing.every[1] - doing.every[0]); }
      return;
    }

    if (chasing && knob !== null) {
      // Someone's dragging the ring, so it runs along behind.
      const at = nearestHome(knob);
      const to = footing(at + (deg < at ? -15 : 15));
      if (Math.abs(to - deg) > 1) go = { to, speed: 170 };
      settled();
      Object.assign(want, { prop: null, sit: 0, curl: 0, hold: 0, says: undefined, mouth: "open", eyes: "open", lean: 0, lids: 0, ears: -0.3 });
      return;
    }
    if (!go && !jump && Math.abs(home - deg) > 1.2) go = { to: home, speed: Math.abs(home - deg) > 80 ? 62 : 24 };
    before = since;
    since += dt;
    settle(want, since);
    if (go || jump) { Object.assign(want, { sit: 0, curl: 0, hold: 0, lean: 0, footL: 0, footR: 0 }); if (doing.prop && doing.id !== "waking") want.prop = null; }
    else if (!sleeping()) {
      // Watching whatever's moving: the bee first, and then you.
      const bee = beeAt.now;
      const at = bee ?? (performance.now() - pointer.at < 2200 && Math.hypot(pointer.x - x, pointer.y - y) < u * 20 ? pointer : null);
      if (at && doing.id !== "studying" && doing.id !== "eating") {
        const [dx, dy] = [at.x - x, at.y - (y - u)];
        const far = Math.hypot(dx, dy) || 1;
        want.lookX = clamp((dx * Math.cos(-rot) - dy * Math.sin(-rot)) / Math.max(far, u * 2), -1, 1);
        want.lookY = clamp((dx * Math.sin(-rot) + dy * Math.cos(-rot)) / Math.max(far, u * 2), -1, 1);
        want.turn = want.lookX * 0.4;
        if (bee && far < u * 4.5 && !jump) { want.lift = Math.abs(Math.sin(time * 6)) * 0.7; want.pawL = want.pawR = 1; want.prop = null; }
      }
      wait -= dt;
      if (wait <= 0) {
        const next = pickTrick(doing.tricks, recent);
        wait = 8;
        if (next) { recent = [...recent, next].slice(-6); start(next); }
      }
    }
  };

  const ease = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));
  const FAST: Partial<Record<keyof Pose, number>> = { lids: 30, gape: 22, footL: 26, footR: 26, pawL: 18, pawR: 18, curl: 8, sit: 9, lookX: 11, lookY: 11, turn: 11 };

  const step = (dt: number) => {
    time += dt;
    walk(dt);
    fall(dt);
    think(dt);
    const w = want;

    // Walking is a row of small hops. It leans into it when it's in a hurry.
    if (go && !jump) {
      const quick = go.speed > 40;
      const phase = stride * (quick ? 1.5 : 2.1);
      w.lift += Math.abs(Math.sin(phase)) * (look.kind === "bunny" ? 0.4 : 0.2) * (quick ? 1.3 : 1);
      w.footL = Math.sin(phase * 2) * 0.7;
      w.footR = -w.footL;
      w.turn = facing * 0.75;
      w.lookX = facing * 0.7;
      w.lean = facing * (quick ? 0.15 : 0.05);
    }
    let alt = 0;
    if (jump) {
      const k = clamp(jump.t / jump.length);
      alt = 4 * jump.height * k * (1 - k);
      w.squash = -0.2; w.pawL = w.pawR = 0.9; w.turn = Math.sign(jump.to - jump.from) * 0.7; w.eyes = "open"; w.mouth = "open"; w.sit = w.curl = w.hold = 0; w.prop = null;
    }
    if (loose) alt = loose.alt;

    // Ease everything towards what it wants.
    for (const key of Object.keys(REST) as (keyof Pose)[]) {
      if (key === "spin" || key === "squash") continue;
      pose[key] = ease(pose[key], w[key], FAST[key] ?? 13, dt);
    }
    if (!trick && !loose) pose.spin = ease(pose.spin, 0, 12, dt);
    squashing += ((w.squash - squash) * 330 - squashing * 19) * Math.min(dt, 0.03);
    squash = clamp(squash + squashing * Math.min(dt, 0.03), -0.55, 0.75);
    pose.squash = squash;
    lift = ease(lift, w.lift, 32, dt);

    // Blinks. Changing its eyes for another sort goes through one, so they never pop.
    blink -= dt;
    if (blink < 0) blink = 1.8 + Math.random() * 3.6;
    const seeing = (e: Eyes) => e === "open" || e === "wide";
    if (w.eyes !== eyes) {
      closing += dt / 0.07;
      if (closing >= 1 || !seeing(eyes)) { eyes = w.eyes; if (seeing(eyes)) pose.lids = 0.9; }
      else pose.lids = Math.max(pose.lids, closing);
    } else {
      closing = 0;
      if (blink < 0.1 && eyes === "open") pose.lids = Math.max(pose.lids, 0.95);
    }
    mouth = w.mouth;

    // Putting things down before picking others up.
    const swap = <K extends "prop" | "hat">(what: K, goal: (typeof worn)[K]) => {
      const amount = what === "prop" ? "propIn" : "hatIn";
      if (worn[what] !== goal) { worn[amount] -= dt * 7; if (worn[amount] <= 0) { worn[what] = goal; worn[amount] = 0; if (what === "prop") worn.propT = 0; } } else if (goal) worn[amount] = Math.min(1, worn[amount] + dt * 5.5);
    };
    swap("prop", w.prop);
    swap("hat", w.hat);
    worn.propT += dt;
    worn.pack = clamp(worn.pack + (w.pack ? dt : -dt) * 5);
    worn.used = w.used;
    if (w.says) worn.says = w.says;

    // Where it is
    const [wasX, wasY] = [x, y];
    let goal: number;
    if (held) {
      const [tx, ty] = [held.x, held.y + u * 1.2];
      x = ease(x, tx, 26, dt);
      y = ease(y, ty, 26, dt);
      held.vx = (x - wasX) / Math.max(dt, 0.008);
      held.vy = (y - wasY) / Math.max(dt, 0.008);
      goal = clamp(-held.vx / 1400, -0.7, 0.7);
    } else {
      const out = jump ? mix(surface(jump.from), surface(jump.to), clamp(jump.t / jump.length)) : loose ? surface(footing(deg)) : surface(deg);
      const at = point(deg, out);
      const above = point(deg, out + 0.1);
      const [nx, ny] = [above.x - at.x, above.y - at.y];
      const long = Math.hypot(nx, ny) || 1;
      goal = Math.atan2(nx, -ny);
      x = at.x + (nx / long) * alt * u;
      y = at.y + (ny / long) * alt * u;
    }
    rot += nearer(goal - rot) * (1 - Math.exp(-(held ? 14 : loose ? 16 : 40) * dt));

    // Its ears and tail follow along behind.
    const sideways = clamp(((x - wasX) * Math.cos(rot) + (y - wasY) * Math.sin(rot)) / Math.max(dt, 0.008) / u, -14, 14);
    earing += ((-sideways * 0.055 - pose.lean * 0.6 - ear) * 190 - earing * 11) * Math.min(dt, 0.03);
    ear = clamp(ear + earing * Math.min(dt, 0.03), -1.1, 1.1);

    bits = bits.filter((b) => (b.age += dt) < b.life);
    for (const b of bits) { b.x += b.vx * dt; b.y += b.vy * dt; if (b.fall) b.vy += b.fall * dt; }
  };

  const drawBits = () => {
    for (const b of bits) {
      const k = b.age / b.life;
      ctx.save();
      ctx.translate(b.x * u, b.y * u);
      ctx.globalAlpha = (b.kind === "star" ? Math.sin(k * Math.PI) : Math.min(1, k * 8) * (1 - smooth(0.55, 1, k))) * size;
      ctx.scale(u, u);
      ctx.fillStyle = ctx.strokeStyle = b.colour;
      ctx.lineCap = ctx.lineJoin = "round";
      if (b.kind === "heart") { ctx.rotate(Math.sin(b.age * 4 + b.vx * 9) * 0.2); heart(ctx, b.size * mix(0.5, 1, smooth(0, 0.2, k))); }
      else if (b.kind === "z") { const s = b.size * mix(0.6, 1.1, k); ctx.rotate(-0.1); ctx.lineWidth = 0.09; ctx.beginPath(); ctx.moveTo(-s / 2, -s / 2); ctx.lineTo(s / 2, -s / 2); ctx.lineTo(-s / 2, s / 2); ctx.lineTo(s / 2, s / 2); ctx.stroke(); }
      else if (b.kind === "note") { ctx.rotate(Math.sin(b.age * 5) * 0.25); ctx.beginPath(); ctx.ellipse(0, 0, b.size * 0.42, b.size * 0.31, -0.3, 0, TAU); ctx.fill(); ctx.lineWidth = 0.08; ctx.beginPath(); ctx.moveTo(b.size * 0.36, 0); ctx.lineTo(b.size * 0.36, -b.size * 1.35); ctx.quadraticCurveTo(b.size * 0.95, -b.size * 1.05, b.size * 0.8, -b.size * 0.6); ctx.stroke(); }
      else if (b.kind === "star") { const s = b.size; ctx.beginPath(); for (let i = 0; i < 8; i++) { const r = i % 2 ? s * 0.38 : s; ctx.lineTo(Math.sin((i / 8) * TAU) * r, -Math.cos((i / 8) * TAU) * r); } ctx.fill(); }
      else if (b.kind === "text") { ctx.rotate(-rot); ctx.font = `700 ${b.size}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.fillText(b.text ?? "", 0, 0); }
      else { ctx.beginPath(); ctx.arc(0, 0, b.size * (b.kind === "puff" ? 1 + k : 1), 0, TAU); ctx.fill(); }
      ctx.restore();
    }
    if (flyer) {
      const flap = Math.abs(Math.sin(time * 15));
      ctx.save();
      ctx.translate(flyer.x * u, flyer.y * u);
      ctx.scale(u, u);
      ctx.rotate(0.2);
      ctx.fillStyle = "#b79be8";
      for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(side * 0.19 * (0.3 + flap * 0.7), -0.08, 0.2 * (0.25 + flap * 0.75), 0.21, side * 0.5, 0, TAU); ctx.fill(); ctx.beginPath(); ctx.ellipse(side * 0.14 * (0.3 + flap * 0.7), 0.14, 0.13 * (0.25 + flap * 0.75), 0.13, 0, 0, TAU); ctx.fill(); }
      ctx.fillStyle = look.paper ? "#4a4058" : "#f4ebda";
      ctx.beginPath(); ctx.ellipse(0, 0, 0.045, 0.2, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
  };

  const draw = () => {
    const half = (ROOM * u) / 2;
    canvas.style.transform = `translate(${(x - half).toFixed(2)}px, ${(y - half).toFixed(2)}px)`;
    const reach = u * (1 + Math.max(-0.4, lift));
    spot.style.transform = `translate(${(x + Math.sin(rot) * reach).toFixed(1)}px, ${(y - Math.cos(rot) * reach).toFixed(1)}px)`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, ROOM * u, ROOM * u);
    ctx.translate(half, half);
    ctx.rotate(rot);
    ctx.save();
    // Ducking down behind the ring.
    if (lift < -0.02 && !held) { ctx.beginPath(); ctx.rect(-half, -half * 2, half * 2, half * 2 + 0.12 * u); ctx.clip(); }
    ctx.translate(0, -lift * u);
    if (size > 0.01) {
      ctx.scale(size, size);
      drawPet(ctx, u, pose, look, { eyes, mouth }, worn, { t: time, ears: ear, tail: Math.sin(time * (3 + want.wag * 9)) * (0.12 + want.wag * 0.45) });
    }
    ctx.restore();
    drawBits();
  };

  const loop = (now: number) => {
    raf = 0;
    if (!seen || document.hidden) return;
    raf = requestAnimationFrame(loop);
    // Breathing and reading don't need every frame. Anything that goes anywhere does.
    const calm = !trick && !go && !jump && !held && !loose && !bits.length && !chasing;
    if (calm && now - drawn < 31) return;
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = drawn = now;
    step(dt);
    draw();
  };
  const run = () => {
    if (raf || first.still || !seen || document.hidden) return;
    last = performance.now();
    raf = requestAnimationFrame(loop);
  };
  /** One picture of it, for anyone who's asked for less movement. */
  const still = () => {
    for (let i = 0; i < 60; i++) step(0.05);
    bits = [];
    draw();
  };

  const onVisible = () => run();
  const resized = new ResizeObserver(() => { measure(); if (first.still) still(); else { step(0); draw(); } });
  const watched = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; run(); });
  resized.observe(host);
  watched.observe(host);
  document.addEventListener("visibilitychange", onVisible);

  if (first.hatch && !first.still) start("hatch");
  step(0);
  // It's already standing there when it's first seen.
  rot = 0;
  if (first.still) still();
  else {
    if (!first.hatch) for (let i = 0; i < 30; i++) step(0.033);
    draw();
    run();
  }

  return {
    update: (next, kind) => {
      const was = doing;
      doing = next;
      if (kind !== look.kind) look = { ...look, kind };
      if (first.still) return still();
      if (was.id !== next.id && !held && !loose && trick?.name !== "cling") {
        since = 0;
        wait = 1.5 + Math.random() * 2;
        if (next.id === "party") start("cheer");
        else if (next.id === "asleep") start("yawn");
        else if (was.id === "asleep") start("stretch");
        else if (was.id === "studying" || was.id === "nearly" || was.id === "moving") start("startle");
      }
      run();
    },
    pat: tap,
    destroy: () => {
      cancelAnimationFrame(raf);
      raf = 0;
      seen = false;
      clearTimeout(press?.timer);
      stops.forEach((s) => s());
      onAsked(null);
      themed.disconnect();
      resized.disconnect();
      watched.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pointermove", onPointer);
      spot.removeEventListener("pointerdown", down);
      spot.removeEventListener("pointermove", move);
      spot.removeEventListener("pointerup", up);
      spot.removeEventListener("pointercancel", up);
      canvas.remove();
    },
  };
};
