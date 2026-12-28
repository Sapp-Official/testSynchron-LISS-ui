import type { Hat, Prop } from "./draw";

// The ring pet only needs a few things from the day it shares with the rest of the app.
type TodayView = any;
const nameOf = (block: any, known = true) => block?.subject?.name ?? (block?.kind !== "class" ? block?.label ?? "" : known ? "Free period" : block?.label ?? "");

/**
 * What the pet is up to, worked out from the student's own day. Pure, so every part of a day can be checked. It keeps them company
 * and that's all: it can't be hungry, sad or neglected, there's nothing to keep up, and in class it's quiet.
 */

export type Trick =
  // Things it does when it feels like it
  | "look" | "hop" | "wave" | "yawn" | "stretch" | "scratch" | "sneeze" | "tail" | "roll" | "dance" | "juggle" | "bubble" | "kick" | "handstand"
  | "nap" | "stroll" | "lap" | "hiccup" | "think" | "bow" | "rope" | "hoop" | "ball" | "butterfly" | "cartwheel" | "peek" | "sing" | "stargaze" | "flop"
  // Things it does back
  | "pat" | "giggle" | "purr" | "flip" | "dizzy" | "startle" | "cheer" | "cling" | "grumble" | "squint" | "hatch" | "pi" | "land" | "puff";

export type Doing = {
  id: "asleep" | "waking" | "ready" | "studying" | "nearly" | "resting" | "eating" | "hive" | "moving" | "party" | "playing" | "evening" | "lazing" | "holiday";
  /** Said to anyone who can't see it, after its name: "Mochi, reading a book". */
  says: string;
  prop?: Prop;
  hat?: Hat;
  pack?: boolean;
  /** For a speech bubble. */
  speech?: string;
  /** What else it might do, and roughly how many seconds between them. */
  tricks: Trick[];
  every: [number, number];
};

type Study = { match: RegExp; prop: Prop; hat?: Hat; says: string; speech?: string };
/** First match wins, so the particular ones go before the general ones. */
const STUDIES: Study[] = [
  { match: /visual art|visual design/i, prop: "brush", hat: "beret", says: "painting" },
  { match: /photo/i, prop: "camera", says: "taking photos" },
  { match: /textile/i, prop: "yarn", says: "knitting" },
  { match: /food|hospitality/i, prop: "bowl", hat: "chef", says: "baking" },
  { match: /comput|software|digital/i, prop: "laptop", hat: "glasses", says: "coding" },
  { match: /design|engineer|technolog|timber|metal/i, prop: "blocks", hat: "hardhat", says: "building something" },
  { match: /music/i, prop: "juggle", hat: "headphones", says: "listening to music" },
  { match: /drama|dance/i, prop: "mask", says: "rehearsing" },
  { match: /pdhpe|sport|pass\b|physical/i, prop: "ball", hat: "headband", says: "bouncing a ball" },
  { match: /chinese|mandarin/i, prop: "bubble-talk", speech: "你好", says: "practising Chinese" },
  { match: /french/i, prop: "bubble-talk", speech: "Salut", says: "practising French" },
  { match: /japanese/i, prop: "bubble-talk", speech: "やあ", says: "practising Japanese" },
  { match: /latin/i, prop: "bubble-talk", speech: "Salve", says: "practising Latin" },
  { match: /geograph/i, prop: "globe", says: "spinning a globe" },
  { match: /history/i, prop: "scroll", says: "reading a scroll" },
  { match: /commerce|economic|business/i, prop: "coins", says: "counting coins" },
  { match: /scien|biolog|chemis|physics/i, prop: "flask", hat: "glasses", says: "mixing something" },
  { match: /math/i, prop: "pencil", hat: "glasses", says: "working something out" },
  { match: /english|legal|societ|relig|scripture|sre|assembly/i, prop: "book", says: "reading" },
];
export const studyFor = (subject: string): Study => STUDIES.find((s) => s.match.test(subject)) ?? { match: /./, prop: "pencil", says: "taking notes" };

/** Quiet enough for a lesson. */
const QUIET: Trick[] = ["look", "look", "think", "yawn", "scratch", "stretch", "kick"];
const LIVELY: Trick[] = ["look", "hop", "wave", "stretch", "scratch", "sneeze", "tail", "roll", "dance", "juggle", "bubble", "kick", "handstand", "stroll", "lap", "hiccup", "bow", "rope", "hoop", "ball", "butterfly", "cartwheel", "peek", "sing", "flop"];
const LAZY: Trick[] = ["look", "yawn", "stretch", "roll", "bubble", "kick", "stroll", "nap", "sing", "butterfly", "flop", "scratch"];

const NIGHT = 21 * 60 + 30;
const MORNING = 6 * 60 + 30;
const month = (date: string) => Number(date.slice(5, 7));
const isXmas = (date: string) => date.slice(5) >= "12-01" && date.slice(5) <= "12-26";
const isWinter = (date: string) => month(date) >= 6 && month(date) <= 8;

export const doingNow = (view: Pick<TodayView, "state" | "now" | "today" | "blocks" | "known" | "live" | "firstDay" | "lastDay" | "ring">): Doing => {
  const { state, now, blocks, known, live, firstDay, lastDay } = view;
  const { date, minutes } = now;
  const schoolToday = live || (view.today.status === "school" && view.today.slots.length > 0);
  // It has a lie-in when they can.
  if (minutes >= NIGHT || minutes < (schoolToday ? MORNING : MORNING + 90)) return { id: "asleep", says: "asleep", hat: isXmas(date) ? "santa" : "nightcap", tricks: [], every: [60, 60] };
  const seasonal: Hat | undefined = isXmas(date) ? "santa" : undefined;
  const outside: Hat | undefined = seasonal ?? (isWinter(date) ? "beanie" : undefined);

  if (live && state !== "other") {
    const block = blocks.find((b) => minutes >= b.start && minutes < b.end);
    const first = blocks.find((b) => b.kind === "class") ?? blocks[0];
    switch (state) {
      case "before": {
        const left = first.start - minutes;
        if (left > 75) return { id: "waking", says: "waking up", prop: "toothbrush", hat: seasonal, tricks: ["yawn", "stretch", "yawn", "scratch", "look"], every: [5, 9] };
        return { id: "ready", says: firstDay ? "ready for the first day back" : "ready for school", pack: true, hat: outside, tricks: ["look", "hop", "stretch", "wave", "kick", "hop", "sing"], every: [5, 10] };
      }
      case "class": {
        const study = studyFor(block ? nameOf(block, known) : "");
        const { prop, says, speech } = study;
        const hat = lastDay && block === blocks.findLast((b) => b.kind === "class") ? "party" : (study.hat ?? seasonal);
        if (block && block.end - minutes <= 1) return { id: "nearly", says: "watching the clock", hat, tricks: ["look", "kick"], every: [6, 9] };
        return { id: "studying", says, prop, hat, speech, tricks: QUIET, every: [18, 34] };
      }
      case "free":
        return { id: "resting", says: "having a free period", hat: "headphones", tricks: ["dance", "juggle", "look", "bubble", "nap", "kick", "sing", "roll", "hoop"], every: [7, 14] };
      case "home":
        return { id: "hive", says: "eating honey", prop: "honey", hat: seasonal, tricks: ["look", "wave", "butterfly", "hop", "sing", "stretch"], every: [9, 16] };
      case "gap":
        return { id: "moving", says: "off to the next class", pack: true, hat: outside, tricks: ["hop", "look", "hop", "stroll"], every: [3, 6] };
      default: {
        // Recess and the lunches each get something different.
        const which = blocks.filter((b) => b.kind === "break").findIndex((b) => b === block);
        const prop = (["apple", "sandwich", "juice"] as const)[Math.max(0, which) % 3];
        return { id: "eating", says: { apple: "eating an apple", sandwich: "having lunch", juice: "having a juice" }[prop], prop, hat: outside, tricks: ["look", "wave", "hop", "sneeze", "hiccup", "kick", "ball", "butterfly", "rope", "stroll"], every: [8, 15] };
      }
    }
  }

  const bell = view.ring.kind === "rest" ? view.ring.bell : undefined;
  if (bell !== undefined && minutes >= bell && minutes - bell < 4) return { id: "party", says: lastDay ? "celebrating the end of term" : "glad that’s done", hat: lastDay ? "party" : undefined, tricks: ["dance", "cartwheel", "cheer", "flip", "dance", "handstand", "tail"], every: [1, 2.5] };
  if (minutes >= 19 * 60) return { id: "evening", says: "looking at the stars", prop: "lantern", hat: seasonal, tricks: ["stargaze", "yawn", "look", "kick", "stargaze", "stretch", "sing"], every: [8, 15] };
  if (state === "holidays") return isWinter(date)
    ? { id: "holiday", says: "rugged up for the holidays", prop: "juice", hat: "beanie", tricks: LAZY, every: [8, 15] }
    : { id: "holiday", says: "on holiday", prop: "iceblock", hat: isXmas(date) ? "santa" : "sunglasses", tricks: LAZY, every: [8, 15] };
  if (state === "weekend" || state === "off" || state === "unknown") return { id: "lazing", says: "taking it easy", hat: seasonal ?? (isWinter(date) ? "beanie" : "sunglasses"), tricks: LAZY, every: [7, 13] };
  return { id: "playing", says: "playing", hat: seasonal, tricks: LIVELY, every: [5, 11] };
};

/** The next thing to do: anything it's allowed to, but not one of the last few. */
export const pickTrick = (tricks: Trick[], recent: Trick[], random = Math.random): Trick | null => {
  const fresh = tricks.filter((t) => !recent.includes(t));
  const from = fresh.length ? fresh : tricks;
  return from.length ? from[Math.floor(random() * from.length)] : null;
};

/** Where it settles, in degrees round the ring. Always on the top half, and never on top of the dot that says what time it is. */
const SIDE = 25;
export const homeFor = (knob: number | null, before = SIDE): number => {
  const k = knob === null ? 180 : ((knob + 540) % 360) - 180;
  if (k > 0 && k < 72) return -SIDE;
  if (k <= 0 && k > -72) return SIDE;
  return before > 0 ? SIDE : -SIDE;
};
