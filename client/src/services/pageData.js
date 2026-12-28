import { format, getDay, addDays, startOfMonth, endOfMonth, parseISO } from 'date-fns';
import { fetchCalendarEvents, fetchTerms, readWebcalUrl } from './api';
import { loadSaved } from '../utils/pageCache';

const webcalTag = () => {
    let hash = 0;
    for (const char of readWebcalUrl()) hash = ((hash * 31) + char.charCodeAt(0)) | 0;
    return (hash >>> 0).toString(36);
};

export const termsPage = (year = new Date().getFullYear()) => ({
    key: `terms:v1:${year}`,
    load: () => fetchTerms(year)
});

const ymd = (v) => {
    const s = typeof v === 'string' ? v : v?.date;
    const m = typeof s === 'string' && s.match(/\d{4}-\d{2}-\d{2}/);
    return m ? m[0] : null;
};

const termSpans = (termsData) =>
    Object.values(termsData?.terms || {})
        .map(t => ({ start: ymd(t?.start) ?? ymd(t?.startDate), end: ymd(t?.end) ?? ymd(t?.endDate) }))
        .filter(t => t.start && t.end)
        .sort((a, b) => a.start.localeCompare(b.start));

const LAST_DAY_OF_TERM = /last\s+day\s+of\s+term/i;

const lastDayOfTermDates = (eventsData) => {
    if (!Array.isArray(eventsData)) return [];
    return [...new Set(eventsData.flatMap(group => {
        const date = ymd(group?.info?.date);
        if (!date || !(group?.items || []).some(item => item?.title && LAST_DAY_OF_TERM.test(item.title))) return [];
        return [date];
    }))].sort();
};

const afterCalendarTermEnd = (key, spans, eventsData) =>
    lastDayOfTermDates(eventsData).some(end => {
        if (key <= end) return false;
        const nextStart = spans.find(span => span.start > end)?.start;
        return !nextStart || key < nextStart;
    });

export const closureLabel = (date, termsData, eventsData = null) => {
    const dow = getDay(date);
    const isWeekend = dow === 0 || dow === 6;
    const key = format(date, 'yyyy-MM-dd');
    const spans = termSpans(termsData);
    const apiInTerm = spans.length > 0 && spans.some(t => key >= t.start && key <= t.end);
    const insideTerm = apiInTerm && !afterCalendarTermEnd(key, spans, eventsData);
    if (isWeekend && insideTerm) return null;
    if (!isWeekend) {
        const named = termsData?.publicHolidays?.[key] || termsData?.developmentDays?.[key];
        if (named) return named;
        if (eventsData) {
            const dayGroup = eventsData.find(e => e.info?.date === key);
            if (dayGroup?.items) {
                const devDayEvent = dayGroup.items.find(item =>
                    item.title && /school development day/i.test(item.title)
                );
                if (devDayEvent) return devDayEvent.title;
                const publicHolidayEvent = dayGroup.items.find(item =>
                    item.title && /public holiday/i.test(item.title)
                );
                if (publicHolidayEvent) return publicHolidayEvent.title;
            }
        }
    }
    if (spans.length === 0) return null;
    return insideTerm ? null : 'School holidays';
};

const TERM_END_WINDOW_DAYS = 21;

export const isNearTermEnd = (date, termsData) => {
    if (!termsData) return false;
    const dow = getDay(date);
    if (dow === 0 || dow === 6) return false;
    const key = format(date, 'yyyy-MM-dd');
    const span = termSpans(termsData).find(t => key >= t.start && key <= t.end);
    if (!span) return false;
    return key >= format(addDays(parseISO(span.end), -TERM_END_WINDOW_DAYS), 'yyyy-MM-dd');
};

export const monthEventsPage = (monthDate) => ({
    key: `month-events:v2:${format(startOfMonth(monthDate), 'yyyy-MM')}:${webcalTag()}`,
    load: () => fetchCalendarEvents(startOfMonth(monthDate), endOfMonth(monthDate))
});

export const isLastSchoolDayBeforeHolidays = (date, termsData, eventsData = null) => {
    if (!isNearTermEnd(date, termsData)) return false;
    if (closureLabel(date, termsData, eventsData) !== null) return false;
    for (let offset = 1; offset <= 21; offset++) {
        const label = closureLabel(addDays(date, offset), termsData, eventsData);
        if (label === 'School holidays') return true;
        if (label === null) return false;
    }
    return false;
};

export const loadMonthEvents = (monthDate) => {
    const page = monthEventsPage(monthDate);
    return loadSaved(page.key, page.load);
};

export const calendarPage = (studentId, monthDate) => ({
    key: `calendar:v2:${studentId}:${format(monthDate, 'yyyy-MM')}:${webcalTag()}`,
    load: () => loadMonthEvents(monthDate)
});
