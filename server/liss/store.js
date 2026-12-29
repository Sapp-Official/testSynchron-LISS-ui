const crypto = require('crypto');
const db = require('../db');

const BATCH_SIZE = 500;

const getHmacSecret = () => process.env.HMAC_SECRET || process.env.LISS_HMAC_SALT || 'liss-dev-secret';
const hashIdentifier = (value) => crypto
    .createHmac('sha256', getHmacSecret())
    .update(String(value).trim().toLowerCase())
    .digest('hex');

/** Memory store, used when Postgres is not configured, so the receiver works out of the box. */
/** Goes up on every LISS write, so in-process caches know when to re-read. */
let revision = 0;
const bump = () => { revision += 1; };

let memory = null;
const state = () => (memory ??= {
    teachers: new Map(),
    rooms: new Map(),
    students: new Map(),
    memberships: new Map(),
    classes: new Map(),
    lessons: new Map(),
    variations: new Map(),
    bellTimes: [],
    calendar: new Map(),
    events: new Map(),
    families: new Map(),
});

const chunks = (values, size = BATCH_SIZE) => Array.from(
    { length: Math.ceil(values.length / size) },
    (_, index) => values.slice(index * size, (index + 1) * size)
);

const membershipKey = (row) => `${row.studentIdHash}\u0000${row.classCode}`;
const lessonKey = (row) => `${row.classCode}\u0000${row.day}\u0000${row.period}`;
const variationKey = (row) => `${row.date}\u0000${row.period}\u0000${row.classCode}`;

/** Inserts rows in batches. Column names and table names come from this module, never from a request. */
async function insertRows(client, table, columns, rows, conflict = '') {
    const names = columns.map(([column]) => column).join(', ');
    for (const batch of chunks(rows)) {
        const params = [];
        const tuples = batch.map((row) => `(${columns.map(([column, key, serialize]) => {
            params.push(serialize ? serialize(row[key]) : row[key]);
            return `$${params.length}`;
        }).join(', ')})`);
        await client.query(`INSERT INTO ${table} (${names}) VALUES ${tuples.join(', ')} ${conflict}`, params);
    }
}

const teacherColumns = [['teacher_id', 'teacherId'], ['code', 'code'], ['display_name', 'displayName']];
const roomColumns = [['room_id', 'roomId'], ['data', 'data', JSON.stringify]];
const studentColumns = [['student_id_hash', 'studentIdHash'], ['email_hash', 'emailHash']];
const membershipColumns = [['student_id_hash', 'studentIdHash'], ['class_code', 'classCode']];
const classColumns = [['class_code', 'classCode'], ['class_name', 'className'], ['subject_code', 'subjectCode'], ['colour', 'colour']];
const lessonColumns = [['class_code', 'classCode'], ['day', 'day'], ['period', 'period'], ['start_time', 'startTime'], ['end_time', 'endTime'], ['room', 'room'], ['teacher_id', 'teacherId']];
const variationColumns = [['date', 'date'], ['period', 'period'], ['class_code', 'classCode'], ['room', 'room'], ['teacher_id', 'teacherId'], ['replacing', 'replacing']];
const bellColumns = [['id', 'id'], ['data', 'data', JSON.stringify]];
const calendarColumns = [['id', 'id'], ['data', 'data', JSON.stringify]];
const eventColumns = [['id', 'id'], ['start_date', 'startDate'], ['end_date', 'endDate'], ['data', 'data', JSON.stringify]];
const familyColumns = [['code', 'code'], ['data', 'data', JSON.stringify]];

async function saveTeachers(rows) {
    if (!rows.length) return;
    if (!db.hasDb()) {
        const current = state();
        const teachers = new Map(current.teachers);
        rows.forEach((row) => teachers.set(row.teacherId, row));
        memory = { ...current, teachers };
        bump();
        return;
    }
    await db.withTransaction((client) => insertRows(
        client,
        'liss_teachers',
        teacherColumns,
        rows,
        'ON CONFLICT (teacher_id) DO UPDATE SET code = EXCLUDED.code, display_name = EXCLUDED.display_name'
    ));
    bump();
}

async function saveRooms(rows) {
    if (!rows.length) return;
    if (!db.hasDb()) {
        const current = state();
        const rooms = new Map(current.rooms);
        rows.forEach((row) => rooms.set(row.roomId, row));
        memory = { ...current, rooms };
        bump();
        return;
    }
    await db.withTransaction((client) => insertRows(
        client,
        'liss_rooms',
        roomColumns,
        rows,
        'ON CONFLICT (room_id) DO UPDATE SET data = EXCLUDED.data'
    ));
    bump();
}

async function saveStudents(rows) {
    if (!rows.length) return;
    const hashedRows = rows.map((row) => ({
        studentIdHash: hashIdentifier(row.studentId),
        emailHash: hashIdentifier(row.email),
    }));
    if (!db.hasDb()) {
        const current = state();
        const students = new Map(current.students);
        hashedRows.forEach((row) => students.set(row.studentIdHash, row));
        memory = { ...current, students };
        bump();
        return;
    }
    await db.withTransaction((client) => insertRows(
        client,
        'liss_student_identities',
        studentColumns,
        hashedRows,
        'ON CONFLICT (student_id_hash) DO UPDATE SET email_hash = EXCLUDED.email_hash'
    ));
    bump();
}

async function saveClasses(rows) {
    if (!rows.length) return;
    if (!db.hasDb()) {
        const current = state();
        const classes = new Map(current.classes);
        rows.forEach((row) => classes.set(row.classCode, row));
        memory = { ...current, classes };
        bump();
        return;
    }
    await db.withTransaction((client) => insertRows(
        client,
        'liss_classes',
        classColumns,
        rows,
        'ON CONFLICT (class_code) DO UPDATE SET class_name = EXCLUDED.class_name, subject_code = EXCLUDED.subject_code, colour = EXCLUDED.colour'
    ));
    bump();
}

async function saveCalendar(rows) {
    if (!rows.length) return;
    if (!db.hasDb()) {
        const current = state();
        const calendar = new Map(current.calendar);
        rows.forEach((row) => calendar.set(row.id, row));
        memory = { ...current, calendar };
        bump();
        return;
    }
    await db.withTransaction((client) => insertRows(
        client,
        'liss_calendar',
        calendarColumns,
        rows,
        'ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data'
    ));
    bump();
}

async function saveFamilies(rows) {
    if (!rows.length) return;
    if (!db.hasDb()) {
        const current = state();
        const families = new Map(current.families);
        rows.forEach((row) => families.set(row.code, row));
        memory = { ...current, families };
        bump();
        return;
    }
    await db.withTransaction((client) => insertRows(
        client,
        'liss_families',
        familyColumns,
        rows,
        'ON CONFLICT (code) DO UPDATE SET data = EXCLUDED.data'
    ));
    bump();
}

/** Replaces the events overlapping the date range, the same way the other LISS snapshots work. */
async function replaceEvents(startDate, endDate, rows) {
    if (!db.hasDb()) {
        const current = state();
        const events = new Map(current.events);
        for (const [key, row] of events) {
            if (row.endDate >= startDate && row.startDate <= endDate) events.delete(key);
        }
        rows.forEach((row) => events.set(row.id, row));
        memory = { ...current, events };
        bump();
        return;
    }
    await db.withTransaction(async (client) => {
        await client.query('DELETE FROM liss_events WHERE end_date >= $1 AND start_date <= $2', [startDate, endDate]);
        await insertRows(client, 'liss_events', eventColumns, rows, 'ON CONFLICT (id) DO UPDATE SET start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, data = EXCLUDED.data');
    });
    bump();
}

/** Replaces the classes of the mentioned students, and leaves everyone else alone. */
async function replaceMemberships(studentIds, rows) {
    const hashedStudentIds = studentIds.map(hashIdentifier);
    const hashedRows = rows.map((row) => ({
        studentIdHash: hashIdentifier(row.studentId),
        classCode: row.classCode,
    }));
    if (!db.hasDb()) {
        const current = state();
        const mentioned = new Set(hashedStudentIds);
        const memberships = new Map(current.memberships);
        for (const [key, row] of memberships) {
            if (mentioned.has(row.studentIdHash)) memberships.delete(key);
        }
        hashedRows.forEach((row) => memberships.set(membershipKey(row), row));
        memory = { ...current, memberships };
        bump();
        return;
    }
    await db.withTransaction(async (client) => {
        for (const batch of chunks(hashedStudentIds)) {
            await client.query('DELETE FROM liss_class_memberships WHERE student_id_hash = ANY($1::text[])', [batch]);
        }
        await insertRows(client, 'liss_class_memberships', membershipColumns, hashedRows, 'ON CONFLICT DO NOTHING');
    });
    bump();
}

/** Adds and removes a few classes for one student, for liss.changeClassMembership. */
async function changeMemberships(studentId, outOfClasses, intoClasses) {
    const studentIdHash = hashIdentifier(studentId);
    if (!db.hasDb()) {
        const current = state();
        const memberships = new Map(current.memberships);
        for (const classCode of outOfClasses) {
            memberships.delete(membershipKey({ studentIdHash, classCode }));
        }
        for (const classCode of intoClasses) {
            const row = { studentIdHash, classCode };
            memberships.set(membershipKey(row), row);
        }
        memory = { ...current, memberships };
        bump();
        return;
    }
    await db.withTransaction(async (client) => {
        if (outOfClasses.length) {
            await client.query(
                'DELETE FROM liss_class_memberships WHERE student_id_hash = $1 AND class_code = ANY($2::text[])',
                [studentIdHash, outOfClasses]
            );
        }
        if (intoClasses.length) {
            await insertRows(
                client,
                'liss_class_memberships',
                membershipColumns,
                intoClasses.map((classCode) => ({ studentIdHash, classCode })),
                'ON CONFLICT DO NOTHING'
            );
        }
    });
    bump();
}

async function replaceTimetable(rows) {
    if (!db.hasDb()) {
        const current = state();
        memory = { ...current, lessons: new Map(rows.map((row) => [lessonKey(row), row])) };
        bump();
        return;
    }
    await db.withTransaction(async (client) => {
        await client.query('DELETE FROM liss_timetable_lessons');
        await insertRows(client, 'liss_timetable_lessons', lessonColumns, rows);
    });
    bump();
}

/** Replaces daily changes only between the two dates, including clearing dates with no changes. */
async function replaceVariations(startDate, endDate, rows) {
    if (!db.hasDb()) {
        const current = state();
        const variations = new Map(current.variations);
        for (const [key, row] of variations) {
            if (row.date >= startDate && row.date <= endDate) variations.delete(key);
        }
        rows.forEach((row) => variations.set(variationKey(row), row));
        memory = { ...current, variations };
        bump();
        return;
    }
    await db.withTransaction(async (client) => {
        await client.query('DELETE FROM liss_daily_variations WHERE date >= $1 AND date <= $2', [startDate, endDate]);
        await insertRows(
            client,
            'liss_daily_variations',
            variationColumns,
            rows,
            'ON CONFLICT (date, period, class_code) DO UPDATE SET room = EXCLUDED.room, teacher_id = EXCLUDED.teacher_id, replacing = EXCLUDED.replacing'
        );
    });
    bump();
}

async function replaceBellTimes(rows) {
    if (!rows.length) return;
    if (!db.hasDb()) {
        const current = state();
        memory = { ...current, bellTimes: rows };
        bump();
        return;
    }
    await db.withTransaction(async (client) => {
        await client.query('DELETE FROM liss_bell_times');
        await insertRows(client, 'liss_bell_times', bellColumns, rows);
    });
    bump();
}

async function studentIdsByEmail(email) {
    const emailHash = hashIdentifier(email);
    if (!db.hasDb()) {
        return [...state().students.values()].filter((row) => row.emailHash === emailHash).map((row) => row.studentIdHash);
    }
    const result = await db.query('SELECT student_id_hash FROM liss_student_identities WHERE email_hash = $1', [emailHash]);
    return result.rows.map((row) => row.student_id_hash);
}

async function classCodesByStudents(studentIdHashes) {
    if (!studentIdHashes.length) return [];
    if (!db.hasDb()) {
        const wanted = new Set(studentIdHashes);
        return [...state().memberships.values()]
            .filter((row) => wanted.has(row.studentIdHash))
            .map((row) => row.classCode);
    }
    const result = await db.query('SELECT class_code FROM liss_class_memberships WHERE student_id_hash = ANY($1::text[])', [studentIdHashes]);
    return result.rows.map((row) => row.class_code);
}

async function classesByCodes(classCodes) {
    if (!classCodes.length) return [];
    if (!db.hasDb()) {
        const wanted = new Set(classCodes);
        return [...state().classes.values()].filter((row) => wanted.has(row.classCode));
    }
    const result = await db.query(
        'SELECT class_code AS "classCode", class_name AS "className", subject_code AS "subjectCode", colour FROM liss_classes WHERE class_code = ANY($1::text[])',
        [classCodes]
    );
    return result.rows;
}

async function lessonsByClasses(classCodes) {
    if (!classCodes.length) return [];
    if (!db.hasDb()) {
        const wanted = new Set(classCodes);
        return [...state().lessons.values()].filter((row) => wanted.has(row.classCode));
    }
    const result = await db.query(
        `SELECT class_code AS "classCode", day, period, start_time AS "startTime", end_time AS "endTime",
                room, teacher_id AS "teacherId"
         FROM liss_timetable_lessons WHERE class_code = ANY($1::text[])`,
        [classCodes]
    );
    return result.rows;
}

async function variationsBetween(startDate, endDate) {
    if (!db.hasDb()) {
        return [...state().variations.values()].filter((row) => row.date >= startDate && row.date <= endDate);
    }
    const result = await db.query(
        `SELECT date, period, class_code AS "classCode", room, teacher_id AS "teacherId", replacing
         FROM liss_daily_variations WHERE date >= $1 AND date <= $2`,
        [startDate, endDate]
    );
    return result.rows;
}

async function teachersByKeys(keys) {
    if (!keys.length) return [];
    if (!db.hasDb()) {
        const wanted = new Set(keys);
        return [...state().teachers.values()].filter((row) => wanted.has(row.teacherId) || (row.code && wanted.has(row.code)));
    }
    const result = await db.query(
        `SELECT teacher_id AS "teacherId", code, display_name AS "displayName"
         FROM liss_teachers WHERE teacher_id = ANY($1::text[]) OR code = ANY($1::text[])`,
        [keys]
    );
    return result.rows;
}

async function allTeachers() {
    if (!db.hasDb()) return [...state().teachers.values()];
    const result = await db.query('SELECT teacher_id AS "teacherId", code, display_name AS "displayName" FROM liss_teachers');
    return result.rows;
}

async function allRooms() {
    if (!db.hasDb()) return [...state().rooms.values()].map((row) => row.data);
    const result = await db.query('SELECT data FROM liss_rooms');
    return result.rows.map((row) => row.data);
}

async function allClasses() {
    if (!db.hasDb()) return [...state().classes.values()];
    const result = await db.query('SELECT class_code AS "classCode", class_name AS "className", subject_code AS "subjectCode", colour FROM liss_classes');
    return result.rows;
}

async function allLessons() {
    if (!db.hasDb()) return [...state().lessons.values()];
    const result = await db.query(
        `SELECT class_code AS "classCode", day, period, start_time AS "startTime", end_time AS "endTime",
                room, teacher_id AS "teacherId"
         FROM liss_timetable_lessons`
    );
    return result.rows;
}

async function calendarBetween(startDate, endDate) {
    if (!db.hasDb()) {
        return [...state().calendar.values()].filter((row) => row.id >= startDate && row.id <= endDate);
    }
    const result = await db.query('SELECT id, data FROM liss_calendar WHERE id >= $1 AND id <= $2', [startDate, endDate]);
    return result.rows;
}

async function eventsBetween(startDate, endDate) {
    if (!db.hasDb()) {
        return [...state().events.values()]
            .filter((row) => row.endDate >= startDate && row.startDate <= endDate)
            .map((row) => row.data);
    }
    const result = await db.query(
        'SELECT id, data FROM liss_events WHERE end_date >= $1 AND start_date <= $2',
        [startDate, endDate]
    );
    return result.rows.map((row) => row.data);
}

async function allFamilies() {
    if (!db.hasDb()) return [...state().families.values()].map((row) => row.data);
    const result = await db.query('SELECT data FROM liss_families');
    return result.rows.map((row) => row.data);
}

async function bellTimes() {
    if (!db.hasDb()) return state().bellTimes;
    const result = await db.query('SELECT id, data FROM liss_bell_times ORDER BY id');
    return result.rows;
}

module.exports = {
    revision: () => revision,
    saveTeachers,
    saveRooms,
    saveStudents,
    saveClasses,
    saveCalendar,
    saveFamilies,
    replaceEvents,
    replaceMemberships,
    changeMemberships,
    replaceTimetable,
    replaceVariations,
    replaceBellTimes,
    studentIdsByEmail,
    classCodesByStudents,
    classesByCodes,
    lessonsByClasses,
    variationsBetween,
    teachersByKeys,
    allTeachers,
    allRooms,
    allClasses,
    allLessons,
    calendarBetween,
    eventsBetween,
    allFamilies,
    bellTimes,
};
