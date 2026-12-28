/**
 * What the ring's pet looks like: a ball of grains, like the ring's own, with a face. Everything is in body radiuses from between its
 * feet, with up being negative, so it's the same creature at any size. Nothing here moves by itself; `creature.ts` decides the pose.
 */

export type PetKind = "bunny" | "cat" | "bear" | "sprout";
export type Eyes = "open" | "happy" | "shut" | "dizzy" | "wide" | "wink";
export type Mouth = "smile" | "cat" | "open" | "o" | "flat";
export type Prop =
  | "book" | "pencil" | "flask" | "brush" | "globe" | "scroll" | "yarn" | "laptop" | "bowl" | "camera" | "blocks" | "mask" | "coins" | "bubble-talk"
  | "sandwich" | "apple" | "juice" | "honey" | "pie" | "iceblock" | "toothbrush" | "bubble" | "rope" | "hoop" | "juggle" | "ball" | "lantern";
export type Hat = "beret" | "headband" | "headphones" | "chef" | "glasses" | "sunglasses" | "santa" | "nightcap" | "beanie" | "party" | "hardhat";

export type Pose = {
  /** Above 0 is flat and wide, below is tall and thin. */
  squash: number;
  /** Leaning over from the feet, and turning right over about the middle, in radians. */
  lean: number;
  spin: number;
  /** Which way it's facing, from -1 to 1, and where it's looking. */
  turn: number;
  lookX: number;
  lookY: number;
  lids: number;
  /** How far its mouth is open. */
  gape: number;
  /** From 0, by its sides, to 1, in the air. */
  pawL: number;
  pawR: number;
  /** Both paws in front, holding something. */
  hold: number;
  /** From -1, drooping, to 1, pricked up. */
  ears: number;
  blush: number;
  /** Sitting with its feet out, and curled right up. */
  sit: number;
  curl: number;
  /** Where each foot is: forward and up. */
  footL: number;
  footR: number;
};
export const REST: Pose = { squash: 0, lean: 0, spin: 0, turn: 0, lookX: 0, lookY: 0, lids: 0, gape: 0, pawL: 0, pawR: 0, hold: 0, ears: 0, blush: 0.35, sit: 0, curl: 0, footL: 0, footR: 0 };

export type Worn = { prop: Prop | null; propIn: number; hat: Hat | null; hatIn: number; pack: number; /** What a speech bubble says. */ says?: string; /** How far through it is, for things that get used up. */ used?: number; /** Seconds it's had it for. */ propT?: number };
export type Look = { kind: PetKind; paper: boolean };

const TAU = Math.PI * 2;
const C = { red: "#e8705c", gold: "#f0bd4a", green: "#86b765", blue: "#6fb1e0", purple: "#b79be8", pink: "#ec9ab8", cream: "#fff6e4", ink: "#2a2420", wood: "#b98552", grey: "#a7a29b", white: "#fffdf8" };

type Coat = { light: string; base: string; deep: string; eye: string; glint: string; pink: string };
const COATS: Record<PetKind, { dark: Omit<Coat, "eye" | "glint" | "pink">; paper: Omit<Coat, "eye" | "glint" | "pink"> }> = {
  bunny: { dark: { light: "#fffaf0", base: "#efe4d0", deep: "#c9bba3" }, paper: { light: "#7c6c5b", base: "#5d5044", deep: "#463b31" } },
  cat: { dark: { light: "#e9e5ef", base: "#cfcad8", deep: "#a49eb1" }, paper: { light: "#6b6779", base: "#4e4a5b", deep: "#393644" } },
  bear: { dark: { light: "#f0cda2", base: "#d9ab78", deep: "#ae8052" }, paper: { light: "#946a45", base: "#744e2f", deep: "#573820" } },
  sprout: { dark: { light: "#e3f0c9", base: "#c6dba0", deep: "#98b26f" }, paper: { light: "#728a50", base: "#546b36", deep: "#3d5026" } },
};
export const coatOf = ({ kind, paper }: Look): Coat => ({
  ...COATS[kind][paper ? "paper" : "dark"],
  ...(paper ? { eye: "#fffaf0", glint: "#ffffff00", pink: "#f0937c" } : { eye: "#1d1815", glint: "#ffffff", pink: "#ef9181" }),
});

/** The grains it's made of: a packed ball, and a fluffy edge. The same ones every time, so it never shimmers. */
const FLUFF = (() => {
  let seed = 41;
  const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const inside = Array.from({ length: 118 }, (_, i) => { const r = Math.sqrt((i + 0.5) / 118) * 0.94; const a = i * 2.39996; return { x: Math.cos(a) * r, y: Math.sin(a) * r, s: 0.052 + random() * 0.04 }; });
  const edge = Array.from({ length: 62 }, (_, i) => { const a = (i / 62) * TAU + random() * 0.08; const r = 0.93 + random() * 0.085; return { x: Math.cos(a) * r, y: Math.sin(a) * r, s: 0.05 + random() * 0.035 }; });
  // None underneath, where its feet are.
  return [...inside, ...edge].filter((g) => g.y < 0.95).map((g) => ({ ...g, tone: -g.x * 0.42 - g.y * 0.72 + (random() - 0.5) * 0.5 }));
})();

type Ctx = CanvasRenderingContext2D;
const dot = (c: Ctx, x: number, y: number, r: number) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
const oval = (c: Ctx, x: number, y: number, rx: number, ry: number, turn = 0) => { c.beginPath(); c.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), turn, 0, TAU); c.fill(); };
const line = (c: Ctx, width: number, ...points: [number, number][]) => { c.lineWidth = width; c.beginPath(); points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); };
const box = (c: Ctx, x: number, y: number, w: number, h: number, r = 0.05) => { c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); };
const shape = (c: Ctx, ...points: [number, number][]) => { c.beginPath(); points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fill(); };

export const heart = (c: Ctx, size: number) => {
  c.beginPath();
  c.moveTo(0, size * 0.42);
  c.bezierCurveTo(-size * 0.95, -size * 0.18, -size * 0.45, -size * 0.8, 0, -size * 0.3);
  c.bezierCurveTo(size * 0.45, -size * 0.8, size * 0.95, -size * 0.18, 0, size * 0.42);
  c.fill();
};

// ---- Ears and tails ----------------------------------------------------------------------------------------------------------

const drawTail = (c: Ctx, kind: PetKind, coat: Coat, pose: Pose, swing: number, cy: number) => {
  const side = pose.turn > 0.05 ? -1 : 1;
  c.fillStyle = c.strokeStyle = coat.deep;
  if (kind === "cat") {
    c.lineWidth = 0.24;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(side * 0.6, cy + 0.5);
    const lift = 0.7 + swing * 0.5 - pose.curl * 0.9;
    c.bezierCurveTo(side * 1.35, cy + 0.6, side * (1.5 + swing * 0.4), cy + 0.1 - lift * 0.4, side * (1.2 + swing * 0.5), cy - lift);
    c.stroke();
  } else if (kind !== "sprout") {
    c.fillStyle = kind === "bunny" ? coat.light : coat.base;
    dot(c, side * (0.93 + swing * 0.05), cy + 0.42, kind === "bunny" ? 0.3 : 0.2);
  }
};

const drawEars = (c: Ctx, kind: PetKind, coat: Coat, pose: Pose, swing: number, sx: number, top: number) => {
  const droop = -Math.min(0, pose.ears) + pose.curl * 0.8;
  const perk = Math.max(0, pose.ears);
  for (const side of [-1, 1]) {
    c.save();
    c.fillStyle = coat.base;
    if (kind === "bunny") {
      c.translate(side * 0.36 * sx + pose.turn * 0.1, top + 0.22);
      c.rotate(side * (0.16 + droop * 1.5 - perk * 0.1) + swing * (side > 0 ? 1 : 0.8));
      oval(c, 0, -0.66, 0.235, 0.74 + perk * 0.08);
      c.fillStyle = coat.pink;
      c.globalAlpha *= 0.75;
      oval(c, 0, -0.62, 0.105, 0.5);
    } else if (kind === "cat") {
      c.translate(side * 0.56 * sx + pose.turn * 0.1, top + 0.34);
      c.rotate(side * (0.28 + droop * 0.75 - perk * 0.12) + swing * 0.45);
      c.lineJoin = "round";
      c.strokeStyle = coat.base;
      c.lineWidth = 0.14;
      const ear = () => { c.beginPath(); c.moveTo(-0.27, 0.04); c.lineTo(0, -0.58 - perk * 0.06); c.lineTo(0.27, 0.04); c.closePath(); };
      ear(); c.fill(); c.stroke();
      c.fillStyle = coat.pink;
      c.globalAlpha *= 0.75;
      c.scale(0.55, 0.62);
      ear(); c.fill();
    } else if (kind === "bear") {
      c.translate(side * 0.64 * sx + pose.turn * 0.1, top + 0.24 + droop * 0.12);
      c.rotate(swing * 0.4);
      dot(c, 0, -0.04 - perk * 0.05, 0.33);
      c.fillStyle = coat.pink;
      c.globalAlpha *= 0.75;
      dot(c, 0, 0, 0.17);
    } else if (side > 0) {
      // Two leaves on a stalk, instead of ears.
      c.translate(pose.turn * 0.08, top + 0.1);
      c.rotate(swing * 1.1 + droop * 0.8);
      c.strokeStyle = c.fillStyle = "#6fa548";
      c.lineCap = "round";
      c.lineWidth = 0.11;
      c.beginPath(); c.moveTo(0, 0.05); c.quadraticCurveTo(0.03, -0.25, 0, -0.5); c.stroke();
      for (const leaf of [-1, 1]) { c.save(); c.translate(0, -0.48); c.rotate(leaf * (0.95 - perk * 0.35 + droop * 0.5)); c.fillStyle = leaf < 0 ? "#83bb58" : "#6fa548"; oval(c, 0, -0.3, 0.17, 0.33); c.restore(); }
    }
    c.restore();
  }
};

// ---- Its face ------------------------------------------------------------------------------------------------------------------

const drawFace = (c: Ctx, coat: Coat, pose: Pose, eyes: Eyes, mouth: Mouth, t: number, cy: number, sx: number) => {
  const fx = pose.turn * 0.27 + pose.lookX * 0.09;
  const fy = cy - 0.12 + pose.lookY * 0.08 + pose.curl * 0.16;
  const apart = 0.36 * sx;
  c.lineCap = c.lineJoin = "round";
  c.fillStyle = coat.pink;
  c.save();
  c.globalAlpha *= 0.28 + pose.blush * 0.6;
  for (const side of [-1, 1]) oval(c, fx + side * (apart + 0.24), fy + 0.25, 0.155, 0.1);
  c.restore();

  c.fillStyle = c.strokeStyle = coat.eye;
  for (const side of [-1, 1]) {
    const x = fx + side * apart;
    const how: Eyes = eyes === "wink" ? (side > 0 ? "happy" : "open") : eyes;
    if (how === "happy" || how === "shut" || pose.lids > 0.86) {
      c.lineWidth = 0.082;
      c.beginPath();
      if (how === "happy") c.arc(x, fy + 0.06, 0.135, Math.PI * 1.12, Math.PI * 1.88);
      else c.arc(x, fy - 0.05, 0.135, Math.PI * 0.14, Math.PI * 0.86);
      c.stroke();
    } else if (how === "dizzy") {
      c.lineWidth = 0.055;
      c.beginPath();
      for (let i = 0; i <= 22; i++) { const a = i * 0.52 + t * 7 * side; const r = 0.012 + i * 0.0078; c.lineTo(x + Math.cos(a) * r, fy + Math.sin(a) * r); }
      c.stroke();
    } else {
      const big = how === "wide" ? 1.22 : 1;
      oval(c, x + pose.lookX * 0.045, fy + pose.lookY * 0.045, 0.122 * big, Math.max(0.02, 0.172 * big * (1 - pose.lids)));
      if (pose.lids < 0.5) {
        c.save();
        c.fillStyle = coat.glint;
        dot(c, x + pose.lookX * 0.045 + 0.042, fy + pose.lookY * 0.045 - 0.068 * big, 0.044 * big);
        c.restore();
      }
    }
  }

  const [mx, my] = [fx + pose.lookX * 0.02, fy + 0.235];
  c.lineWidth = 0.062;
  if (pose.gape > 0.06 || mouth === "open") {
    const open = Math.max(pose.gape, mouth === "open" ? 0.45 : 0);
    c.fillStyle = "#5c2a26";
    oval(c, mx, my + open * 0.07, 0.085 + open * 0.05, 0.035 + open * 0.135);
    c.fillStyle = C.red;
    oval(c, mx, my + open * 0.14, 0.06 + open * 0.02, open * 0.055);
  } else if (mouth === "o") oval(c, mx, my + 0.01, 0.052, 0.06);
  else {
    c.beginPath();
    if (mouth === "cat") { c.arc(mx - 0.062, my - 0.025, 0.062, 0.1, Math.PI * 0.95); c.moveTo(mx + 0.124, my - 0.02); c.arc(mx + 0.062, my - 0.025, 0.062, 0.05, Math.PI * 0.9); }
    else if (mouth === "flat") { c.moveTo(mx - 0.07, my); c.lineTo(mx + 0.07, my); }
    else c.arc(mx, my - 0.05, 0.095, Math.PI * 0.18, Math.PI * 0.82);
    c.stroke();
  }
};

// ---- Things it wears -------------------------------------------------------------------------------------------------------------

const HATS: Record<Hat, (c: Ctx, t: number, eye: { x: number; y: number; apart: number }) => void> = {
  beret: (c) => { c.rotate(-0.16); c.fillStyle = C.red; oval(c, 0.06, -0.06, 0.62, 0.22); oval(c, 0.02, 0.05, 0.42, 0.1); c.strokeStyle = C.red; c.lineCap = "round"; line(c, 0.09, [0.08, -0.24], [0.14, -0.38]); },
  headband: (c, _t, { y }) => { c.strokeStyle = C.red; c.lineCap = "round"; c.lineWidth = 0.17; c.beginPath(); c.ellipse(0, y - 0.27, 0.86, 0.13, 0, 0.12, Math.PI - 0.12); c.stroke(); },
  headphones: (c, _t, { y }) => { c.strokeStyle = C.ink; c.lineWidth = 0.13; c.beginPath(); c.ellipse(0, y + 0.02, 1.02, 0.98, 0, Math.PI * 1.03, Math.PI * 1.97); c.stroke(); c.strokeStyle = C.purple; c.lineWidth = 0.06; c.stroke(); c.fillStyle = C.purple; for (const s of [-1, 1]) box(c, s * 0.98 - 0.13, y - 0.12, 0.26, 0.46, 0.12); },
  chef: (c) => { c.fillStyle = C.white; for (const [x, y, r] of [[-0.24, -0.4, 0.23], [0.24, -0.4, 0.23], [0, -0.5, 0.28]]) dot(c, x, y, r); box(c, -0.33, -0.4, 0.66, 0.46, 0.06); c.strokeStyle = "#d8d0c2"; line(c, 0.04, [-0.12, -0.26], [-0.12, -0.06]); line(c, 0.04, [0.12, -0.26], [0.12, -0.06]); },
  glasses: (c, _t, { x, y, apart }) => { c.strokeStyle = C.gold; c.lineWidth = 0.055; for (const s of [-1, 1]) { c.beginPath(); c.arc(x + s * apart, y, 0.235, 0, TAU); c.stroke(); } line(c, 0.055, [x - apart + 0.23, y - 0.02], [x + apart - 0.23, y - 0.02]); },
  sunglasses: (c, _t, { x, y, apart }) => { c.fillStyle = "#1c1916"; for (const s of [-1, 1]) box(c, x + s * apart - 0.255, y - 0.16, 0.51, 0.33, 0.13); c.strokeStyle = "#1c1916"; line(c, 0.09, [x - apart, y - 0.11], [x + apart, y - 0.11]); c.strokeStyle = "rgb(255 255 255 / 0.55)"; c.lineCap = "round"; for (const s of [-1, 1]) line(c, 0.045, [x + s * apart - 0.13, y + 0.02], [x + s * apart - 0.04, y - 0.08]); },
  santa: (c, t) => { c.rotate(-0.1); c.fillStyle = "#d9493d"; c.beginPath(); c.moveTo(-0.5, 0); c.quadraticCurveTo(-0.25, -0.75, 0.35 + Math.sin(t * 2) * 0.03, -0.72); c.quadraticCurveTo(0.7, -0.6, 0.72, -0.3); c.quadraticCurveTo(0.45, -0.5, 0.5, 0); c.closePath(); c.fill(); c.fillStyle = C.white; box(c, -0.6, -0.1, 1.2, 0.22, 0.11); dot(c, 0.74, -0.26, 0.14); },
  nightcap: (c, t) => { c.rotate(0.12); c.fillStyle = C.purple; c.beginPath(); c.moveTo(-0.46, 0.02); c.quadraticCurveTo(-0.3, -0.7, 0.3, -0.62); c.quadraticCurveTo(0.8, -0.5, 0.95 + Math.sin(t * 1.3) * 0.02, -0.02); c.quadraticCurveTo(0.6, -0.36, 0.46, 0.02); c.closePath(); c.fill(); c.fillStyle = C.cream; box(c, -0.54, -0.07, 1.08, 0.17, 0.08); dot(c, 0.96, 0.04, 0.12); },
  beanie: (c) => { c.fillStyle = C.blue; c.beginPath(); c.ellipse(0, 0.02, 0.6, 0.5, 0, Math.PI, 0); c.fill(); c.fillStyle = "#4f8fbf"; box(c, -0.64, -0.08, 1.28, 0.2, 0.09); c.fillStyle = C.white; dot(c, 0, -0.55, 0.16); },
  party: (c, t) => { c.rotate(0.1); c.fillStyle = C.gold; shape(c, [-0.33, 0.04], [0, -0.82], [0.33, 0.04]); c.fillStyle = C.red; dot(c, -0.08, -0.16, 0.06); dot(c, 0.1, -0.32, 0.055); dot(c, -0.02, -0.5, 0.045); c.fillStyle = [C.pink, C.blue, C.green][Math.floor(t * 3) % 3]; dot(c, 0, -0.84, 0.11); },
  hardhat: (c) => { c.fillStyle = C.gold; c.beginPath(); c.ellipse(0, 0, 0.6, 0.46, 0, Math.PI, 0); c.fill(); box(c, -0.74, -0.06, 1.48, 0.14, 0.07); c.fillStyle = "#d59f2d"; box(c, -0.09, -0.48, 0.18, 0.44, 0.08); },
};
/** On its eyes or round its head, rather than on top. */
const ON_FACE: Hat[] = ["glasses", "sunglasses", "headband", "headphones"];

// ---- Things it holds -------------------------------------------------------------------------------------------------------------

/** Drawn from between its paws. `t` keeps going while it's held. */
const PROPS: Record<Prop, (c: Ctx, t: number, worn: Worn) => void> = {
  book: (c, t) => {
    const turn = Math.min(1, (t % 4) / 0.7);
    c.fillStyle = C.blue; box(c, -0.56, -0.2, 1.12, 0.46, 0.06);
    c.fillStyle = C.white; shape(c, [-0.5, -0.22], [0, -0.13], [0, 0.22], [-0.5, 0.13]); shape(c, [0.5, -0.22], [0, -0.13], [0, 0.22], [0.5, 0.13]);
    c.strokeStyle = "#cfc6b6"; for (const y of [-0.08, 0.01, 0.1]) { line(c, 0.03, [-0.42, y - 0.06], [-0.1, y]); line(c, 0.03, [0.42, y - 0.06], [0.1, y]); }
    if (turn < 1) { const x = Math.cos(turn * Math.PI) * 0.5; c.fillStyle = "#f3ead9"; shape(c, [0, -0.13], [x, -0.24 - Math.sin(turn * Math.PI) * 0.16], [x, 0.12 - Math.sin(turn * Math.PI) * 0.16], [0, 0.22]); }
  },
  pencil: (c, t) => {
    c.fillStyle = C.white; c.save(); c.rotate(-0.06); box(c, -0.46, -0.12, 0.8, 0.4, 0.04);
    c.strokeStyle = "#9aa7b5"; c.lineCap = "round"; const w = (t * 0.35) % 1; for (let i = 0; i < 3; i++) { const long = Math.min(1, Math.max(0, w * 3 - i)); if (long > 0) line(c, 0.035, [-0.36, -0.02 + i * 0.1], [-0.36 + long * 0.55, -0.02 + i * 0.1]); }
    c.restore(); const row = Math.floor(w * 3); const x = -0.36 + ((w * 3) % 1) * 0.55; c.save(); c.translate(x, -0.03 + row * 0.1 + Math.sin(t * 22) * 0.02); c.rotate(0.55); c.fillStyle = C.gold; box(c, -0.045, -0.6, 0.09, 0.5, 0.02); c.fillStyle = C.pink; box(c, -0.045, -0.66, 0.09, 0.09, 0.03); c.fillStyle = C.ink; shape(c, [-0.045, -0.1], [0.045, -0.1], [0, 0]); c.restore();
  },
  flask: (c, t) => {
    c.rotate(Math.sin(t * 2.4) * 0.16); const hue = [C.green, C.purple, C.blue][Math.floor(t / 5) % 3];
    c.fillStyle = "rgb(214 232 240 / 0.62)"; c.beginPath(); c.moveTo(-0.11, -0.56); c.lineTo(-0.11, -0.26); c.lineTo(-0.38, 0.2); c.quadraticCurveTo(-0.4, 0.3, -0.28, 0.3); c.lineTo(0.28, 0.3); c.quadraticCurveTo(0.4, 0.3, 0.38, 0.2); c.lineTo(0.11, -0.26); c.lineTo(0.11, -0.56); c.closePath(); c.fill();
    c.fillStyle = hue; shape(c, [-0.24, 0], [0.24, 0], [0.35, 0.2], [0.3, 0.27], [-0.3, 0.27], [-0.35, 0.2]);
    c.fillStyle = C.white; box(c, -0.16, -0.62, 0.32, 0.09, 0.04); for (let i = 0; i < 3; i++) { const p = (t * 0.7 + i / 3) % 1; c.globalAlpha = 1 - p; dot(c, Math.sin(i * 9 + t) * 0.1, 0.15 - p * 0.95, 0.035 + p * 0.045); } c.globalAlpha = 1;
  },
  brush: (c, t) => {
    c.save(); c.translate(-0.3, 0.02); c.fillStyle = C.wood; oval(c, 0, 0, 0.34, 0.25, -0.2); [C.red, C.blue, C.gold, C.green].forEach((k, i) => { c.fillStyle = k; dot(c, -0.18 + i * 0.11, -0.07 + (i % 2) * 0.12, 0.052); }); c.restore();
    const sweep = Math.sin(t * 2.6); c.save(); c.translate(0.42 + sweep * 0.14, -0.2); c.rotate(0.5 + sweep * 0.3); c.fillStyle = C.wood; box(c, -0.035, -0.5, 0.07, 0.62, 0.03); c.fillStyle = C.grey; box(c, -0.05, -0.56, 0.1, 0.1, 0.02); c.fillStyle = [C.red, C.blue, C.gold, C.green][Math.floor(t / 2.4) % 4]; oval(c, 0, -0.65, 0.065, 0.12); c.restore();
  },
  globe: (c, t) => {
    c.fillStyle = C.wood; box(c, -0.2, 0.24, 0.4, 0.08, 0.03); c.strokeStyle = C.gold; c.lineWidth = 0.05; c.beginPath(); c.arc(0, -0.08, 0.38, -1.1, 1.6); c.stroke(); c.save(); c.fillStyle = C.blue; c.beginPath(); c.arc(0, -0.08, 0.31, 0, TAU); c.fill(); c.clip(); c.fillStyle = C.green;
    for (const [at, y, w, h] of [[0, -0.16, 0.2, 0.12], [0.55, 0.02, 0.16, 0.14], [1.1, -0.04, 0.24, 0.1], [1.45, -0.24, 0.14, 0.07]]) { const x = ((at + t * 0.28) % 1.8) - 0.7; oval(c, x, y, w, h, 0.4); } c.restore();
  },
  scroll: (c) => { c.fillStyle = "#f0dfb8"; box(c, -0.38, -0.3, 0.76, 0.56, 0.02); c.fillStyle = "#d9bf86"; box(c, -0.46, -0.38, 0.92, 0.13, 0.065); box(c, -0.46, 0.2, 0.92, 0.13, 0.065); c.strokeStyle = "#a58b56"; c.lineCap = "round"; for (const [y, w] of [[-0.14, 0.26], [-0.03, 0.2], [0.08, 0.24]]) line(c, 0.035, [-w, y], [w, y]); },
  yarn: (c, t) => {
    c.fillStyle = C.pink; dot(c, 0.62, 0.22, 0.24); c.strokeStyle = "#d3799b"; c.lineWidth = 0.035; for (const a of [0.2, 0.9, 1.7]) { c.beginPath(); c.ellipse(0.62, 0.22, 0.22, 0.09, a + t * 0.5, 0, TAU); c.stroke(); } c.strokeStyle = C.pink; c.lineWidth = 0.045; c.beginPath(); c.moveTo(0.42, 0.12); c.quadraticCurveTo(0.3, 0.3, 0.12, 0.05); c.stroke();
    c.fillStyle = C.pink; box(c, -0.26, -0.06, 0.46, 0.34, 0.05); const k = Math.sin(t * 7) * 0.12; c.strokeStyle = C.wood; c.lineCap = "round"; line(c, 0.05, [-0.4, -0.34 + k], [0.14, 0.02]); line(c, 0.05, [0.34, -0.34 - k], [-0.18, 0.02]);
  },
  laptop: (c, t) => { c.fillStyle = "#8f959e"; shape(c, [-0.44, -0.3], [0.44, -0.3], [0.5, 0.16], [-0.5, 0.16]); c.fillStyle = "#6e747d"; box(c, -0.56, 0.14, 1.12, 0.1, 0.05); c.fillStyle = C.gold; dot(c, 0, -0.07, 0.07 + Math.sin(t * 3) * 0.008); },
  bowl: (c, t) => { const s = t * 6; c.strokeStyle = C.wood; c.lineCap = "round"; line(c, 0.07, [Math.cos(s) * 0.12, 0], [0.16 + Math.cos(s) * 0.17, -0.55]); c.fillStyle = "#f5dfae"; oval(c, 0, -0.02, 0.4, 0.1); c.fillStyle = C.blue; c.beginPath(); c.ellipse(0, -0.02, 0.46, 0.36, 0, 0, Math.PI); c.fill(); c.fillStyle = C.white; for (const x of [-0.24, 0, 0.24]) dot(c, x, 0.12, 0.04); },
  camera: (c, t) => { c.fillStyle = "#38332e"; box(c, -0.4, -0.26, 0.8, 0.5, 0.09); box(c, -0.14, -0.36, 0.28, 0.14, 0.04); c.fillStyle = C.grey; dot(c, 0, 0, 0.19); c.fillStyle = "#5f87a8"; dot(c, 0, 0, 0.12); c.fillStyle = C.red; dot(c, 0.28, -0.16, 0.04); const f = t % 5; if (f < 0.35) { c.fillStyle = `rgb(255 252 235 / ${0.9 * (1 - f / 0.35)})`; dot(c, 0, -0.3, 0.3 + f * 3); } },
  blocks: (c, t) => { const p = (t * 0.42) % 1; const n = Math.floor(p * 5); [C.red, C.gold, C.blue, C.green].forEach((k, i) => { if (i > n) return; const fall = i === n ? Math.max(0, 0.6 - ((p * 5) % 1) * 1.6) : 0; c.fillStyle = k; box(c, 0.36 + (i % 2) * 0.07, 0.08 - i * 0.25 - fall, 0.27, 0.24, 0.04); }); },
  mask: (c, t) => { const away = Math.max(0, Math.sin(t * 0.9)); c.translate(-0.1 + away * 0.72, -0.62 + away * 0.42); c.rotate(away * 0.35); c.strokeStyle = C.wood; line(c, 0.06, [0.24, 0.1], [0.34, 0.72]); c.fillStyle = C.cream; c.beginPath(); c.moveTo(-0.34, -0.3); c.quadraticCurveTo(0, -0.42, 0.34, -0.3); c.quadraticCurveTo(0.36, 0.26, 0, 0.36); c.quadraticCurveTo(-0.36, 0.26, -0.34, -0.3); c.fill(); c.strokeStyle = C.ink; c.lineWidth = 0.055; c.lineCap = "round"; for (const s of [-1, 1]) { c.beginPath(); c.arc(s * 0.14, -0.06, 0.075, Math.PI * 1.1, Math.PI * 1.9); c.stroke(); } c.beginPath(); c.arc(0, 0.06, 0.15, 0.25, Math.PI - 0.25); c.stroke(); },
  coins: (c, t) => { for (let i = 0; i < 4; i++) { c.fillStyle = "#cf9a2f"; oval(c, 0.44, 0.26 - i * 0.1, 0.2, 0.075); c.fillStyle = C.gold; oval(c, 0.44, 0.23 - i * 0.1, 0.2, 0.075); } const up = Math.abs(Math.sin(t * 2.6)); c.fillStyle = C.gold; c.save(); c.translate(-0.24, -0.1 - up * 0.7); c.scale(Math.max(0.15, Math.abs(Math.cos(t * 9))), 1); dot(c, 0, 0, 0.15); c.restore(); },
  "bubble-talk": (c, t, { says = "…" }) => { const bob = Math.sin(t * 2) * 0.03; c.translate(0, -2.75 + bob); c.font = "600 0.46px system-ui, sans-serif"; const w = c.measureText(says).width + 0.44; c.fillStyle = C.white; box(c, -w / 2, -0.4, w, 0.72, 0.3); shape(c, [-0.12, 0.28], [0.14, 0.28], [0, 0.5]); c.fillStyle = C.ink; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(says, 0, -0.03); },
  sandwich: (c, _t, { used = 0 }) => { c.save(); c.beginPath(); c.rect(-0.45, -0.5, 0.9, 0.9); for (let i = 0; i < Math.floor(used * 5); i++) c.arc(0.02 - 0.18 + (i % 3) * 0.17, -0.3 + Math.floor(i / 3) * 0.2, 0.16, 0, TAU, true); c.clip("evenodd"); c.fillStyle = "#c98d4b"; shape(c, [-0.4, 0.18], [0.4, 0.18], [0, -0.38]); c.fillStyle = "#f6e6c4"; shape(c, [-0.3, 0.13], [0.3, 0.13], [0, -0.28]); c.fillStyle = C.green; box(c, -0.4, 0.14, 0.8, 0.07, 0.03); c.fillStyle = C.red; box(c, -0.36, 0.2, 0.72, 0.05, 0.02); c.fillStyle = "#c98d4b"; box(c, -0.4, 0.24, 0.8, 0.1, 0.04); c.restore(); },
  apple: (c, _t, { used = 0 }) => { c.save(); c.beginPath(); c.rect(-0.5, -0.6, 1, 1.1); for (let i = 0; i < Math.floor(used * 4); i++) c.arc(0.28 - i * 0.05, -0.14 + i * 0.13, 0.15, 0, TAU, true); c.clip("evenodd"); c.fillStyle = C.red; dot(c, -0.11, 0, 0.25); dot(c, 0.11, 0, 0.25); c.restore(); c.strokeStyle = C.wood; line(c, 0.05, [0, -0.2], [0.03, -0.36]); c.fillStyle = C.green; oval(c, 0.13, -0.32, 0.11, 0.055, -0.4); },
  juice: (c) => { c.fillStyle = C.green; box(c, -0.2, -0.26, 0.4, 0.54, 0.04); c.fillStyle = C.gold; dot(c, 0, 0.03, 0.115); c.strokeStyle = C.white; c.lineCap = "round"; line(c, 0.05, [0.06, -0.24], [0.06, -0.5], [-0.04, -0.6]); },
  honey: (c, t) => { c.fillStyle = "#c98a34"; box(c, -0.36, -0.2, 0.72, 0.5, 0.17); c.fillStyle = "#e2a64c"; box(c, -0.4, -0.29, 0.8, 0.16, 0.07); c.fillStyle = C.gold; box(c, -0.3, -0.33, 0.6, 0.1, 0.05); c.beginPath(); c.moveTo(0.14, -0.2); c.quadraticCurveTo(0.16, 0.06 + Math.sin(t) * 0.04, 0.22, 0.05 + Math.sin(t) * 0.04); c.quadraticCurveTo(0.29, 0.04, 0.28, -0.2); c.fill(); c.fillStyle = C.cream; box(c, -0.2, -0.05, 0.3, 0.2, 0.05); c.fillStyle = "#c98a34"; heart(c, 0); c.save(); c.translate(-0.05, 0.05); heart(c, 0.12); c.restore(); },
  pie: (c, t) => { c.fillStyle = "#c98d4b"; shape(c, [-0.46, 0.02], [0.4, -0.2], [0.42, 0.24]); c.fillStyle = "#f3cf7b"; shape(c, [-0.36, 0.02], [0.32, -0.13], [0.33, 0.17]); c.fillStyle = "#c98d4b"; oval(c, 0.42, 0.02, 0.09, 0.25); c.save(); c.translate(0.05, -2.55 + Math.sin(t * 2.4) * 0.05); c.font = "600 0.8px Georgia, serif"; c.textAlign = "center"; c.fillStyle = C.gold; c.fillText("π", 0, 0); c.restore(); },
  iceblock: (c, _t, { used = 0 }) => { c.fillStyle = C.wood; box(c, -0.045, 0.06, 0.09, 0.3, 0.03); c.save(); c.beginPath(); c.rect(-0.3, -0.52 + used * 0.42, 0.6, 1); c.clip(); c.fillStyle = C.pink; box(c, -0.2, -0.46, 0.4, 0.56, 0.18); c.fillStyle = "#f7c0d2"; box(c, -0.12, -0.38, 0.09, 0.36, 0.04); c.restore(); },
  toothbrush: (c, t) => { c.translate(Math.sin(t * 18) * 0.07, -0.42); c.rotate(-0.12); c.fillStyle = C.blue; box(c, 0, -0.04, 0.78, 0.09, 0.04); c.fillStyle = C.white; box(c, 0, -0.13, 0.22, 0.11, 0.03); dot(c, -0.02, 0.05, 0.07); dot(c, 0.1, 0.09, 0.055); dot(c, -0.1, 0.1, 0.045); },
  bubble: (c, t) => { const p = Math.min(1, t / 2.6); const r = 0.1 + p * 0.52; c.translate(0.42 + p * 0.95, -0.42 - p * 0.62); c.fillStyle = "rgb(166 214 240 / 0.24)"; dot(c, 0, 0, r); c.strokeStyle = "rgb(170 218 245 / 0.9)"; c.lineWidth = 0.045; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke(); c.strokeStyle = C.white; c.lineCap = "round"; c.beginPath(); c.arc(0, 0, r * 0.68, Math.PI * 1.1, Math.PI * 1.4); c.stroke(); },
  rope: () => {}, hoop: () => {}, ball: () => {}, juggle: () => {}, // drawn round the body, in drawAround
  lantern: (c, t) => { c.strokeStyle = C.wood; c.lineCap = "round"; line(c, 0.06, [0.1, 0.1], [0.62, -0.62]); c.translate(0.62, -0.42); c.rotate(Math.sin(t * 1.6) * 0.12); const g = c.createRadialGradient(0, 0.1, 0.05, 0, 0.1, 0.85); g.addColorStop(0, "rgb(255 208 110 / 0.55)"); g.addColorStop(1, "rgb(255 208 110 / 0)"); c.fillStyle = g; dot(c, 0, 0.1, 0.85); c.fillStyle = C.gold; box(c, -0.16, -0.08, 0.32, 0.36, 0.1); c.fillStyle = C.red; box(c, -0.18, -0.12, 0.36, 0.08, 0.03); box(c, -0.18, 0.25, 0.36, 0.08, 0.03); },
};
/** Held out to the side or worn round it, so its paws are free. */
const NOT_HELD: Prop[] = ["rope", "hoop", "ball", "juggle", "bubble-talk", "bubble", "blocks"];

const drawAround = (c: Ctx, prop: Prop, t: number, cy: number, front: boolean) => {
  if (prop === "hoop") {
    const [x, tilt] = [Math.sin(t * 7) * 0.16, Math.cos(t * 7) * 0.12];
    c.strokeStyle = C.red; c.lineWidth = 0.13;
    c.beginPath(); c.ellipse(x, cy + 0.26, 1.42, 0.36, tilt, front ? 0 : Math.PI, front ? Math.PI : TAU); c.stroke();
  } else if (prop === "rope") {
    const a = t * 7.6;
    if (Math.cos(a) > 0 !== front) return;
    c.strokeStyle = C.blue; c.lineWidth = 0.1; c.lineCap = "round";
    c.beginPath(); c.moveTo(-1.05, cy); c.bezierCurveTo(-1.35, cy + Math.sin(a) * 2.5, 1.35, cy + Math.sin(a) * 2.5, 1.05, cy); c.stroke();
  } else if (prop === "juggle" && front) {
    [C.red, C.gold, C.blue].forEach((k, i) => { const p = (t * 0.95 + i / 3) % 1; c.fillStyle = k; dot(c, Math.cos(p * TAU) * 0.72, cy - 1.45 - Math.sin(p * Math.PI) * 0.95, 0.15); });
  } else if (prop === "ball" && front) {
    const up = Math.abs(Math.sin(t * 4.2)); const flat = up < 0.16 ? 1 - (0.16 - up) * 1.6 : 1;
    c.save(); c.translate(1.42, -0.27 - up * 1.35); c.scale(2 - flat, flat); c.fillStyle = C.red; dot(c, 0, 0, 0.29); c.strokeStyle = C.white; c.lineWidth = 0.05; c.rotate(t * 2); c.beginPath(); c.arc(0.24, 0, 0.27, Math.PI * 0.72, Math.PI * 1.28); c.stroke(); c.beginPath(); c.arc(-0.24, 0, 0.27, -Math.PI * 0.28, Math.PI * 0.28); c.stroke(); c.restore();
  }
};

/** Draws it standing on (0, 0), with one unit being `u` pixels. */
export const drawPet = (c: Ctx, u: number, pose: Pose, look: Look, face: { eyes: Eyes; mouth: Mouth }, worn: Worn, moving: { t: number; ears: number; tail: number }) => {
  const coat = coatOf(look);
  const { t } = moving;
  const since = worn.propT ?? t;
  const flat = pose.squash + pose.curl * 0.3 + pose.sit * 0.05;
  const [sx, sy] = [1 + flat * 0.5, 1 - flat * 0.55];
  const cy = -(0.96 * sy + 0.1 * (1 - pose.sit) * (1 - pose.curl));
  const top = cy - 0.98 * sy;
  c.save();
  c.scale(u, u);
  c.rotate(pose.lean);
  if (pose.spin) { c.translate(0, cy); c.rotate(pose.spin); c.translate(0, -cy); }

  if (worn.prop) { c.save(); c.globalAlpha = worn.propIn; drawAround(c, worn.prop, since, cy, false); c.restore(); }
  drawTail(c, look.kind, coat, pose, moving.tail, cy);
  if (worn.pack > 0.02) {
    const side = pose.turn > 0.05 ? -1 : 1;
    c.save(); c.globalAlpha = worn.pack; c.fillStyle = C.red; box(c, side * 0.86 - 0.34, cy - 0.5, 0.68, 0.98, 0.2); c.fillStyle = "#c4513f"; box(c, side * 0.98 - 0.22, cy, 0.44, 0.34, 0.1); c.restore();
  }
  // Feet
  c.fillStyle = coat.deep;
  const out = 1 - pose.curl;
  if (out > 0.05) for (const [side, foot] of [[-1, pose.footL], [1, pose.footR]]) oval(c, side * (0.4 + pose.sit * 0.16) + pose.turn * 0.08 + (side * foot * 0.04), -0.1 - Math.max(0, foot) * 0.3 - pose.sit * 0.03, 0.27 * out, (0.155 + pose.sit * 0.09) * out);
  drawEars(c, look.kind, coat, pose, moving.ears, sx, top);

  // The body
  c.save();
  c.translate(0, cy);
  c.scale(sx, sy);
  c.fillStyle = coat.base;
  dot(c, 0, 0, 0.965);
  for (const [from, to, colour] of [[-9, -0.34, coat.deep], [-0.34, 0.3, coat.base], [0.3, 9, coat.light]] as const) {
    c.fillStyle = colour;
    c.beginPath();
    for (const g of FLUFF) if (g.tone >= from && g.tone < to) { c.moveTo(g.x + g.s, g.y); c.arc(g.x, g.y, g.s, 0, TAU); }
    c.fill();
  }
  c.restore();
  if (worn.pack > 0.02) { c.save(); c.globalAlpha = worn.pack; c.strokeStyle = "#c4513f"; c.lineCap = "round"; for (const s of [-1, 1]) line(c, 0.1, [s * 0.66, cy - 0.6 * sy], [s * 0.8, cy - 0.12]); c.restore(); }
  drawFace(c, coat, pose, face.eyes, face.mouth, t, cy, sx);

  if (worn.hat && worn.hatIn > 0.02) {
    const eye = { x: pose.turn * 0.27 + pose.lookX * 0.09, y: cy - 0.12 + pose.lookY * 0.08 + pose.curl * 0.16, apart: 0.36 * sx };
    c.save();
    c.globalAlpha = worn.hatIn;
    if (ON_FACE.includes(worn.hat)) c.translate(0, (1 - worn.hatIn) * -0.4);
    else c.translate(pose.turn * 0.1, top + 0.16 - (1 - worn.hatIn) * 0.5);
    c.lineCap = "round";
    HATS[worn.hat](c, t, eye);
    c.restore();
  }

  const held = worn.prop && !NOT_HELD.includes(worn.prop);
  if (worn.prop && worn.propIn > 0.02) {
    c.save();
    c.globalAlpha = worn.propIn;
    c.translate(held ? pose.turn * 0.24 : 0, held ? cy + 0.42 - pose.hold * 0.04 : worn.prop === "bubble-talk" ? 0 : cy + 0.5);
    if (held) c.scale(0.92 + worn.propIn * 0.36, 0.92 + worn.propIn * 0.36);
    c.lineCap = "round";
    PROPS[worn.prop](c, since, worn);
    c.restore();
    c.save(); c.globalAlpha = worn.propIn; drawAround(c, worn.prop, since, cy, true); c.restore();
  }
  // Paws go last, so they're round whatever it's holding.
  c.fillStyle = coat.light;
  for (const [side, paw] of [[-1, pose.pawL], [1, pose.pawR]]) {
    const rest = { x: side * 0.86 * sx, y: cy + 0.3 };
    const up = { x: side * 1.05, y: cy - 0.72 };
    const front = { x: side * 0.42 + pose.turn * 0.24, y: cy + 0.46 };
    const x = rest.x + (up.x - rest.x) * paw + (front.x - rest.x) * pose.hold * (1 - paw);
    const y = rest.y + (up.y - rest.y) * paw + (front.y - rest.y) * pose.hold * (1 - paw);
    if (pose.curl < 0.6) { dot(c, x, y, 0.165); }
  }
  c.restore();
};
