const store = require('./store');

const TIME_ZONE = 'Australia/Sydney';
const PARTS = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
});
const DAY_MS = 86_400_000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

const sydneyDate = (at = new Date()) => {
    const values = Object.fromEntries(PARTS.formatToParts(at).map(({ type, value }) => [type, value]));
    return `${values.year}-${values.month}-${values.day}`;
};
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const dayTime = (date) => Date.parse(`${date}T00:00:00Z`);
const addDays = (date, days) => new Date(dayTime(date) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((dayTime(to) - dayTime(from)) / DAY_MS);
const weekdayOf = (date) => new Date(dayTime(date)).getUTCDay() || 7;

const dateList = (from, to, limit = 62) => {
    const keys = [];
    const end = dayTime(to);
    for (let i = 0; i < limit; i += 1) {
        const key = addDays(from, i);
        keys.push(key);
        if (dayTime(key) >= end) break;
    }
    return keys;
};

const dayNameFor = (cycleDay) => {
    if (!Number.isInteger(cycleDay) || cycleDay < 1 || cycleDay > 10) return `Day ${cycleDay}`;
    return `${WEEKDAYS[(cycleDay - 1) % 5]}${cycleDay > 5 ? 'B' : 'A'}`;
};

const splitKeys = (value) => String(value || '').split(',').map((part) => part.trim()).filter(Boolean);
const periodId = (value) => String(value ?? '').trim().slice(0, 8);
const clockOf = (value) => {
    const match = /^(\d{1,2}):(\d{2})/.exec(String(value || '').trim());
    if (!match) return '';
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59
        ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
        : '';
};

const yearFromCode = (classCode) => {
    const match = /^(\d{1,2})(?=\D|$)/.exec(String(classCode || '').trim());
    const year = match ? Number(match[1]) : null;
    return year >= 7 && year <= 12 ? year : null;
};

const normalizeEmail = (email) => {
    const normalized = String(email || '').trim().toLowerCase();
    return normalized || null;
};

const classNames = (classes) => new Map(
    classes.map((cls) => [cls.classCode, cls.className || cls.subjectCode || cls.classCode])
);

/** Cached per store revision, so the UI's burst of timetable requests hits the database once. */
const studentCache = new Map();

/** The student's classes and lessons, found by their email. Null when LISS has not sent them. */
const loadStudent = async (email) => {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail) return null;
    const revision = store.revision();
    const hit = studentCache.get(normalizedEmail);
    if (hit && hit.revision === revision) return hit.student;
    const read = async () => {
        const studentIds = await store.studentIdsByEmail(normalizedEmail);
        if (!studentIds.length) return null;
        const codes = await store.classCodesByStudents(studentIds);
        if (!codes.length) return null;
        const [classes, lessons] = await Promise.all([
            store.classesByCodes(codes),
            store.lessonsByClasses(codes),
        ]);
        return { codes, classes, lessons };
    };
    const student = await read();
    if (studentCache.size > 2000) studentCache.delete(studentCache.keys().next().value);
    studentCache.set(normalizedEmail, { revision, student });
    return student;
};

let bellCache = { revision: -1, rows: [] };
const loadBellTimes = async () => {
    const revision = store.revision();
    if (bellCache.revision !== revision) {
        bellCache = { revision, rows: await store.bellTimes() };
    }
    return bellCache.rows;
};

const titleCaseWord = (word) => word
    .split('-')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : ''))
    .join('-');

/** Formats "EDWARDS, Paula" as "P Edwards". */
const formatTeacherName = (value) => {
    const text = String(value || '').trim();
    if (!text) return '';
    const comma = text.indexOf(',');
    if (comma === -1) return text;
    const surname = text.slice(0, comma).trim().split(/\s+/).map(titleCaseWord).join(' ');
    const given = text.slice(comma + 1).trim();
    const initial = given ? given[0].toUpperCase() : '';
    if (!initial) return surname;
    return `${initial} ${surname}`;
};

const teacherNames = async (lessons, variations = []) => {
    const keys = [...new Set(
        [...lessons.map((lesson) => lesson.teacherId), ...variations.map((change) => change.teacherId)]
            .filter(Boolean)
            .flatMap(splitKeys)
    )];
    const rows = await store.teachersByKeys(keys);
    const names = new Map();
    for (const row of rows) {
        const displayName = formatTeacherName(row.displayName);
        names.set(row.teacherId, displayName);
        if (row.code) names.set(row.code, displayName);
    }
    return names;
};

const cycleDayFrom = (row) => {
    const day = Number(row?.DayNumber);
    return Number.isInteger(day) && day > 0 ? day : null;
};

/** What the provider's calendar says the date is, or the weekday in week A when it has said nothing. */
const cycleDayFor = (date, calendarRow) => {
    if (calendarRow) return cycleDayFrom(calendarRow);
    const weekday = weekdayOf(date);
    return weekday <= 5 ? weekday : null;
};

const toKind = (period, rawType) => {
    const type = typeof rawType === 'string' ? rawType.trim().toUpperCase() : '';
    if (type === 'T') return 'class';
    if (type === 'B' || type === 'R') return 'break';
    if (type === 'H' || type === 'RC') return 'home';
    const lower = String(period).toLowerCase();
    if (/recess|lunch|break/.test(lower)) return 'break';
    if (/roll|hive|home|tutor|assembly/.test(lower)) return 'home';
    return 'class';
};

const formatBellLabel = (period) => {
    const lunch = /^L(\d*)$/i.exec(period);
    if (lunch) return lunch[1] ? `Lunch ${lunch[1]}` : 'Lunch';
    const recess = /^R(\d*)$/i.exec(period);
    if (recess) return recess[1] ? `Recess ${recess[1]}` : 'Recess';
    return /^\d+$/.test(period) ? `Period ${period}` : period.slice(0, 24);
};

/** Turns the LISS bell rows into ordered slots for one day of the cycle. */
const bellSlots = (rows, cycleDay) => {
    const parsed = rows.map((row) => row.data).filter((row) => row && typeof row === 'object');
    if (!parsed.length) return null;
    const keyOf = (row) => (row.DayNumber !== undefined ? `n:${Number(row.DayNumber)}`
        : row.DayName !== undefined ? `s:${String(row.DayName)}` : '');
    const wanted = dayNameFor(cycleDay);
    const matching = parsed.filter((row) => (row.DayNumber !== undefined && Number(row.DayNumber) === cycleDay)
        || (row.DayName !== undefined && String(row.DayName) === wanted));
    const firstKey = parsed.map(keyOf).find(Boolean);
    const dayRows = matching.length ? matching : (firstKey ? parsed.filter((row) => keyOf(row) === firstKey) : parsed);

    const seen = new Set();
    const slots = [];
    for (const row of dayRows) {
        const period = row.Period === undefined || row.Period === null ? '' : String(row.Period).trim();
        const id = periodId(period);
        const start = clockOf(row.StartTime);
        const end = clockOf(row.EndTime);
        if (!id || !start || !end || end <= start || seen.has(id)) continue;
        seen.add(id);
        slots.push({
            id,
            label: formatBellLabel(period),
            kind: toKind(period, row.Type),
            start,
            end,
            type: typeof row.Type === 'string' ? row.Type : '',
        });
    }
    if (!slots.length) return null;
    return slots.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
};

/** Slots for a day: LISS bells, plus any class periods that only came with the timetable. */
const slotsForDay = (cycleDay, bellRows, lessons) => {
    const slots = bellSlots(bellRows, cycleDay) || [];
    const byId = new Map(slots.map((slot) => [slot.id, slot]));
    const derived = new Map();
    for (const lesson of lessons) {
        if (lesson.day !== cycleDay) continue;
        const id = periodId(lesson.period);
        if (!id || byId.has(id)) continue;
        const start = clockOf(lesson.startTime);
        const end = clockOf(lesson.endTime);
        const current = derived.get(id);
        derived.set(id, {
            id,
            label: /^\d+$/.test(id) ? `Period ${id}` : id,
            kind: 'class',
            start: current?.start && start ? (start < current.start ? start : current.start) : current?.start || start,
            end: current?.end && end ? (end > current.end ? end : current.end) : current?.end || end,
            type: 'T',
        });
    }
    for (const slot of derived.values()) slots.push(slot);
    if (!slots.length) return null;
    return slots.sort((a, b) => (a.start || '99:99').localeCompare(b.start || '99:99') || a.id.localeCompare(b.id, undefined, { numeric: true }));
};

const typeForKind = (kind) => (kind === 'break' ? 'R' : kind === 'home' ? 'H' : 'T');

/** Works out the room and teachers for one lesson, after any daily change. */
const resolveLesson = (lesson, change, staffNames) => {
    const baseTeacherKeys = splitKeys(lesson.teacherId);
    const changeTeacherKeys = splitKeys(change?.teacherId);
    const teacherKeys = changeTeacherKeys.length ? changeTeacherKeys : baseTeacherKeys;
    const baseRoom = lesson.room || null;
    const changeRoom = change?.room ? String(change.room).split(',')[0].trim() : null;
    return {
        teacherKeys,
        teachers: teacherKeys.map((key) => staffNames.get(key)).filter(Boolean),
        room: changeRoom || baseRoom,
        roomChanged: Boolean(changeRoom && changeRoom !== baseRoom),
        teacherChanged: Boolean(changeTeacherKeys.length && changeTeacherKeys.join(',') !== baseTeacherKeys.join(',')),
    };
};

const normalizeHexColour = (value) => {
    const hex = String(value || '').trim().replace(/^#/, '');
    return /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex.toUpperCase()}` : '';
};

const buildDay = ({ cycleDay, date, lessons, classes, names, staffNames, variations, bellRows, yearGroup }) => {
    const classColours = new Map(classes.map((cls) => [cls.classCode, normalizeHexColour(cls.colour)]));
    const slots = slotsForDay(cycleDay, bellRows, lessons);
    if (!slots) return null;
    const dayLessons = new Map();
    for (const lesson of lessons) {
        if (lesson.day !== cycleDay) continue;
        const period = periodId(lesson.period);
        if (period && !dayLessons.has(period)) dayLessons.set(period, lesson);
    }
    const changes = new Map(variations.map((change) => [`${change.classCode}:${periodId(change.period)}`, change]));

    const periods = slots.map((slot) => {
        const lesson = dayLessons.get(slot.id) || null;
        const entries = [];
        if (lesson) {
            const resolved = resolveLesson(lesson, changes.get(`${lesson.classCode}:${slot.id}`), staffNames);
            const entry = {
                classCode: lesson.classCode,
                courseName: names.get(lesson.classCode) || lesson.classCode,
                yearGroup: yearFromCode(lesson.classCode) ?? yearGroup ?? null,
                teacher: resolved.teachers.length
                    ? { firstName: '', lastName: resolved.teachers.join(', '), teacherCode: resolved.teacherKeys[0] || '' }
                    : null,
                roomCode: resolved.room || '',
            };
            const colour = classColours.get(lesson.classCode);
            if (colour) entry.colour = colour;
            if (resolved.roomChanged) entry.roomVariationType = 'ROOM';
            if (resolved.teacherChanged) entry.teacherVariationType = 'SUBSTITUTE';
            entries.push(entry);
        }
        return {
            period: slot.id,
            startTime: slot.start || '',
            endTime: slot.end || '',
            type: slot.type || typeForKind(slot.kind),
            status: 'NORMAL',
            bellKind: slot.kind,
            bellLabel: slot.label,
            classes: entries,
        };
    });

    return {
        ...(date ? { date } : {}),
        dayNumber: cycleDay,
        dayName: dayNameFor(cycleDay),
        bellPlanName: 'LISS',
        periods,
    };
};

const classListFor = (codes, names, yearGroup) => codes.map((classCode) => ({
    classCode,
    courseName: names.get(classCode) || classCode,
    yearGroup: yearFromCode(classCode) ?? yearGroup ?? null,
}));

/** The full cycle: each week A and B day with the student's classes. */
const buildComplete = async (student, user) => {
    const yearGroup = Number(user.yearGroup) || null;
    const names = classNames(student.classes);
    const [bellRows, staffNames] = await Promise.all([
        loadBellTimes(),
        teacherNames(student.lessons),
    ]);
    const timetable = [];
    for (let day = 1; day <= 10; day += 1) {
        const built = buildDay({
            cycleDay: day,
            lessons: student.lessons,
            classes: student.classes,
            names,
            staffNames,
            variations: [],
            bellRows,
            yearGroup,
        });
        if (built) timetable.push(built);
    }
    return {
        schemaVersion: 2,
        studentId: user.studentId ?? null,
        yearGroup,
        rollClass: null,
        classes: classListFor(student.codes, names, yearGroup),
        timetable,
    };
};

/** Dated days for the UI, with daily changes applied to the matching date only. */
const buildDays = async (student, user, from, to) => {
    if (!isDate(from) || !isDate(to) || to < from) return [];
    const last = addDays(from, Math.min(61, daysBetween(from, to)));
    const [variations, calendarRows, bellRows] = await Promise.all([
        store.variationsBetween(from, last),
        store.calendarBetween(from, last),
        loadBellTimes(),
    ]);
    const names = classNames(student.classes);
    const staffNames = await teacherNames(student.lessons, variations);
    const yearGroup = Number(user.yearGroup) || null;
    const calendar = new Map(calendarRows.map((row) => [row.id, row.data]));
    const variationsByDate = new Map();
    for (const change of variations) {
        if (!variationsByDate.has(change.date)) variationsByDate.set(change.date, []);
        variationsByDate.get(change.date).push(change);
    }

    const days = [];
    for (const date of dateList(from, last)) {
        const cycleDay = cycleDayFor(date, calendar.get(date));
        if (!cycleDay) continue;
        const built = buildDay({
            cycleDay,
            date,
            lessons: student.lessons,
            classes: student.classes,
            names,
            staffNames,
            variations: variationsByDate.get(date) || [],
            bellRows,
            yearGroup,
        });
        if (built) days.push(built);
    }
    return days;
};

/** The LISS-shaped timetable for one student, with the daily changes for the requested date. */
const getLissTimetable = async (email, yearGroup, requestedDate) => {
    const date = isDate(requestedDate) ? requestedDate : sydneyDate();
    const student = await loadStudent(email);
    if (!student) return null;
    const [variations, calendarRows] = await Promise.all([
        store.variationsBetween(date, date),
        store.calendarBetween(date, date),
    ]);
    const staffNames = await teacherNames(student.lessons, variations);
    const names = classNames(student.classes);
    const cycleDay = variations.length ? cycleDayFor(date, calendarRows[0]?.data) : null;
    const changes = new Map(variations.map((change) => [`${change.classCode}:${periodId(change.period)}`, change]));
    const subjectNames = [...new Set(student.lessons.map((lesson) => (names.get(lesson.classCode) ?? lesson.classCode).slice(0, 60)))];
    const subjectIds = new Map(subjectNames.map((name) => [
        name,
        name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'class',
    ]));

    return {
        yearGroup: Number(yearGroup) || 9,
        schoolYear: Number(date.slice(0, 4)),
        subjects: subjectNames.map((name, index) => ({
            id: subjectIds.get(name),
            name,
            short: name.slice(0, 12),
            colour: index % 12,
        })),
        lessons: student.lessons.map((lesson) => {
            const day = Math.max(1, lesson.day);
            const change = day === cycleDay ? changes.get(`${lesson.classCode}:${periodId(lesson.period)}`) : undefined;
            const subject = (names.get(lesson.classCode) ?? lesson.classCode).slice(0, 60);
            const resolved = resolveLesson(lesson, change, staffNames);
            return {
                week: day > 5 ? 'B' : 'A',
                weekday: ((day - 1) % 5) + 1,
                slotId: periodId(lesson.period),
                subjectId: subjectIds.get(subject),
                teacher: resolved.teachers.length ? resolved.teachers.join(', ') : null,
                room: resolved.room,
                ...(resolved.roomChanged ? { roomChanged: true } : {}),
                ...(resolved.teacherChanged ? { teacherChanged: true } : {}),
            };
        }),
    };
};

const queryRange = (req) => {
    const query = req.query || {};
    const nested = query.date && typeof query.date === 'object' ? query.date : {};
    return {
        after: String(nested.after ?? query['date[after]'] ?? ''),
        before: String(nested.before ?? query['date[before]'] ?? ''),
    };
};

/**
 * Answers the timetable subpaths the UI already asks for, or returns undefined so the caller
 * can use its default. This keeps the existing pages working from LISS data with no UI changes.
 */
const readPortal = async (req, subpath) => {
    if (!subpath.startsWith('timetable')) return undefined;
    const user = req.user || {};
    const student = await loadStudent(user.email);
    if (!student) return undefined;

    if (subpath === 'timetable') return buildComplete(student, user);

    if (subpath === 'timetable/classes') {
        const names = classNames(student.classes);
        return classListFor(student.codes, names, Number(user.yearGroup) || null);
    }

    if (subpath === 'timetable/dates') {
        const { after, before } = queryRange(req);
        return buildDays(student, user, after, before);
    }

    const single = /^timetable\/dates\/([^/]+)$/.exec(subpath);
    if (single) {
        const date = single[1];
        if (!isDate(date)) return null;
        const days = await buildDays(student, user, date, date);
        return days[0] || null;
    }

    return undefined;
};

module.exports = {
    getLissTimetable,
    readPortal,
    sydneyDate,
};
