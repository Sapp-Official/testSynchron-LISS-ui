import { useSyncExternalStore } from 'react';

// The ring pet is off for everyone until they turn it on in Settings. These are kept on this device only.
const KEY = 'pet_prefs';
const DEFAULTS = { enabled: false, kind: 'bunny', name: 'homepet' };
export const KINDS = ['bunny', 'cat', 'bear', 'sprout'];

let current = null;
const listeners = new Set();

const read = () => {
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
        return {
            enabled: Boolean(saved?.enabled),
            kind: KINDS.includes(saved?.kind) ? saved.kind : DEFAULTS.kind,
            name: typeof saved?.name === 'string' ? saved.name.slice(0, 16) : DEFAULTS.name
        };
    } catch {
        return { ...DEFAULTS };
    }
};

const get = () => {
    if (!current) current = read();
    return current;
};

const set = (patch) => {
    current = { ...get(), ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* then it just lasts until the tab closes */ }
    listeners.forEach(tell => tell());
};

const subscribe = (tell) => {
    listeners.add(tell);
    return () => { listeners.delete(tell); };
};

export const usePetPrefs = () => useSyncExternalStore(subscribe, get, () => DEFAULTS);
export const setPetPrefs = set;

/** Remembers something that happens once, or once per value. */
export const firstTime = (key, value) => {
    try {
        if (localStorage.getItem(key) === value) return false;
        localStorage.setItem(key, value);
        return true;
    } catch {
        return false;
    }
};

export const wantsLess = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
