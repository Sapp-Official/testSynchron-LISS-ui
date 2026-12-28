const dns = require('dns').promises;
const net = require('net');

const MAX_ICS_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map();

/** webcal:// and webcals:// are just https:// links for the calendar file. */
const toFetchUrl = (raw) => {
    const value = String(raw || '').trim();
    if (!value) return null;
    const normalized = /^webcals?:\/\//i.test(value) ? value.replace(/^webcals?:\/\//i, 'https://') : value;
    let url;
    try {
        url = new URL(normalized);
    } catch {
        return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url;
};

const isPrivateAddress = (address) => {
    if (net.isIPv4(address)) {
        const [a, b] = address.split('.').map(Number);
        return a === 10 || a === 127 || a === 0
            || (a === 169 && b === 254)
            || (a === 172 && b >= 16 && b <= 31)
            || (a === 192 && b === 168)
            || (a === 100 && b >= 64 && b <= 127);
    }
    if (net.isIPv6(address)) {
        const lower = address.toLowerCase();
        return lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80');
    }
    return false;
};

const isSafeUrl = async (url) => {
    const host = url.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return false;
    if (net.isIP(host)) return !isPrivateAddress(host);
    try {
        const records = await dns.lookup(host, { all: true, verbatim: true });
        if (!records.length) return false;
        return records.every((record) => !isPrivateAddress(record.address));
    } catch {
        return false;
    }
};

const fetchIcs = async (raw) => {
    const url = toFetchUrl(raw);
    if (!url) throw new Error('Invalid calendar link');
    if (!(await isSafeUrl(url))) throw new Error('Calendar link is not allowed');
    const key = url.toString();
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.text;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        let current = url;
        let response;
        for (let hop = 0; hop < 5; hop += 1) {
            response = await fetch(current, {
                signal: controller.signal,
                redirect: 'manual',
                headers: { 'User-Agent': 'Synchron calendar/1.0', Accept: 'text/calendar, */*' },
            });
            if (response.status < 300 || response.status >= 400) break;
            const location = response.headers.get('location');
            if (!location) throw new Error('Calendar link returned an invalid redirect');
            current = toFetchUrl(new URL(location, current).toString());
            if (!current || !(await isSafeUrl(current))) throw new Error('Calendar link is not allowed');
            if (hop === 4) throw new Error('Calendar link redirected too many times');
        }
        if (!response.ok) throw new Error(`Calendar link returned ${response.status}`);
        const text = await response.text();
        if (Buffer.byteLength(text, 'utf8') > MAX_ICS_BYTES) throw new Error('Calendar file is too large');
        if (cache.size > 50) cache.delete(cache.keys().next().value);
        cache.set(key, { at: Date.now(), text });
        return text;
    } finally {
        clearTimeout(timer);
    }
};

const unescapeText = (value) => String(value || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');

const unfold = (text) => String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '');

const parseLine = (line) => {
    const colon = line.indexOf(':');
    if (colon === -1) return null;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const parts = head.split(';');
    const name = parts[0].trim().toUpperCase();
    const params = {};
    for (const part of parts.slice(1)) {
        const eq = part.indexOf('=');
        if (eq === -1) continue;
        params[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim();
    }
    return { name, params, value };
};

const sydneyParts = (date) => {
    const parts = new Intl.DateTimeFormat('en-AU', {
        timeZone: 'Australia/Sydney',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
};

const parseIcsDate = (value) => {
    const raw = String(value || '').trim();
    const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
    if (dateOnly) return { date: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`, time: '', allDay: true };
    const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(raw);
    if (!match) return null;
    const [, y, mo, d, h, mi, , utc] = match;
    const date = `${y}-${mo}-${d}`;
    const time = `${h}:${mi}`;
    if (utc) {
        const at = new Date(`${date}T${time}:00Z`);
        if (!Number.isNaN(at.getTime())) {
            const parts = sydneyParts(at);
            return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, allDay: false };
        }
    }
    return { date, time, allDay: false };
};

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const dayTime = (date) => Date.parse(`${date}T00:00:00Z`);
const addDays = (date, days) => new Date(dayTime(date) + days * 86400000).toISOString().slice(0, 10);
const weekdayShort = (date) => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][new Date(dayTime(date)).getUTCDay()];

const expandRule = (event, from, to) => {
    const rule = event.rrule;
    if (!rule) return [event];
    const freq = String(rule.FREQ || '').toUpperCase();
    const interval = Math.max(1, Number(rule.INTERVAL) || 1);
    const count = rule.COUNT ? Math.max(1, Number(rule.COUNT)) : null;
    const untilMatch = rule.UNTIL ? parseIcsDate(rule.UNTIL) : null;
    const until = untilMatch?.date || null;
    const byDay = (rule.BYDAY || '').split(',').map((d) => d.trim().slice(-2).toUpperCase()).filter(Boolean);
    if (freq !== 'DAILY' && freq !== 'WEEKLY') return [event];

    const occurrences = [];
    let cursor = event.date;
    let produced = 0;
    const limit = until || to;
    for (let i = 0; i < 800 && cursor <= limit; i += 1) {
        const matches = freq === 'WEEKLY' && byDay.length
            ? byDay.includes(weekdayShort(cursor))
            : true;
        if (matches) {
            produced += 1;
            if (count != null && produced > count) break;
            if (cursor >= from && cursor <= to) occurrences.push({ ...event, date: cursor });
        }
        cursor = addDays(cursor, freq === 'DAILY' ? interval : interval * 7);
        if (freq === 'WEEKLY' && byDay.length && cursor > event.date && matches) {
            // BYDAY handled by walking one day at a time to catch each listed weekday.
        }
    }
    if (freq === 'WEEKLY' && byDay.length) {
        const sets = [];
        const startWeek = (() => {
            const d = new Date(dayTime(event.date));
            return addDays(event.date, -d.getUTCDay());
        })();
        let weekStart = startWeek;
        let producedCount = 0;
        const dayOrder = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
        for (let w = 0; w < 120 && weekStart <= (until || to); w += 1) {
            for (const day of dayOrder) {
                if (!byDay.includes(day)) continue;
                const date = addDays(weekStart, dayOrder.indexOf(day));
                if (date < event.date) continue;
                producedCount += 1;
                if (count != null && producedCount > count) break;
                if (date >= from && date <= to && date <= (until || to)) sets.push({ ...event, date });
            }
            if (count != null && producedCount >= count) break;
            weekStart = addDays(weekStart, 7 * interval);
        }
        return sets;
    }
    return occurrences;
};

const detectType = (event) => {
    const text = `${event.title} ${event.categories}`.toLowerCase();
    if (/public holiday|school holiday|holiday/.test(text)) return 'holiday';
    if (/assessment|exam|test\b|naplan/.test(text)) return 'assessment';
    if (/assignment|due|homework/.test(text)) return 'assignment';
    return 'event';
};

const parseIcs = (text, from, to) => {
    const lines = unfold(text).split('\n');
    const rawEvents = [];
    let current = null;
    for (const line of lines) {
        if (/^BEGIN:VEVENT/i.test(line)) { current = {}; continue; }
        if (/^END:VEVENT/i.test(line)) { if (current) rawEvents.push(current); current = null; continue; }
        if (!current) continue;
        const parsed = parseLine(line);
        if (!parsed) continue;
        const { name, value } = parsed;
        if (name === 'DTSTART') current.dtstart = value;
        else if (name === 'DTEND') current.dtend = value;
        else if (name === 'SUMMARY') current.title = unescapeText(value);
        else if (name === 'DESCRIPTION') current.description = unescapeText(value);
        else if (name === 'LOCATION') current.location = unescapeText(value);
        else if (name === 'UID') current.uid = value;
        else if (name === 'STATUS') current.status = value.toUpperCase();
        else if (name === 'CATEGORIES') current.categories = unescapeText(value);
        else if (name === 'RRULE') {
            current.rrule = Object.fromEntries(value.split(';').map((pair) => {
                const [key, val] = pair.split('=');
                return [String(key || '').trim().toUpperCase(), String(val || '').trim()];
            }));
        }
    }

    const events = [];
    for (const raw of rawEvents) {
        if (raw.status === 'CANCELLED') continue;
        const start = parseIcsDate(raw.dtstart);
        if (!start || !DATE_KEY.test(start.date)) continue;
        const end = raw.dtend ? parseIcsDate(raw.dtend) : null;
        const base = {
            uid: raw.uid || `${start.date}-${raw.title || 'event'}`,
            date: start.date,
            endDate: end?.date || start.date,
            startTime: start.allDay ? '' : start.time,
            endTime: end && !end.allDay ? end.time : '',
            allDay: start.allDay,
            title: raw.title || 'Event',
            description: raw.description || '',
            location: raw.location || '',
            categories: raw.categories || '',
            rrule: raw.rrule || null,
        };
        base.type = detectType(base);
        for (const expanded of expandRule(base, from, to)) {
            if (expanded.date < from || expanded.date > to) continue;
            events.push(expanded);
        }
    }
    events.sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || '').localeCompare(b.startTime || ''));
    return events;
};

const timeLabel = (event) => {
    if (!event.startTime) return '';
    if (event.endTime && event.endTime !== event.startTime) return `${event.startTime} – ${event.endTime}`;
    return event.startTime;
};

/** Groups events into the shape the Calendar page already uses. */
const groupByDate = (events) => {
    const byDate = new Map();
    for (const event of events) {
        if (!event?.date) continue;
        if (!byDate.has(event.date)) byDate.set(event.date, { info: { date: event.date }, items: [] });
        byDate.get(event.date).items.push({
            title: event.title,
            type: event.type || 'event',
            time: event.time || '',
            subject: event.location || event.subject || '',
            ...(event.description ? { notes: event.description } : {}),
        });
    }
    return [...byDate.values()].sort((a, b) => a.info.date.localeCompare(b.info.date));
};

module.exports = {
    toFetchUrl,
    fetchIcs,
    parseIcs,
    groupByDate,
    timeLabel,
};
