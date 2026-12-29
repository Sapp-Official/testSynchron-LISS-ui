const crypto = require('crypto');
const db = require('./db');
const { authSecret, appUrl } = require('./env');
const { isProduction, makeLimiter } = require('./security');
const {
    generateRegistrationOptions,
    verifyRegistrationResponse,
    generateAuthenticationOptions,
    verifyAuthenticationResponse,
} = require('@simplewebauthn/server');

const RP_NAME = 'Synchron';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_PASSKEYS_PER_USER = 10;
const BASE_ORIGINS = ['https://liss.synchron.work', 'https://synchron.work', 'https://www.synchron.work', 'https://staging.synchron.work'];

const memoryChallenges = new Map();
const memoryPasskeys = [];

const optionsByIp = makeLimiter(60, 60 * 1000);
const registerByUser = makeLimiter(20, 60 * 60 * 1000);
const verifyByIp = makeLimiter(120, 60 * 1000);
const signInVerifyByIp = makeLimiter(60, 60 * 1000);
const signInVerifyByKey = makeLimiter(30, 10 * 60 * 1000);

const isLocalHost = (hostname) => hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';

const configuredOrigins = () => {
    const values = [
        appUrl(),
        ...String(process.env.PASSKEY_ORIGINS || '').split(','),
        ...String(process.env.ALLOWED_ORIGINS || '').split(','),
    ];
    const origins = [];
    for (const value of values) {
        const trimmed = String(value || '').trim();
        if (!trimmed) continue;
        try {
            origins.push(new URL(trimmed).origin);
        } catch {
            // Ignore a malformed configured origin.
        }
    }
    return origins;
};

const VALID_TRANSPORTS = new Set(['usb', 'nfc', 'ble', 'internal', 'hybrid']);
const cleanTransports = (list) => [...new Set((Array.isArray(list) ? list : [])
    .filter((item) => typeof item === 'string' && VALID_TRANSPORTS.has(item)))];

/** A request only gets to name its own origin if that origin is one we know, or is https. */
const trustedOrigin = (req) => {
    const configured = configuredOrigins();
    let origin = null;
    try {
        origin = new URL(`${req.protocol}://${req.get('host')}`).origin;
    } catch {
        origin = null;
    }
    if (origin) {
        const url = new URL(origin);
        const hostname = url.hostname;
        const known = BASE_ORIGINS.includes(origin) || configured.includes(origin);
        if (known || (!isProduction() && isLocalHost(hostname)) || url.protocol === 'https:') {
            return origin;
        }
    }
    return configured[0] || BASE_ORIGINS[0];
};

const relyingParty = (req) => {
    const origin = trustedOrigin(req);
    const explicit = (process.env.PASSKEY_RP_ID || '').trim();
    return { origin, rpID: explicit || new URL(origin).hostname };
};

const pruneMemory = () => {
    const now = Date.now();
    for (const [id, item] of memoryChallenges) {
        if (item.expiresAt <= now || item.consumedAt) memoryChallenges.delete(id);
    }
};

const storeChallenge = async (challenge, purpose, userId) => {
    const id = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);
    if (db.hasDb()) {
        await db.query("DELETE FROM auth_passkey_challenges WHERE expires_at < NOW() - INTERVAL '1 day'");
        await db.query(
            'INSERT INTO auth_passkey_challenges (id, challenge, purpose, user_id, expires_at) VALUES ($1, $2, $3, $4, $5)',
            [id, challenge, purpose, userId ? String(userId) : null, expiresAt]
        );
        return id;
    }
    pruneMemory();
    memoryChallenges.set(id, {
        challenge,
        purpose,
        userId: userId ? String(userId) : null,
        expiresAt: expiresAt.getTime(),
        consumedAt: 0,
    });
    return id;
};

const consumeChallenge = async (id, purpose, userId) => {
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
    if (db.hasDb()) {
        const found = await db.query(
            "SELECT challenge, user_id FROM auth_passkey_challenges WHERE id = $1 AND purpose = $2 AND consumed_at IS NULL AND expires_at > NOW()",
            [id, purpose]
        );
        const row = found.rows[0];
        if (!row) return null;
        if (purpose === 'register' && String(row.user_id) !== String(userId)) return null;
        const consumed = await db.query(
            'UPDATE auth_passkey_challenges SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL RETURNING id',
            [id]
        );
        return consumed.rows.length ? row.challenge : null;
    }
    const item = memoryChallenges.get(id);
    if (!item || item.consumedAt || item.expiresAt <= Date.now() || item.purpose !== purpose) return null;
    if (purpose === 'register' && item.userId !== String(userId)) return null;
    item.consumedAt = Date.now();
    return item.challenge;
};

const parseTransports = (value) => String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
const toIso = (value) => (value instanceof Date ? value.toISOString() : value || null);

const fromRow = (row) => ({
    id: row.id,
    userId: String(row.user_id),
    name: row.name || 'Passkey',
    credentialId: row.credential_id,
    publicKey: row.public_key,
    counter: Number(row.counter || 0),
    deviceType: row.device_type || 'singleDevice',
    backedUp: Boolean(row.backed_up),
    transports: cleanTransports(parseTransports(row.transports)),
    aaguid: row.aaguid || null,
    createdAt: toIso(row.created_at),
    lastUsedAt: toIso(row.last_used_at),
});

const publicView = (passkey) => ({
    id: passkey.id,
    name: passkey.name,
    deviceType: passkey.deviceType,
    backedUp: passkey.backedUp,
    createdAt: passkey.createdAt,
    lastUsedAt: passkey.lastUsedAt,
});

const listPasskeysForUser = async (userId) => {
    if (db.hasDb()) {
        const result = await db.query(
            'SELECT id, user_id, name, credential_id, public_key, counter, device_type, backed_up, transports, aaguid, created_at, last_used_at FROM auth_passkeys WHERE user_id = $1 ORDER BY created_at ASC',
            [String(userId)]
        );
        return result.rows.map(fromRow);
    }
    return memoryPasskeys.filter((item) => item.userId === String(userId));
};

const findPasskeyByCredential = async (credentialId) => {
    if (db.hasDb()) {
        const result = await db.query(
            'SELECT id, user_id, name, credential_id, public_key, counter, device_type, backed_up, transports, aaguid, created_at, last_used_at FROM auth_passkeys WHERE credential_id = $1',
            [String(credentialId)]
        );
        return result.rows[0] ? fromRow(result.rows[0]) : null;
    }
    return memoryPasskeys.find((item) => item.credentialId === String(credentialId)) || null;
};

const insertPasskey = async (passkey) => {
    if (db.hasDb()) {
        const result = await db.query(
            `INSERT INTO auth_passkeys (id, user_id, name, credential_id, public_key, counter, device_type, backed_up, transports, aaguid)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             RETURNING id, user_id, name, credential_id, public_key, counter, device_type, backed_up, transports, aaguid, created_at, last_used_at`,
            [
                passkey.id,
                String(passkey.userId),
                passkey.name,
                passkey.credentialId,
                passkey.publicKey,
                passkey.counter,
                passkey.deviceType,
                passkey.backedUp,
                passkey.transports.join(','),
                passkey.aaguid,
            ]
        );
        return fromRow(result.rows[0]);
    }
    if (memoryPasskeys.some((item) => item.credentialId === passkey.credentialId)) {
        const error = new Error('Passkey already exists');
        error.code = '23505';
        throw error;
    }
    const created = { ...passkey, createdAt: new Date().toISOString(), lastUsedAt: null };
    memoryPasskeys.push(created);
    return created;
};

const updatePasskeyCounter = async (id, counter) => {
    if (db.hasDb()) {
        await db.query('UPDATE auth_passkeys SET counter = $1, last_used_at = NOW() WHERE id = $2', [counter, id]);
        return;
    }
    const item = memoryPasskeys.find((entry) => entry.id === id);
    if (item) {
        item.counter = counter;
        item.lastUsedAt = new Date().toISOString();
    }
};

const deletePasskeyForUser = async (id, userId) => {
    if (db.hasDb()) {
        const result = await db.query('DELETE FROM auth_passkeys WHERE id = $1 AND user_id = $2 RETURNING id', [String(id), String(userId)]);
        return result.rows.length > 0;
    }
    const index = memoryPasskeys.findIndex((entry) => entry.id === String(id) && entry.userId === String(userId));
    if (index === -1) return false;
    memoryPasskeys.splice(index, 1);
    return true;
};

/** Used when an account or all of its data is deleted. */
const forgetPasskeysForUser = async (userId) => {
    if (db.hasDb()) {
        await db.query('DELETE FROM auth_passkeys WHERE user_id = $1', [String(userId)]);
        return;
    }
    for (let i = memoryPasskeys.length - 1; i >= 0; i--) {
        if (memoryPasskeys[i].userId === String(userId)) memoryPasskeys.splice(i, 1);
    }
};

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const looksLikeCredential = (value) => isObject(value) && typeof value.id === 'string' && value.id.length > 0 && value.id.length <= 1024 && isObject(value.response);

const registerPasskeyRoutes = (app, { requireStudentAuth, issueSession, toUser, getUserById, noStore, fail }) => {
    const limited = (res, allowed) => {
        if (allowed) return false;
        res.setHeader('Retry-After', '60');
        fail(res, 429, 'TOO_MANY_REQUESTS', 'Too many tries. Wait a minute and try again.');
        return true;
    };

    const notSetUp = (res) => {
        try {
            authSecret();
            return false;
        } catch {
            console.error('[auth] Passkey request failed: configuration is missing');
            fail(res, 503, 'NOT_SET_UP', 'Synchron is not fully set up yet. Try again later.');
            return true;
        }
    };

    const ipOf = (req) => String(req.ip || req.socket?.remoteAddress || 'unknown');

    app.get('/api/auth/passkeys', requireStudentAuth, async (req, res) => {
        noStore(res);
        try {
            const passkeys = await listPasskeysForUser(req.user.studentId);
            res.json({ passkeys: passkeys.map(publicView) });
        } catch (error) {
            console.error('[auth] Passkey list failed:', error?.code || error?.name || 'error');
            fail(res, 500, 'INTERNAL_SERVER_ERROR', 'Something went wrong on our side.');
        }
    });

    app.post('/api/auth/passkeys/register/options', requireStudentAuth, async (req, res) => {
        noStore(res);
        if (notSetUp(res)) return;
        const userId = String(req.user.studentId);
        if (limited(res, [optionsByIp(ipOf(req)), registerByUser(userId)].every(Boolean))) return;
        try {
            const account = await getUserById(userId);
            if (!account) return fail(res, 401, 'UNAUTHORIZED', 'Sign in required.');
            const existing = await listPasskeysForUser(userId);
            if (existing.length >= MAX_PASSKEYS_PER_USER) {
                return fail(res, 400, 'TOO_MANY_PASSKEYS', 'You can have up to 10 passkeys. Remove one first.');
            }
            const { rpID } = relyingParty(req);
            const options = await generateRegistrationOptions({
                rpName: RP_NAME,
                rpID,
                userName: account.email,
                userID: crypto.createHash('sha256').update(`passkey-user:${userId}`).digest(),
                userDisplayName: account.name || account.email,
                timeout: 60000,
                attestationType: 'none',
                excludeCredentials: existing.map((passkey) => ({ id: passkey.credentialId, transports: cleanTransports(passkey.transports) })),
                // Passkeys must be discoverable so they can sign in without typing an email first.
                authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
                supportedAlgorithmIDs: [-8, -7, -257],
            });
            const challengeId = await storeChallenge(options.challenge, 'register', userId);
            res.json({ challengeId, options });
        } catch (error) {
            console.error('[auth] Passkey options failed:', error?.code || error?.name || 'error');
            fail(res, 500, 'INTERNAL_SERVER_ERROR', 'Something went wrong on our side.');
        }
    });

    app.post('/api/auth/passkeys/register/verify', requireStudentAuth, async (req, res) => {
        noStore(res);
        if (notSetUp(res)) return;
        const userId = String(req.user.studentId);
        if (limited(res, verifyByIp(ipOf(req)))) return;
        const { challengeId, response: credential, name } = req.body || {};
        if (!looksLikeCredential(credential)) {
            return fail(res, 400, 'INVALID_PASSKEY_RESPONSE', 'That passkey could not be saved. Try again.');
        }
        try {
            const expectedChallenge = await consumeChallenge(challengeId, 'register', userId);
            if (!expectedChallenge) {
                return fail(res, 400, 'PASSKEY_CHALLENGE_EXPIRED', 'That passkey request expired. Try again.');
            }
            const { origin, rpID } = relyingParty(req);
            let verification;
            try {
                verification = await verifyRegistrationResponse({
                    response: credential,
                    expectedChallenge,
                    expectedOrigin: origin,
                    expectedRPID: rpID,
                    requireUserVerification: true,
                });
            } catch {
                return fail(res, 400, 'PASSKEY_FAILED', 'That passkey could not be saved. Try again.');
            }
            const info = verification.registrationInfo;
            if (!verification.verified || !info) {
                return fail(res, 400, 'PASSKEY_FAILED', 'That passkey could not be saved. Try again.');
            }
            const registered = info.credential;
            if (await findPasskeyByCredential(registered.id)) {
                return fail(res, 409, 'PASSKEY_EXISTS', 'That passkey is already added.');
            }
            const cleanName = typeof name === 'string' ? name.replace(/\p{Cc}/gu, '').trim().slice(0, 40) : '';
            const transports = cleanTransports(Array.isArray(credential.response?.transports)
                ? credential.response.transports
                : registered.transports || []);
            const saved = await insertPasskey({
                id: crypto.randomUUID(),
                userId,
                name: cleanName || 'Passkey',
                credentialId: registered.id,
                publicKey: Buffer.from(registered.publicKey).toString('base64url'),
                counter: Number(registered.counter) || 0,
                deviceType: info.credentialDeviceType,
                backedUp: Boolean(info.credentialBackedUp),
                transports,
                aaguid: info.aaguid || null,
            });
            res.json({ success: true, passkey: publicView(saved) });
        } catch (error) {
            if (error?.code === '23505') return fail(res, 409, 'PASSKEY_EXISTS', 'That passkey is already added.');
            console.error('[auth] Passkey registration failed:', error?.code || error?.name || 'error');
            fail(res, 500, 'INTERNAL_SERVER_ERROR', 'Something went wrong on our side. Try again in a minute.');
        }
    });

    app.delete('/api/auth/passkeys/:id', requireStudentAuth, async (req, res) => {
        noStore(res);
        try {
            const removed = await deletePasskeyForUser(req.params.id, req.user.studentId);
            if (!removed) return fail(res, 404, 'PASSKEY_NOT_FOUND', 'Passkey not found.');
            res.json({ success: true });
        } catch (error) {
            console.error('[auth] Passkey delete failed:', error?.code || error?.name || 'error');
            fail(res, 500, 'INTERNAL_SERVER_ERROR', 'Something went wrong on our side.');
        }
    });

    app.post('/api/auth/passkeys/sign-in/options', async (req, res) => {
        noStore(res);
        if (notSetUp(res)) return;
        if (limited(res, optionsByIp(ipOf(req)))) return;
        try {
            const { rpID } = relyingParty(req);
            const options = await generateAuthenticationOptions({
                rpID,
                timeout: 60000,
                userVerification: 'required',
            });
            const challengeId = await storeChallenge(options.challenge, 'authenticate', null);
            res.json({ challengeId, options });
        } catch (error) {
            console.error('[auth] Passkey sign-in options failed:', error?.code || error?.name || 'error');
            fail(res, 500, 'INTERNAL_SERVER_ERROR', 'Something went wrong on our side.');
        }
    });

    app.post('/api/auth/passkeys/sign-in/verify', async (req, res) => {
        noStore(res);
        if (notSetUp(res)) return;
        const { challengeId, response: credential } = req.body || {};
        const ip = ipOf(req);
        const credentialKey = looksLikeCredential(credential) ? crypto.createHash('sha256').update(credential.id).digest('hex') : ip;
        if (limited(res, [signInVerifyByIp(ip), signInVerifyByKey(credentialKey)].every(Boolean))) return;
        if (!looksLikeCredential(credential)) {
            return fail(res, 400, 'INVALID_PASSKEY_RESPONSE', 'That passkey could not be used. Try again or use an email code.');
        }
        try {
            const expectedChallenge = await consumeChallenge(challengeId, 'authenticate', null);
            if (!expectedChallenge) {
                return fail(res, 400, 'PASSKEY_CHALLENGE_EXPIRED', 'That passkey request expired. Try again.');
            }
            const passkey = await findPasskeyByCredential(credential.id);
            if (!passkey) {
                return fail(res, 401, 'PASSKEY_FAILED', 'That passkey could not be used. Try again or use an email code.');
            }
            const { origin, rpID } = relyingParty(req);
            let verification;
            try {
                verification = await verifyAuthenticationResponse({
                    response: credential,
                    expectedChallenge,
                    expectedOrigin: origin,
                    expectedRPID: rpID,
                    credential: {
                        id: passkey.credentialId,
                        publicKey: Buffer.from(passkey.publicKey, 'base64url'),
                        counter: passkey.counter,
                        transports: passkey.transports,
                    },
                    requireUserVerification: true,
                });
            } catch {
                return fail(res, 401, 'PASSKEY_FAILED', 'That passkey could not be used. Try again or use an email code.');
            }
            if (!verification.verified) {
                return fail(res, 401, 'PASSKEY_FAILED', 'That passkey could not be used. Try again or use an email code.');
            }
            const account = await getUserById(passkey.userId);
            if (!account) {
                return fail(res, 401, 'PASSKEY_FAILED', 'That passkey could not be used. Try again or use an email code.');
            }
            if (account.blacklisted) {
                return fail(res, 403, 'ACCOUNT_DISABLED', 'This account has been turned off. If that seems wrong, email synchron.work@gmail.com.');
            }
            await updatePasskeyCounter(passkey.id, verification.authenticationInfo.newCounter);
            const token = await issueSession(account.id);
            res.json({ token, user: toUser(account) });
        } catch (error) {
            console.error('[auth] Passkey sign-in failed:', error?.code || error?.name || 'error');
            fail(res, 500, 'INTERNAL_SERVER_ERROR', 'Something went wrong on our side. Try again in a minute.');
        }
    });
};

module.exports = { registerPasskeyRoutes, forgetPasskeysForUser };
