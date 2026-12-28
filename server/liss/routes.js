const { createHmac, timingSafeEqual } = require('crypto');
const store = require('./store');
const { getLissTimetable, readPortal, sydneyDate } = require('./timetable');
const webcal = require('../webcal');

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
const timeKey = (value) => {
    if (typeof value !== 'string') return '';
    const match = /T(\d{1,2}):?(\d{2})/.exec(value);
    if (!match) return '';
    return `${String(match[1]).padStart(2, '0')}:${match[2]}`;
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
const fault = (res, request, code, message, status = 200) => {
    if (request.jsonrpc === '2.0') {
        return res.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: request.id ?? null });
    }
    return res.status(status).json({ error: message, id: request.id ?? null });
};

const teacherRows = (rows) => once(
    rows
        .filter((row) => str(row, 'TeacherId'))
        .map((row) => ({
            teacherId: str(row, 'TeacherId'),
            code: str(row, 'TeacherCode', 'Code'),
            displayName: str(row, 'DisplayName')
                || [str(row, 'Title'), str(row, 'Surname')].filter(Boolean).join(' ')
                || str(row, 'TeacherCode', 'Code'),
            data: row,
        })),
    (row) => row.teacherId
);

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
            data: row,
        }))
        .filter((row) => row.classCode && row.period && Number.isInteger(row.day) && row.day > 0 && row.day <= 100),
    (row) => JSON.stringify([row.classCode, row.day, row.period]),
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
    const validRange = isDate(startDate) && isDate(endDate) && endDate >= startDate;
    return { startDate, endDate, values, validRange };
};

const calendarRows = (rows) => once(
    rows.map((row) => ({ id: dateKey(field(row, 'Date')), data: row })).filter((row) => isDate(row.id)),
    (row) => row.id
);

const eventRows = (rows) => {
    const values = [];
    for (const row of rows) {
        const start = str(row, 'start', 'Start', 'Date');
        const name = str(row, 'name', 'Name', 'ClassName');
        if (!start || !name || field(row, 'who', 'Who') !== undefined) continue;
        const finish = str(row, 'finish', 'Finish', 'End') || start;
        const startDate = dateKey(start);
        const endDate = dateKey(finish) || startDate;
        if (!isDate(startDate)) continue;
        const data = {
            start: `${startDate}T${timeKey(start) || '00:00'}`,
            finish: `${endDate}T${timeKey(finish) || '23:59'}`,
            name,
            type: str(row, 'type', 'Type') || 'event',
            description: str(row, 'description', 'Description'),
        };
        values.push({ id: `${startDate}:${name}`, startDate, endDate, data });
    }
    return values;
};

async function handleRpc(request, res) {
    const method = typeof request.method === 'string' ? request.method : '';
    if (!method) return fault(res, request, -32600, 'Invalid Request');
    const params = Array.isArray(request.params) ? request.params : [];

    if (method === 'liss.hello') {
        return reply(res, request, { ProtocolVersion: '2.0', ServerName: 'Synchron LISS Receiver', SIS: 'Synchron', LissVersion: 10002 });
    }

    const auth = obj(params[0]);
    const schoolCode = process.env.LISS_SCHOOL_CODE?.trim() || process.env.LISS_SCHOOL?.trim();
    const authenticated = equal(auth.School, schoolCode)
        && equal(auth.UserName, process.env.LISS_USERNAME)
        && equal(auth.Password, process.env.LISS_PASSWORD);
    if (!authenticated) return fault(res, request, -32001, 'Authentication failed');

    const salt = process.env.LISS_HASH_SALT;
    const requireSalt = () => {
        if (salt) return true;
        fault(res, request, -32603, 'Server configuration error', 500);
        return false;
    };
    const readList = (index) => arr(params[index]);

    try {
        switch (method) {
            case 'liss.getTeachers': {
                const rows = await store.allTeachers();
                return reply(res, request, rows.map((row) => ({
                    TeacherId: row.teacherId,
                    TeacherCode: row.code || '',
                    DisplayName: row.displayName || '',
                })));
            }
            case 'liss.getRooms':
                return reply(res, request, await store.allRooms());
            case 'liss.getStudents':
                // Student records only exist here as keyed hashes, so there is nothing safe to send back.
                return reply(res, request, []);
            case 'liss.getClassMemberships':
                return reply(res, request, []);
            case 'liss.getClasses':
                return reply(res, request, (await store.allClasses()).map((row) => ({
                    ClassCode: row.classCode,
                    CourseName: row.className || row.subjectCode || '',
                })));
            case 'liss.getTimetableStructures':
                return reply(res, request, []);
            case 'liss.getTimetable': {
                const rows = await store.allLessons();
                return reply(res, request, rows.map((row) => ({
                    DayNumber: row.day,
                    Period: row.period,
                    ClassCode: row.classCode,
                    TeacherId: row.teacherId || '',
                    RoomCode: row.room || '',
                    RoomId: row.room || '',
                })));
            }
            case 'liss.getBellTimes':
                return reply(res, request, (await store.bellTimes()).map((row) => row.data).filter(Boolean));
            case 'liss.getCalendar': {
                const from = dateKey(params[1]);
                const to = dateKey(params[2]) || from;
                const rows = await store.calendarBetween(from, to);
                return reply(res, request, rows.map((row) => row.data).filter(Boolean));
            }
            case 'liss.getCourses':
            case 'liss.getFamilies':
                return reply(res, request, method === 'liss.getFamilies' ? await store.allFamilies() : []);

            case 'liss.publishTeachers': {
                const rows = readList(2);
                const values = teacherRows(rows);
                if (rows.length && !values.length) return fault(res, request, -32602, 'Invalid params');
                await store.saveTeachers(values);
                return reply(res, request, '');
            }
            case 'liss.publishRooms': {
                const rows = readList(2);
                const values = rows
                    .filter((row) => str(row, 'RoomId') || str(row, 'RoomCode'))
                    .map((row) => ({ roomId: str(row, 'RoomId') || str(row, 'RoomCode'), data: row }));
                if (rows.length && !values.length) return fault(res, request, -32602, 'Invalid params');
                await store.saveRooms(values);
                return reply(res, request, '');
            }
            case 'liss.publishStudents': {
                if (!requireSalt()) return;
                const rows = readList(2);
                const values = once(
                    rows
                        .filter((row) => str(row, 'StudentId', 'StudentCode') && str(row, 'Email').trim())
                        .map((row) => ({
                            studentIdHash: hash(salt, str(row, 'StudentId', 'StudentCode')),
                            emailHash: hash(salt, str(row, 'Email').trim().toLowerCase()),
                        })),
                    (row) => row.studentIdHash
                );
                if (rows.length && !values.length) return fault(res, request, -32602, 'Invalid params');
                await store.saveStudents(values);
                return reply(res, request, '');
            }
            case 'liss.publishClassMemberships': {
                if (!requireSalt()) return;
                // The array may come before or after the asAtDate, depending on the provider.
                const rows = arr(params.find((param, index) => index > 0 && Array.isArray(param)));
                const today = sydneyDate();
                const everything = rows
                    .filter((row) => str(row, 'StudentId', 'StudentCode') && str(row, 'ClassCode'))
                    .map((row) => ({
                        studentIdHash: hash(salt, str(row, 'StudentId', 'StudentCode')),
                        classCode: str(row, 'ClassCode'),
                        ends: dateKey(field(row, 'EndDate')),
                    }));
                if (rows.length && !everything.length) return fault(res, request, -32602, 'Invalid params');
                const students = [...new Set(everything.map((row) => row.studentIdHash))];
                const values = once(
                    everything
                        .filter((row) => !isDate(row.ends) || row.ends >= today)
                        .map(({ studentIdHash, classCode }) => ({ studentIdHash, classCode })),
                    (row) => `${row.studentIdHash} ${row.classCode}`
                );
                await store.replaceMemberships(students, values);
                return reply(res, request, '');
            }
            case 'liss.changeClassMembership': {
                if (!requireSalt()) return;
                const studentId = typeof params[1] === 'string' || typeof params[1] === 'number' ? String(params[1]) : '';
                if (!studentId) return fault(res, request, -32602, 'Invalid params');
                const outList = (Array.isArray(params[3]) ? params[3] : []).map(String).filter(Boolean);
                const intoList = (Array.isArray(params[4]) ? params[4] : []).map(String).filter(Boolean);
                await store.changeMemberships(hash(salt, studentId), outList, intoList);
                return reply(res, request, '');
            }
            case 'liss.publishClasses': {
                const rows = arr(params.find((param, index) => index > 0 && Array.isArray(param)));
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
                if (rows.length && !values.length) return fault(res, request, -32602, 'Invalid params');
                await store.saveClasses(values);
                return reply(res, request, '');
            }
            case 'liss.publishTimetable': {
                const rows = arr(params.find((param, index) => index > 0 && Array.isArray(param)));
                const values = timetableRows(rows);
                if (!values.length) return fault(res, request, -32602, 'Invalid params');
                await store.replaceTimetable(values);
                return reply(res, request, '');
            }
            case 'liss.publishDailyData':
            case 'liss.publishDailyDeltas': {
                const rows = arr(params.find((param, index) => index > 0 && Array.isArray(param)));
                const { startDate, endDate, values, validRange } = dailyDataRows(params, rows);
                if (!validRange || (rows.length && !values.length)) return fault(res, request, -32602, 'Invalid params');
                await store.replaceVariations(startDate, endDate, values);
                return reply(res, request, '');
            }
            case 'liss.publishBellTimes': {
                const rows = arr(params.find((param, index) => index > 0 && Array.isArray(param)));
                const values = rows
                    .filter((row) => str(row, 'Period'))
                    .map((row, index) => ({
                        id: `${str(row, 'TtStructure')}:${str(row, 'DayNumber', 'DayName')}:${str(row, 'Period')}:${index}`,
                        data: row,
                    }));
                if (!values.length) return fault(res, request, -32602, 'Invalid params');
                await store.replaceBellTimes(values);
                return reply(res, request, '');
            }
            case 'liss.publishCalendar': {
                const rows = arr(params.find((param, index) => index > 0 && Array.isArray(param)));
                const values = calendarRows(rows);
                if (rows.length && !values.length) return fault(res, request, -32602, 'Invalid params');
                await store.saveCalendar(values);
                return reply(res, request, '');
            }
            case 'liss.publishEventsAndAbsences': {
                const rows = arr(params.find((param, index) => index > 0 && Array.isArray(param)));
                const startDate = dateKey(params[1]);
                const endDate = dateKey(params[2]);
                if (!isDate(startDate) || !isDate(endDate) || endDate < startDate) {
                    return fault(res, request, -32602, 'Invalid params');
                }
                await store.replaceEvents(startDate, endDate, eventRows(rows));
                return reply(res, request, '');
            }
            case 'liss.publishFamilies': {
                const rows = arr(params.find((param, index) => index > 0 && Array.isArray(param)));
                const values = rows
                    .filter((row) => str(row, 'Code'))
                    .map((row) => ({ code: str(row, 'Code'), data: row }));
                if (rows.length && !values.length) return fault(res, request, -32602, 'Invalid params');
                await store.saveFamilies(values);
                return reply(res, request, '');
            }
            default:
                return fault(res, request, -32601, 'Method not found');
        }
    } catch (error) {
        // Only the error code is logged, so nothing that was sent can end up in the log.
        console.error('[liss] call failed:', method, error?.code || error?.name || 'error');
        return fault(res, request, -32603, 'Internal error', 500);
    }
}

const parseError = (res) => {
    res.status(200).json({ error: 'Parse error', id: null });
};

const monthRange = (date) => {
    const [year, month] = date.split('-').map(Number);
    const first = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return [first, `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`];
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

    // Calendar events come from LISS (publishEventsAndAbsences) and from a webcal / .ics link.
    app.get('/api/calendar/events', requireStudentAuth, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const today = sydneyDate();
        let from = isDate(req.query.from) ? req.query.from : monthRange(today)[0];
        let to = isDate(req.query.to) ? req.query.to : monthRange(today)[1];
        if (to < from) [from, to] = [to, from];
        const groups = new Map();
        const addEvents = (events) => {
            for (const group of webcal.groupByDate(events)) {
                if (!groups.has(group.info.date)) groups.set(group.info.date, group);
                else groups.get(group.info.date).items.push(...group.items);
            }
        };
        try {
            const lissEvents = await store.eventsBetween(from, to);
            addEvents(lissEvents.map((event) => {
                const startDate = dateKey(event.start);
                const endDate = dateKey(event.finish) || startDate;
                const startTime = timeKey(event.start);
                const endTime = timeKey(event.finish);
                const type = /exam|assessment/i.test(event.type || '') ? 'assessment'
                    : /holiday/i.test(event.type || '') ? 'holiday' : 'event';
                return {
                    date: startDate,
                    title: event.name,
                    type,
                    time: startTime ? `${startTime}${endTime && endTime !== startTime ? ` – ${endTime}` : ''}` : '',
                    subject: event.description || '',
                };
            }));
        } catch (error) {
            console.error('[calendar] LISS events read failed:', error?.code || error?.name || 'error');
        }

        const webcalUrl = typeof req.query.url === 'string' && req.query.url.trim()
            ? req.query.url
            : (process.env.WEBCAL_URL || process.env.CALENDAR_WEBCAL_URL || '');
        if (webcalUrl) {
            try {
                const ics = await webcal.fetchIcs(webcalUrl);
                addEvents(webcal.parseIcs(ics, from, to).map((event) => ({
                    ...event,
                    time: webcal.timeLabel(event),
                })));
            } catch (error) {
                console.error('[calendar] webcal read failed:', error?.message || error?.name || 'error');
            }
        }

        const result = [...groups.values()]
            .map((group) => ({ ...group, info: { ...group.info }, items: [...group.items] }))
            .sort((a, b) => a.info.date.localeCompare(b.info.date));
        res.json(result);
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
