const { createHmac, timingSafeEqual } = require('crypto');
const store = require('./store');
const { getLissTimetable, readPortal, sydneyDate } = require('./timetable');

/** Parsing helpers for LISS JSON-RPC payloads. Every value is untrusted input. */
const obj = (value) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {});
const field = (value, ...names) => {
    for (const name of names) {
        if (value[name] !== undefined && value[name] !== null) return value[name];
    }
    return undefined;
};
const str = (value, ...names) => {
    const found = field(value, ...names);
    return typeof found === 'string' || typeof found === 'number' ? String(found) : '';
};
const arr = (value) => (Array.isArray(value)
    ? value.filter((item) => item !== null && typeof item === 'object' && !Array.isArray(item))
    : []);
const asText = (value) => (value === undefined || value === null || value === '' ? null : String(value));
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const dateKey = (value) => {
    if (typeof value !== 'string') return '';
    const compact = /^(\d{4})(\d{2})(\d{2})(?:T|$)/.exec(value);
    return compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : value.slice(0, 10).replaceAll('/', '-');
};

const hash = (salt, value) => createHmac('sha256', salt).update(value).digest('hex');
const equal = (provided, expected) => {
    if (typeof provided !== 'string' || !expected) return false;
    const left = Buffer.from(provided);
    const right = Buffer.from(expected);
    return left.length === right.length && timingSafeEqual(left, right);
};

/** One row for each key. The last one sent wins, unless the rows can be joined. */
const once = (values, key, join = (_, next) => next) => {
    const kept = new Map();
    for (const value of values) {
        const id = key(value);
        const first = kept.get(id);
        kept.set(id, first === undefined ? value : join(first, value));
    }
    return [...kept.values()];
};

const reply = (res, request, result) => res.json({
    ...(request.jsonrpc === '2.0' ? { jsonrpc: '2.0' } : {}),
    result,
    id: request.id ?? null,
});
const fault = (res, request, code, message, status = 200) => res.status(status).json({
    ...(request.jsonrpc === '2.0' ? { jsonrpc: '2.0' } : {}),
    error: { code, message },
    id: request.id ?? null,
});

const READ_METHODS = new Set(['liss.getTeachers', 'liss.getRooms', 'liss.getStudents', 'liss.getClasses', 'liss.getTimetableStructures']);
const PUBLISH_METHODS = new Set([
    'liss.publishTeachers',
    'liss.publishStudents',
    'liss.publishClassMemberships',
    'liss.publishClasses',
    'liss.publishTimetable',
    'liss.publishDailyData',
    'liss.publishBellTimes',
    'liss.publishCalendar',
]);

const teacherRows = (rows) => {
    const values = once(
        rows.map((row) => ({
            teacherId: str(row, 'TeacherId'),
            code: str(row, 'TeacherCode', 'Code'),
            displayName: str(row, 'DisplayName')
                || [str(row, 'Title'), str(row, 'Surname')].filter(Boolean).join(' ')
                || str(row, 'TeacherCode', 'Code'),
        })).filter((row) => row.teacherId),
        (row) => row.teacherId
    );
    return values;
};

const timetableRows = (rows) => once(
    rows
        .map((row) => ({
            classCode: str(row, 'ClassCode'),
            day: Number(field(row, 'DayNumber', 'Day')),
            period: str(row, 'Period'),
            startTime: asText(field(row, 'StartTime')),
            endTime: asText(field(row, 'EndTime')),
            room: asText(field(row, 'Room', 'RoomCode', 'RoomId')),
            teacherId: asText(field(row, 'TeacherId')),
        }))
        .filter((row) => row.classCode && row.period && Number.isInteger(row.day) && row.day > 0 && row.day <= 100),
    (row) => JSON.stringify([row.classCode, row.day, row.period]),
    // Two teachers for one lesson arrive as two rows. Keep both, in the order they were sent.
    (first, next) => ({
        ...first,
        room: first.room ?? next.room,
        teacherId: [...new Set([first.teacherId, next.teacherId].flatMap(splitTeacherId))].join(',') || null,
    })
);

const splitTeacherId = (value) => (value ? value.split(',') : []);

const dailyDataRows = (params, rows) => {
    const startDate = dateKey(params[1]);
    const endDate = dateKey(params[2]);
    const values = once(
        rows.map((row) => ({
            date: dateKey(field(row, 'Date')),
            period: str(row, 'Period'),
            classCode: str(row, 'ClassCode'),
            room: asText(str(row, 'Room', 'Rooms', 'RoomCode').split(',')[0]),
            teacherId: asText(str(row, 'TeacherId', 'TeacherIds', 'TeacherCodes').split(',')[0]),
            replacing: asText(field(row, 'Replacing')),
        })).filter((row) => isDate(row.date) && row.period && row.classCode),
        (row) => JSON.stringify([row.date, row.period, row.classCode])
    );
    // The dates say what's being replaced, so without two real ones nothing is.
    const validRange = isDate(startDate) && isDate(endDate) && endDate >= startDate;
    return { startDate, endDate, values, validRange };
};

const calendarRows = (rows) => once(
    rows.map((row) => ({ id: dateKey(field(row, 'Date')), data: row })).filter((row) => isDate(row.id)),
    (row) => row.id
);

async function handleRpc(request, res) {
    const method = typeof request.method === 'string' ? request.method : '';
    if (!method) return fault(res, request, -32600, 'Invalid Request');
    const params = Array.isArray(request.params) ? request.params : [];

    if (method === 'liss.hello') {
        return reply(res, request, { ProtocolVersion: '2.0', ServerName: 'Synchron LISS Receiver', SIS: 'Synchron', LissVersion: 10000 });
    }

    const auth = obj(params[0]);
    const schoolCode = process.env.LISS_SCHOOL_CODE?.trim() || process.env.LISS_SCHOOL?.trim();
    const authenticated = equal(auth.School, schoolCode)
        && equal(auth.UserName, process.env.LISS_USERNAME)
        && equal(auth.Password, process.env.LISS_PASSWORD);
    if (!authenticated) return fault(res, request, -32001, 'Authentication failed');
    if (READ_METHODS.has(method)) return reply(res, request, []);
    if (!PUBLISH_METHODS.has(method)) return fault(res, request, -32601, 'Method not found');

    const list = params.find((param, index) => index > 0 && Array.isArray(param));
    const useless = () => fault(res, request, -32602, 'Invalid params');
    if (!list) return useless();
    const sent = list.length;
    const rows = arr(list);

    try {
        switch (method) {
            case 'liss.publishTeachers': {
                const values = teacherRows(rows);
                if (sent && !values.length) return useless();
                await store.saveTeachers(values);
                return reply(res, request, '');
            }
            case 'liss.publishStudents': {
                const salt = process.env.LISS_HASH_SALT;
                if (!salt) return fault(res, request, -32603, 'Server configuration error', 500);
                const values = once(
                    rows
                        .filter((row) => str(row, 'StudentId', 'StudentCode') && str(row, 'Email').trim())
                        .map((row) => ({
                            studentIdHash: hash(salt, str(row, 'StudentId', 'StudentCode')),
                            emailHash: hash(salt, str(row, 'Email').trim().toLowerCase()),
                        })),
                    (row) => row.studentIdHash
                );
                if (sent && !values.length) return useless();
                await store.saveStudents(values);
                return reply(res, request, '');
            }
            case 'liss.publishClassMemberships': {
                const salt = process.env.LISS_HASH_SALT;
                if (!salt) return fault(res, request, -32603, 'Server configuration error', 500);
                const today = sydneyDate();
                const everything = rows
                    .filter((row) => str(row, 'StudentId', 'StudentCode') && str(row, 'ClassCode'))
                    .map((row) => ({
                        studentIdHash: hash(salt, str(row, 'StudentId', 'StudentCode')),
                        classCode: str(row, 'ClassCode'),
                        ends: dateKey(field(row, 'EndDate')),
                    }));
                if (sent && !everything.length) return useless();
                const students = [...new Set(everything.map((row) => row.studentIdHash))];
                const values = once(
                    everything
                        .filter((row) => !isDate(row.ends) || row.ends >= today)
                        .map(({ studentIdHash, classCode }) => ({ studentIdHash, classCode })),
                    (row) => `${row.studentIdHash} ${row.classCode}`
                );
                // Each student who's mentioned has exactly the classes sent for them, so leaving one is noticed.
                // Anyone not mentioned is left as they were.
                await store.replaceMemberships(students, values);
                return reply(res, request, '');
            }
            case 'liss.publishClasses': {
                const values = once(
                    rows
                        .filter((row) => str(row, 'ClassCode'))
                        .map((row) => ({
                            classCode: str(row, 'ClassCode'),
                            className: str(row, 'ClassName', 'CourseName', 'SubjectName'),
                            subjectCode: str(row, 'SubjectCode', 'CourseCode'),
                        })),
                    (row) => row.classCode
                );
                if (sent && !values.length) return useless();
                await store.saveClasses(values);
                return reply(res, request, '');
            }
            case 'liss.publishTimetable': {
                const values = timetableRows(rows);
                // LISS sends the whole cycle each time, and this replaces what's there.
                // No school has an empty one, so that's taken as a mistake.
                if (!values.length) return useless();
                await store.replaceTimetable(values);
                return reply(res, request, '');
            }
            case 'liss.publishDailyData': {
                const { startDate, endDate, values, validRange } = dailyDataRows(params, rows);
                if (!validRange || (sent && !values.length)) return useless();
                await store.replaceVariations(startDate, endDate, values);
                return reply(res, request, '');
            }
            case 'liss.publishBellTimes': {
                const values = rows
                    .filter((row) => str(row, 'Period'))
                    .map((row, index) => ({
                        id: `${str(row, 'TtStructure')}:${str(row, 'DayNumber', 'DayName')}:${str(row, 'Period')}:${index}`,
                        data: row,
                    }));
                // Bells are a whole snapshot too, and an empty one is refused.
                if (!values.length) return useless();
                await store.replaceBellTimes(values);
                return reply(res, request, '');
            }
            case 'liss.publishCalendar': {
                const values = calendarRows(rows);
                if (sent && !values.length) return useless();
                await store.saveCalendar(values);
                return reply(res, request, '');
            }
            default:
                return fault(res, request, -32601, 'Method not found');
        }
    } catch (error) {
        // Only the error code is logged, so nothing that was sent can end up in the log.
        console.error('[liss] publish failed:', method, error?.code || error?.name || 'error');
        return fault(res, request, -32603, 'Internal error', 500);
    }
}

const parseError = (res) => {
    res.status(200).json({ error: { code: -32700, message: 'Parse error' }, id: null });
};

const registerLissRoutes = (app, { requireStudentAuth }) => {
    app.post('/api/liss', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const body = req.body;
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            return fault(res, {}, -32600, 'Invalid Request');
        }
        return handleRpc(body, res);
    });

    const lissOnly = (req, res) => res.status(405).json({
        code: 'LISS_ONLY',
        message: 'Timetables are synced through LISS and can\'t be edited manually.',
    });

    app.get('/api/timetable', requireStudentAuth, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const date = typeof req.query.date === 'string' ? req.query.date : null;
            const timetable = await getLissTimetable(req.user?.email, req.user?.yearGroup, date);
            res.json({ timetable });
        } catch (error) {
            console.error('[liss] timetable read failed:', error?.code || error?.name || 'error');
            res.status(500).json({ error: 'Internal error' });
        }
    });
    app.put('/api/timetable', requireStudentAuth, lissOnly);
    app.delete('/api/timetable', requireStudentAuth, lissOnly);
};

module.exports = {
    registerLissRoutes,
    readLissPortal: readPortal,
    parseError,
};
