const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const endpoint = process.env.LISS_TEST_URL || process.env.LISS_TARGET_URL || process.env.LISS_URL || 'http://localhost:8080/api/liss';
const school = process.env.LISS_SCHOOL_CODE?.trim() || process.env.LISS_SCHOOL?.trim();
if (!school || !process.env.LISS_USERNAME || !process.env.LISS_PASSWORD || !process.env.LISS_HASH_SALT) {
    throw new Error('Set LISS_SCHOOL_CODE (or LISS_SCHOOL), LISS_USERNAME, LISS_PASSWORD and LISS_HASH_SALT in server/.env or the environment before running this script.');
}
// This replaces the timetable, bell times and daily changes on whatever it's pointed at, so never point it at a real school.
const auth = {
    School: school,
    UserName: process.env.LISS_USERNAME,
    Password: process.env.LISS_PASSWORD,
    LissVersion: 10002,
    UserAgent: 'test client',
};

// The email is the one the local sign-in uses, so the app shows this timetable straight away.
const studentEmail = process.env.LISS_TEST_EMAIL || 'john.citizen@student.synchron.local';

const providers = [
    {
        name: 'Atlantis Timetabling',
        jsonrpc: '2.0',
        teacher: { TeacherId: 'T_TEST', TeacherCode: 'TEST', Title: 'Ms', Surname: 'Example', Email: 'discard@example.test' },
        student: { StudentId: 'S_TEST', FirstName: 'Discard', Surname: 'This', Email: ` ${studentEmail} ` },
        lesson: { DayNumber: 1, Period: '1', ClassCode: '12ENG1', TeacherId: 'T_TEST', RoomCode: 'A1' },
        daily: { Date: '20270201T00:00:00', Period: '1', ClassCode: '12ENG1', TeacherIds: 'T_TEST', Rooms: 'A2', Replacing: 'T_ALT' },
    },
    {
        name: 'Edval',
        teacher: { TeacherId: 'T_TEST', Code: 'TEST', Title: 'Ms', Surname: 'Example', Email: 'discard@example.test' },
        student: { StudentId: 'S_TEST', FirstName: 'Discard', Surname: 'This', Email: studentEmail },
        lesson: { DayNumber: 1, Period: '1', ClassCode: '12ENG1', TeacherId: 'T_TEST', RoomId: 'A1' },
        daily: { Date: '20270201T00:00:00', Period: '1', ClassCode: '12ENG1', TeacherIds: 'T_TEST', Rooms: 'A2', Replacing: 'T_ALT' },
    },
];

let id = 1;
async function call(method, params, withJsonRpc) {
    const request = { ...(withJsonRpc ? { jsonrpc: '2.0' } : {}), method, params, id: id++ };
    const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
    });
    const body = await response.json();
    if (!response.ok || body.id !== request.id || body.error) {
        throw new Error(`${method} failed (${response.status}): ${JSON.stringify(body)}`);
    }
    console.log(`${method}: ok`);
}

const main = async () => {
    for (const provider of providers) {
        console.log(`\n${provider.name}`);
        await call('liss.hello', [], Boolean(provider.jsonrpc));
        await call('liss.publishTeachers', [auth, '20270101T00:00:00', [provider.teacher]], Boolean(provider.jsonrpc));
        await call('liss.publishStudents', [auth, '20270101T00:00:00', [provider.student]], Boolean(provider.jsonrpc));
        await call('liss.publishClassMemberships', [auth, [{ StudentId: 'S_TEST', ClassCode: '12ENG1' }], '20270101T00:00:00'], Boolean(provider.jsonrpc));
        await call('liss.publishClasses', [auth, 2027, [{ ClassCode: '12ENG1', CourseName: '12 English' }]], Boolean(provider.jsonrpc));
        await call('liss.publishBellTimes', [auth, '', [
            { DayNumber: 1, DayName: 'MonA', Period: '1', StartTime: '8:55', EndTime: '9:55', Type: 'T' },
            { DayNumber: 1, DayName: 'MonA', Period: '2', StartTime: '10:00', EndTime: '11:00', Type: 'T' },
        ]], Boolean(provider.jsonrpc));
        await call('liss.publishCalendar', [auth, [{ Date: '20270203T00:00:00', DayName: 'WedB', DayNumber: 8 }]], Boolean(provider.jsonrpc));
        await call('liss.publishTimetable', [auth, [provider.lesson, { ...provider.lesson, DayNumber: 8, Period: '2' }], 2027], Boolean(provider.jsonrpc));
        await call('liss.publishDailyData', [auth, '20270201T00:00:00', '20270201T00:00:00', [provider.daily]], Boolean(provider.jsonrpc));
    }
};

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
