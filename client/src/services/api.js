import { format } from 'date-fns';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { hasCycleClasses, isV2Day, normalizeV2Complete, normalizeV2Day, rememberSubjectColours } from '../utils/timetable';
import { clearPageCache, noteTrouble, setServingCachedData, track, troubleSince } from '../utils/pageCache';
import { isFresh, timetableAge, TODAY } from '../utils/freshness';
export { onCachedDataChange } from '../utils/pageCache';

const SYSTEM_API_URL = import.meta.env.VITE_ADMIN_API_URL || '/api';

const PRIVATE_CACHES = ['app-data'];
const clearOfflineData = async () => {
    dayCache.clear();
    clearPageCache();
    try { localStorage.removeItem(SAVED_DAYS_KEY); } catch {}
    try {
        if (!('caches' in window)) return;
        await Promise.all(PRIVATE_CACHES.map(name => caches.delete(name)));
    } catch {
    }
};

const timedFetch = async (url, options = {}, timeoutMs) => {
    const limit = timeoutMs ?? 20000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limit);
    let response;
    try {
        response = await fetch(url, { ...options, signal: controller.signal });
    } catch (error) {
        noteTrouble();
        if (error?.name === 'AbortError') throw new Error(`Request timed out after ${Math.round(limit / 1000)}s`);
        throw error;
    } finally {
        clearTimeout(timer);
    }
    const servedFromCache = !!response.headers.get('X-Synchron-Cached');
    if (servedFromCache || response.status >= 500 || [401, 408, 429].includes(response.status)) noteTrouble();
    if (servedFromCache) setServingCachedData(true);
    else if (response.ok) setServingCachedData(false);
    return response;
};

// Email-code sign-in. The session lives under neutral keys so the rest of the app keeps the same shape.
export const SESSION_TOKEN_KEY = 'synchron_session_token';

const saveSession = (token, user) => {
    localStorage.setItem(SESSION_TOKEN_KEY, token);
    localStorage.setItem('cached_user', JSON.stringify(user));
};

/** A new sign-in starts clean, so the previous student's saved data is never read. */
const completeSignIn = async ({ token, user }) => {
    const theme = localStorage.getItem('theme');
    localStorage.clear();
    if (theme) localStorage.setItem('theme', theme);
    await clearOfflineData();
    saveSession(token, user);
    return user;
};

const authRequest = async (path, body) => {
    const response = await timedFetch(`${SYSTEM_API_URL}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.message || data.error || `Sign-in failed (${response.status})`);
        error.code = data.code || '';
        error.status = response.status;
        error.data = data;
        throw error;
    }
    return data;
};

export const sendOtp = (email) => authRequest('/auth/otp/send', { email });

export const verifyOtp = async (email, otp) => {
    const data = await authRequest('/auth/otp/verify', { email, otp });
    return completeSignIn(data);
};

const authedRequest = async (path, { method = 'GET', body } = {}) => {
    const token = await getValidAccessToken();
    if (!token) {
        const error = new Error('Sign in required.');
        error.code = 'UNAUTHORIZED';
        error.status = 401;
        throw error;
    }
    const response = await timedFetch(`${SYSTEM_API_URL}${path}`, {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.message || data.error || `Request failed (${response.status})`);
        error.code = data.code || '';
        error.status = response.status;
        error.data = data;
        throw error;
    }
    return data;
};

export const fetchPasskeys = async () => {
    const data = await authedRequest('/auth/passkeys');
    return data.passkeys || [];
};

export const registerPasskey = async (name = 'Passkey') => {
    const { challengeId, options } = await authedRequest('/auth/passkeys/register/options', { method: 'POST', body: {} });
    const response = await startRegistration({ optionsJSON: options });
    return authedRequest('/auth/passkeys/register/verify', { method: 'POST', body: { challengeId, response, name } });
};

export const removePasskey = (id) => authedRequest(`/auth/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const signInWithPasskey = async () => {
    const { challengeId, options } = await authRequest('/auth/passkeys/sign-in/options', {});
    const response = await startAuthentication({ optionsJSON: options });
    const data = await authRequest('/auth/passkeys/sign-in/verify', { challengeId, response });
    return completeSignIn(data);
};

/** Plain messages for errors the browser raises for passkeys. */
export const passkeyBrowserMessage = (error, { signIn = false } = {}) => {
    if (error?.name === 'NotAllowedError') return signIn ? 'Passkey sign-in was cancelled or timed out. Try again or use an email code.' : 'Passkey setup was cancelled or timed out.';
    if (error?.name === 'InvalidStateError') return 'This device already has a passkey for Synchron.';
    if (error?.name === 'NotSupportedError') return signIn ? 'Passkeys are not available in this browser. Use your email instead.' : 'Passkeys are not available in this browser.';
    if (error?.name === 'SecurityError') return 'Passkeys need a site address like localhost or a domain name. Open the app there and try again.';
    return '';
};

// Re-open the sign-in screen for someone whose session has ended.
export const performLogin = () => {
    localStorage.removeItem(SESSION_TOKEN_KEY);
    localStorage.removeItem('cached_user');
    window.location.href = '/';
};

export const checkAuthState = () => true;
export const exchangeToken = async () => {
    throw new Error('Email sign-in is handled on the landing page.');
};

const getAccessToken = () => localStorage.getItem(SESSION_TOKEN_KEY);
export const isScopeOutdated = () => false;
export const refreshAccessToken = async () => getAccessToken();
export const getValidAccessToken = async () => getAccessToken();
export const logout = (redirectToLogin = false) => {
    const theme = localStorage.getItem('theme');
    const token = getAccessToken();
    if (token) {
        fetch(`${SYSTEM_API_URL}/auth/logout`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            keepalive: true
        }).catch(() => {});
    }
    localStorage.clear();
    if (theme) localStorage.setItem('theme', theme);
    clearOfflineData().finally(() => {
        window.location.href = '/';
    });
};

export const isAuthenticated = () => !!getAccessToken();

const DAY_CACHE_LIMIT = 120;
const dayCache = new Map();
const rangeInFlight = new Map();
const sydneyDateKey = (date) => {
    const parts = new Intl.DateTimeFormat('en-AU', {
        timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${values.year}-${values.month}-${values.day}`;
};
const dayKey = (date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? date
    : sydneyDateKey(date || new Date());
const shiftDayKey = (key, offsetDays) => {
    const d = new Date(`${key}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + offsetDays);
    return d.toISOString().slice(0, 10);
};
const mondayToSundayRange = (key) => {
    const weekday = new Date(`${key}T00:00:00Z`).getUTCDay();
    const from = shiftDayKey(key, -((weekday + 6) % 7));
    return [from, shiftDayKey(from, 6)];
};
const enumerateDayKeys = (fromKey, toKey) => {
    const keys = [];
    const cur = new Date(`${fromKey}T00:00:00Z`);
    const end = new Date(`${toKey}T00:00:00Z`);
    for (let i = 0; cur <= end && i < 62; i++) {
        keys.push(cur.toISOString().slice(0, 10));
        cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return keys;
};
const sydneyMinutesOfDay = (date) => {
    const parts = new Intl.DateTimeFormat('en-AU', {
        timeZone: 'Australia/Sydney', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return Number(values.hour) * 60 + Number(values.minute);
};
const resolveStudentId = (studentId) => {
    if (studentId) return String(studentId);
    try {
        const cached = JSON.parse(localStorage.getItem('cached_user') || 'null');
        return cached?.studentId ? String(cached.studentId) : null;
    } catch {
        return null;
    }
};
const emptyDay = (date) => ({
    date,
    dayNumber: null,
    dayName: '',
    bellPlanName: '',
    periods: [],
    subjects: {},
});

export const peekDayTimetable = (date) => dayCache.get(dayKey(date))?.data ?? null;

// The next school day can change right up until the bell; days further off are good until tomorrow.
const isDayFresh = (key, now = Date.now()) => {
    const today = dayKey(new Date(now));
    const next = peekNextSchoolDay();
    const soon = key === today || (next && key === format(next, 'yyyy-MM-dd'));
    return isFresh(dayCache.get(key), soon ? timetableAge(now) : TODAY, now);
};

export const isTimetableFresh = () => isDayFresh(dayKey(new Date()));

// Most of the app wants some part of this week and the next two, so they're always asked for
// together: whoever asks first saves everyone else a request.
const COMING_DAYS = 20;
const widenRange = (fromKey, toKey) => {
    const [monday] = mondayToSundayRange(dayKey(new Date()));
    const last = shiftDayKey(monday, COMING_DAYS);
    return fromKey >= monday && toKey <= last ? [monday, last] : [fromKey, toKey];
};

export const fetchDayTimetableRange = (from, to, { studentId, fresh = false, widen = true } = {}) => {
    const id = resolveStudentId(studentId);
    if (!id) return Promise.reject(new Error('No student ID available'));
    const wanted = enumerateDayKeys(dayKey(from), dayKey(to));
    if (!fresh && wanted.length && wanted.every(key => isDayFresh(key))) {
        return Promise.resolve(new Map(wanted.map(key => [key, dayCache.get(key).data])));
    }
    const [fromKey, toKey] = widen
        ? widenRange(dayKey(from), dayKey(to))
        : [dayKey(from), dayKey(to)];
    const keys = enumerateDayKeys(fromKey, toKey);
    const rangeKey = `${id}:${fromKey}:${toKey}`;
    if (rangeInFlight.has(rangeKey)) return rangeInFlight.get(rangeKey);

    const query = new URLSearchParams({
        'date[after]': fromKey,
        'date[before]': toKey,
        _itemsPerPage: '60',
    });
    const hadTrouble = troubleSince();
    const request = fetchFromBackend(`/students/${encodeURIComponent(id)}/timetable/dates?${query.toString()}`)
        .then(data => {
            const partial = hadTrouble();
            const byDate = new Map();
            listItems(data).forEach(item => {
                const normalized = normalizeV2Day(item);
                if (normalized?.date) {
                    byDate.set(normalized.date, rememberDay(normalized.date, normalized, partial));
                }
            });
            keys.forEach(k => {
                if (!byDate.has(k)) {
                    byDate.set(k, rememberDay(k, emptyDay(k), partial));
                }
            });
            return byDate;
        })
        .finally(() => rangeInFlight.delete(rangeKey));
    rangeInFlight.set(rangeKey, request);
    return track(request);
};

export const fetchDayTimetable = (date, { fresh = false, studentId } = {}) => {
    const key = dayKey(date);
    const hit = dayCache.get(key);
    if (!fresh && isDayFresh(key)) return Promise.resolve(hit.data);
    const [fromKey, toKey] = mondayToSundayRange(key);
    return fetchDayTimetableRange(fromKey, toKey, { studentId, fresh })
        .then(byDate => byDate.get(key) || emptyDay(key));
};

const resolveStudentYear = () => {
    try {
        const cached = JSON.parse(localStorage.getItem('cached_user') || 'null');
        const year = Number(cached?.yearGroup);
        return Number.isInteger(year) && year > 0 ? year : null;
    } catch {
        return null;
    }
};

const rememberDay = (key, data, partial) => {
    rememberSubjectColours(data, resolveStudentYear());
    dayCache.delete(key);
    dayCache.set(key, { data, at: Date.now(), ...(partial ? { partial } : {}) });
    if (dayCache.size > DAY_CACHE_LIMIT) dayCache.delete(dayCache.keys().next().value);
    saveDaysSoon();
    return data;
};

const SAVED_DAYS_KEY = 'day_cache:v3';
const savedDayWindow = () => [dayKey(new Date(Date.now() - 7 * 864e5)), dayKey(new Date(Date.now() + 36 * 864e5))];
let saveDaysTimer = null;
const saveDaysSoon = () => {
    clearTimeout(saveDaysTimer);
    saveDaysTimer = setTimeout(() => {
        const [from, to] = savedDayWindow();
        const saved = {};
        [...dayCache.keys()].filter(k => k >= from && k <= to).sort().forEach(k => { saved[k] = dayCache.get(k); });
        try {
            localStorage.setItem(SAVED_DAYS_KEY, JSON.stringify(saved));
        } catch {
        }
    }, 1000);
};
const loadSavedDays = () => {
    try {
        const saved = JSON.parse(localStorage.getItem(SAVED_DAYS_KEY) || '{}');
        const [from, to] = savedDayWindow();
        Object.entries(saved).forEach(([k, entry]) => {
            if (k >= from && k <= to && isV2Day(entry?.data) && !dayCache.has(k)) {
                dayCache.set(k, { data: entry.data, at: Number(entry.at) || 0, ...(entry.partial ? { partial: true } : {}) });
            }
        });
    } catch {
    }
};
loadSavedDays();

const minutesOf = (time) => {
    const [h, m] = String(time || '').split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};

const isUpcomingSchoolDay = (key, data, today, nowMinutes) => {
    if (!data || !Array.isArray(data.periods) || data.periods.length === 0) return false;
    if (key === today) {
        const lastBell = Math.max(...data.periods.map(p => minutesOf(p.endTime) ?? minutesOf(p.time) ?? -1));
        if (nowMinutes >= lastBell) return false;
    }
    return true;
};

export const peekNextSchoolDay = () => {
    const now = new Date();
    const today = dayKey(now);
    const nowMinutes = sydneyMinutesOfDay(now);
    for (const key of [...dayCache.keys()].filter(k => k >= today).sort()) {
        const data = dayCache.get(key)?.data;
        if (isUpcomingSchoolDay(key, data, today, nowMinutes)) {
            return new Date(`${key}T00:00`);
        }
    }
    return null;
};

let nextSchoolDayRequest = null;
export const fetchNextSchoolDay = (studentId) => {
    const id = resolveStudentId(studentId);
    if (!id) return Promise.reject(new Error('No student ID available'));
    if (nextSchoolDayRequest) return nextSchoolDayRequest;
    const now = new Date();
    const today = dayKey(now);
    const nowMinutes = sydneyMinutesOfDay(now);

    const findIn = (byDate) => {
        const match = [...byDate.keys()]
            .filter(k => k >= today)
            .sort()
            .find(k => isUpcomingSchoolDay(k, byDate.get(k), today, nowMinutes));
        return match ? { date: new Date(`${match}T00:00`), data: byDate.get(match) } : null;
    };

    nextSchoolDayRequest = fetchDayTimetableRange(today, shiftDayKey(today, 14), { studentId: id })
        .then(byDate => findIn(byDate) || fetchDayTimetableRange(shiftDayKey(today, 15), shiftDayKey(today, 35), { studentId: id }).then(findIn))
        .then(found => found || { date: new Date(`${today}T00:00`), data: null })
        .finally(() => { nextSchoolDayRequest = null; });
    return nextSchoolDayRequest;
};

export const fetchCompleteTimetable = async (studentId) => {
    const id = resolveStudentId(studentId);
    if (!id) throw new Error('No student ID available');
    const today = dayKey(new Date());
    const year = Number(today.slice(0, 4));
    const [raw, classesRaw] = await Promise.all([
        fetchFromBackend(`/students/${encodeURIComponent(id)}/timetable`).catch(() => null),
        fetchFromBackend(`/students/${encodeURIComponent(id)}/timetable/classes?context=${year}&_itemsPerPage=100`).catch(() => null),
    ]);
    const mergedRaw = {
        ...(raw && typeof raw === 'object' ? raw : {}),
        classes: [...(Array.isArray(raw?.classes) ? raw.classes : []), ...listItems(classesRaw)],
    };
    const normalized = normalizeV2Complete(mergedRaw);
    if (!hasCycleClasses(normalized.days)) {
        // The full timetable came back empty or without classes: rebuild the cycle from
        // dated days instead, looking far enough ahead to reach the next term in the holidays.
        const templateDays = normalized.days;
        normalized.days = {};
        // The last three weeks and the next two always hold a whole cycle, and most of it is already here.
        const ranges = [[[-21, -1], [0, 14]], [[15, 70]]];
        for (const range of ranges) {
            const found = await Promise.all(range.map(([from, to]) =>
                fetchDayTimetableRange(shiftDayKey(today, from), shiftDayKey(today, to), { studentId: id }).catch(() => new Map())));
            const byDate = new Map(found.flatMap(days => [...days]));
            byDate.forEach(day => {
                if (day?.dayNumber == null || !Array.isArray(day.periods) || day.periods.length === 0) return;
                if (!normalized.days[day.dayNumber]) normalized.days[day.dayNumber] = day;
                Object.assign(normalized.subjects, day.subjects);
            });
            if (hasCycleClasses(normalized.days)) break;
        }
        if (!hasCycleClasses(normalized.days)) normalized.days = templateDays;
    }
    if (!raw && Object.keys(normalized.days).length === 0 && Object.keys(normalized.subjects).length === 0) {
        throw new Error('Complete timetable unavailable');
    }
    rememberSubjectColours(normalized, normalized.yearGroup ?? resolveStudentYear());
    return normalized;
};

export const fetchUserInfo = async () => {
    const token = await getValidAccessToken();
    const response = await timedFetch(`${SYSTEM_API_URL}/auth/me`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    if (!response.ok) {
        const error = new Error(`Failed to fetch user info (${response.status})`);
        error.status = response.status;
        throw error;
    }
    return response.json();
};

export const WEBCAL_STORAGE_KEY = 'calendar_webcal_url';
export const readWebcalUrl = () => {
    try {
        return localStorage.getItem(WEBCAL_STORAGE_KEY) || '';
    } catch {
        return '';
    }
};

export const fetchCalendarEvents = async (from, to) => {
    const params = new URLSearchParams();
    if (from) params.append('from', format(from, 'yyyy-MM-dd'));
    if (to) params.append('to', format(to, 'yyyy-MM-dd'));
    const webcalUrl = readWebcalUrl();
    if (webcalUrl) params.append('url', webcalUrl);
    return fetchFromBackend(`/calendar/events?${params.toString()}`);
};

export const fetchTerms = async () => ({ terms: {} });

/** Everything the server has to say in one go: status, announcements, replies, role and settings. */
export const fetchUpdates = async () => {
    const token = await getValidAccessToken();
    if (!token) throw new Error('No access token');
    const response = await timedFetch(`${SYSTEM_API_URL}/updates`, { headers: { Authorization: `Bearer ${token}` } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        if (response.status === 401) window.dispatchEvent(new Event('synchron:reauth-required'));
        const error = new Error(data.error_description || data.error || `Updates failed: ${response.status}`);
        error.status = response.status;
        throw error;
    }
    return data;
};

export const fetchSystemStatus = async () => {
    try {
        const response = await timedFetch(`${SYSTEM_API_URL}/system/status`, {
            signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) return null;
        return await response.json();
    } catch {
        return null;
    }
};

async function fetchFromBackend(endpoint) {
    const token = await getValidAccessToken();
    const headers = {};
    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }
    const response = await timedFetch(`${SYSTEM_API_URL}${endpoint}`, { headers });
    if (!response.ok) {
        throw new Error(`Backend API Error ${response.status}: ${endpoint}`);
    }
    return response.json();
}

export const fetchStudentEnrolments = (studentId, schoolYear) =>
    fetchFromBackend(`/students/${encodeURIComponent(studentId)}/enrolments?context=${encodeURIComponent(schoolYear)}`);
export const fetchTransitStops = (query) => fetchFromBackend(`/transit/stops?query=${encodeURIComponent(query)}`);
export const planTransitTrip = (origin, destination, when, arriveBy = false, modes = []) => {
    const params = new URLSearchParams();
    params.set('origin', origin);
    params.set('destination', destination);
    if (when) params.set('when', when);
    if (arriveBy) params.set('arriveBy', '1');
    if (modes.length) params.set('modes', modes.join(','));
    return fetchFromBackend(`/transit/plan?${params.toString()}`);
};
const listItems = (data) => (Array.isArray(data?.member) ? data.member : Array.isArray(data) ? data : []);

export const saveUserPreferences = async (studentId, preferences) => {
    const token = await getValidAccessToken();
    const headers = { 'Content-Type': 'application/json' };
    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }
    const response = await timedFetch(`${SYSTEM_API_URL}/users/${studentId}/preferences`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ preferences })
    });
    if (!response.ok) {
        throw new Error(`Failed to save preferences: ${response.status}`);
    }
    return response.json();
};

export const fetchDeletionRequest = async () => {
    const token = await getValidAccessToken();
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const response = await timedFetch(`${SYSTEM_API_URL}/privacy/deletion-request`, { headers });
    if (!response.ok) {
        throw new Error(`Failed to fetch deletion request: ${response.status}`);
    }
    return response.json();
};

export const requestDataDeletion = async () => {
    const token = await getValidAccessToken();
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const response = await timedFetch(`${SYSTEM_API_URL}/privacy/deletion-request`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ confirmation: 'CONFIRM' })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.error || `Failed to request data deletion: ${response.status}`);
    }
    return data;
};

const canvasRequest = async (path, { method = 'GET', body } = {}) => {
    const token = await getValidAccessToken();
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await timedFetch(`${SYSTEM_API_URL}/canvas-links${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.message || data.error || `Canvas links request failed (${response.status})`);
        error.status = response.status;
        error.data = data;
        throw error;
    }
    return data;
};

export const fetchCanvasLinks = () => canvasRequest('');

export const saveCanvasLink = (className, url, classKey, confirmDuplicate = false) =>
    canvasRequest(`/${encodeURIComponent(className)}`, { method: 'PUT', body: { url, classKey, confirmDuplicate } });

export const deleteCanvasLink = (className) =>
    canvasRequest(`/${encodeURIComponent(className)}`, { method: 'DELETE' });

export const deleteAllCanvasLinks = () => canvasRequest('', { method: 'DELETE' });

export const importCanvasLinks = (links) => canvasRequest('/import', { method: 'POST', body: { links } });

export const fetchCommunityCanvasLinks = (classKeys = []) =>
    canvasRequest(`/community?classes=${encodeURIComponent(classKeys.join(','))}`);

export const voteCanvasLink = (id, vote) =>
    canvasRequest(`/community/${encodeURIComponent(id)}/vote`, { method: 'POST', body: { vote } });

export const fetchLinkNotifications = () => canvasRequest('/notifications');

export const markLinkNotificationsRead = () => canvasRequest('/notifications/read', { method: 'POST' });

export const dismissBroadcastNotification = async (id) => {
    const token = await getValidAccessToken();
    const response = await timedFetch(`${SYSTEM_API_URL}/broadcast/notifications/${encodeURIComponent(id)}/dismiss`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    if (!response.ok) {
        throw new Error(`Failed to dismiss notification: ${response.status}`);
    }
};

export const fetchBuildNotes = async () => {
    const response = await timedFetch(`${SYSTEM_API_URL}/build-notes`);
    if (!response.ok) throw new Error(`Failed to fetch build notes: ${response.status}`);
    const data = await response.json();
    return data?.notes || [];
};

export const fetchTasks = async () => (await authedRequest('/tasks')).tasks || [];
export const saveTask = (task) => authedRequest(`/tasks/${encodeURIComponent(task.id)}`, { method: 'PUT', body: task });
export const deleteTask = (id) => authedRequest(`/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
