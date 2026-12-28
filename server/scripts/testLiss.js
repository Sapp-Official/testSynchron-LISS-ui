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
        room: { RoomId: 'R_TEST', RoomCode: 'C3', Name: 'C3', Capacity: 29 },
        lesson: { DayNumber: 1, Period: '1', ClassCode: '12ENG1', TeacherId: 'T_TEST', RoomCode: 'A1' },
        daily: { Date: '20270201T00:00:00', Period: '1', ClassCode: '12ENG1', TeacherIds: 'T_TEST', Rooms: 'A2', Replacing: 'T_ALT' },
    },
    {
        name: 'Edval',
        teacher: { TeacherId: 'T_TEST', Code: 'TEST', Title: 'Ms', Surname: 'Example', Email: 'discard@example.test' },
        student: { StudentId: 'S_TEST', FirstName: 'Discard', Surname: 'This', Email: studentEmail },
        room: { RoomId: 'R_TEST', RoomCode: 'C3', Name: 'C3', Capacity: 29 },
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
    return body.result;
}

const main = async () => {
    for (const provider of providers) {
        console.log(`\n${provider.name}`);
        const rpc = Boolean(provider.jsonrpc);
        await call('liss.hello', [], rpc);

        // Publish all data the receiver stores.
        await call('liss.publishTeachers', [auth, '20270101T00:00:00', [provider.teacher]], rpc);
        await call('liss.publishRooms', [auth, '20270101T00:00:00', [provider.room]], rpc);
        await call('liss.publishStudents', [auth, '20270101T00:00:00', [provider.student]], rpc);
        await call('liss.publishClassMemberships', [auth, [{ StudentId: 'S_TEST', ClassCode: '12ENG1' }], '20270101T00:00:00'], rpc);
        await call('liss.publishClasses', [auth, 2027, [{ ClassCode: '12ENG1', CourseName: '12 English' }]], rpc);
        await call('liss.publishBellTimes', [auth, '', [
            { DayNumber: 1, DayName: 'MonA', Period: '1', StartTime: '8:55', EndTime: '9:55', Type: 'T' },
            { DayNumber: 1, DayName: 'MonA', Period: '2', StartTime: '10:00', EndTime: '11:00', Type: 'T' },
        ]], rpc);
        await call('liss.publishCalendar', [auth, [{ Date: '20270203T00:00:00', DayName: 'WedB', DayNumber: 8 }]], rpc);
        await call('liss.publishTimetable', [auth, [provider.lesson, { ...provider.lesson, DayNumber: 8, Period: '2' }], 2027], rpc);
        await call('liss.publishDailyData', [auth, '20270201T00:00:00', '20270201T00:00:00', [provider.daily]], rpc);
        await call('liss.publishDailyDeltas', [auth, '20270201T00:00:00', '20270203T00:00:00', [provider.daily]], rpc);
        await call('liss.publishEventsAndAbsences', [auth, '20270201T00:00:00', '20270203T00:00:00', [
            { start: '20270202T9:00', finish: '20270202T15:30', name: 'Yr7 excursion', type: 'excursion', description: 'Plywood factory' },
            { start: '20270202T9:00', finish: '20270202T15:30', who: 'ARC', reasonCode: 'SK' },
        ]], rpc);
        await call('liss.publishFamilies', [auth, [{
            Code: 'SMITH041',
            Name: 'Mr & Mrs Smith',
            Email: 'jenny.smith@example.test',
            Children: [{ Code: 'SMI51235', FirstName: 'Kenny', Surname: 'Smith' }],
        }]], rpc);
        await call('liss.changeClassMembership', [auth, 'S_TEST', '20270201T00:00:00', ['12ENG1'], ['12MAT1']], rpc);

        // Read methods must answer with data or an empty array.
        for (const method of [
            'liss.getTeachers',
            'liss.getRooms',
            'liss.getStudents',
            'liss.getClassMemberships',
            'liss.getClasses',
            'liss.getTimetableStructures',
            'liss.getTimetable',
            'liss.getBellTimes',
            'liss.getCalendar',
            'liss.getCourses',
            'liss.getFamilies',
        ]) {
            const result = await call(method, [auth], rpc);
            if (!Array.isArray(result)) throw new Error(`${method} did not return an array`);
        }
    }
};

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
