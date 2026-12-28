const crypto = require('crypto');
const db = require('./db');
const { ConfigError, authSecret } = require('./env');
const { sendOtpEmail, EmailError } = require('./email');
const { makeLimiter } = require('./security');
const { registerPasskeyRoutes } = require('./passkeys');

/** Email-code sign-in: 6 digits, one use, 10 minutes, three tries. Sessions last 30 days. */
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 3;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const memoryOtps = [];
const memorySessions = new Map();

const sendByIp = makeLimiter(30, 60 * 60 * 1000);
const sendByEmail = makeLimiter(6, 60 * 60 * 1000);
const guessByIp = makeLimiter(60, 60 * 1000);
const guessByEmail = makeLimiter(100, 60 * 60 * 1000);
const guessHere = makeLimiter(10, 10 * 60 * 1000);

const hash = (secret, value) => crypto.createHmac('sha256', secret).update(value).digest('hex');
const emailHash = (email) => hash(authSecret(), `otp-email:${email}`);
const codeHash = (emailDigest, code) => hash(authSecret(), `otp-code:${emailDigest}:${code}`);
const tokenHash = (token) => hash(authSecret(), `session:${token}`);

const sameHash = (left, right) => {
    if (typeof left !== 'string' || typeof right !== 'string') return false;
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const bearer = (req) => {
    const header = req.headers?.authorization || '';
    return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
};

const nameFromEmail = (email) => {
    const local = String(email).split('@')[0] || 'Student';
    const words = local.split(/[._-]+/).filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1));
    return (words.join(' ') || 'Student').slice(0, 40);
};

const toUser = (account) => {
    const email = String(account.email || '').trim();
    const name = String(account.name || '').trim() || nameFromEmail(email);
    const parts = name.split(/\s+/).filter(Boolean);
    return {
        studentId: String(account.id),
        givenName: parts[0] || '',
        surname: parts.slice(1).join(' '),
        email,
        yearGroup: account.year ?? null,
        name,
        role: account.role || 'Student',
    };
};

const pruneMemory = () => {
    const now = Date.now();
    for (let i = memoryOtps.length - 1; i >= 0; i--) {
        if (memoryOtps[i].expiresAt <= now || memoryOtps[i].consumedAt) memoryOtps.splice(i, 1);
    }
    for (const [key, session] of memorySessions) {
        if (session.expiresAt <= now) memorySessions.delete(key);
    }
};

const storeOtp = async (emailDigest, digest, expiresAt) => {
    if (db.hasDb()) {
        await db.query('UPDATE auth_otp_codes SET consumed_at = NOW() WHERE email_hash = $1 AND consumed_at IS NULL', [emailDigest]);
        await db.query("DELETE FROM auth_otp_codes WHERE expires_at < NOW() - INTERVAL '1 day'");
        await db.query('INSERT INTO auth_otp_codes (email_hash, code_hash, expires_at) VALUES ($1, $2, $3)', [emailDigest, digest, expiresAt]);
        return;
    }
    pruneMemory();
    for (const record of memoryOtps) {
        if (record.emailDigest === emailDigest) record.consumedAt = Date.now();
    }
    memoryOtps.push({
        emailDigest,
        digest,
        expiresAt: expiresAt.getTime(),
        attempts: 0,
        consumedAt: null,
    });
};

const consumeOtp = async (emailDigest, code) => {
    if (db.hasDb()) {
        const found = await db.query(
            `SELECT id, code_hash, attempts FROM auth_otp_codes
             WHERE email_hash = $1 AND consumed_at IS NULL AND expires_at > NOW()
             ORDER BY created_at DESC LIMIT 1`,
            [emailDigest]
        );
        const record = found.rows[0];
        if (!record) return 'expired';
        if (record.attempts >= OTP_MAX_ATTEMPTS) return 'too_many';
        if (!sameHash(codeHash(emailDigest, code), record.code_hash)) {
            await db.query('UPDATE auth_otp_codes SET attempts = attempts + 1 WHERE id = $1', [record.id]);
            return 'invalid';
        }
        const consumed = await db.query(
            'UPDATE auth_otp_codes SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL RETURNING id',
            [record.id]
        );
        return consumed.rows.length ? 'ok' : 'expired';
    }

    const now = Date.now();
    const record = [...memoryOtps].reverse().find(
        (item) => item.emailDigest === emailDigest && !item.consumedAt && item.expiresAt > now
    );
    if (!record) return 'expired';
    if (record.attempts >= OTP_MAX_ATTEMPTS) return 'too_many';
    if (!sameHash(codeHash(emailDigest, code), record.digest)) {
        record.attempts += 1;
        return 'invalid';
    }
    record.consumedAt = now;
    return 'ok';
};

const createSession = async (digest, userId, expiresAt) => {
    if (db.hasDb()) {
        await db.query('DELETE FROM auth_sessions WHERE expires_at < NOW()');
        await db.query('INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [digest, userId, expiresAt]);
        return;
    }
    pruneMemory();
    memorySessions.set(digest, { userId: String(userId), expiresAt: expiresAt.getTime() });
};

const findSession = async (digest, getUserById) => {
    if (!digest) return null;
    if (db.hasDb()) {
        const result = await db.query(
            `SELECT u.id, u.email, u.name, u.year, u.role, u.blacklisted
             FROM auth_sessions s JOIN app_users u ON u.id = s.user_id
             WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
            [digest]
        );
        const row = result.rows[0];
        return row && !row.blacklisted ? toUser(row) : null;
    }
    const session = memorySessions.get(digest);
    if (!session || session.expiresAt <= Date.now()) {
        memorySessions.delete(digest);
        return null;
    }
    const account = await getUserById(session.userId);
    return account && !account.blacklisted ? toUser(account) : null;
};

const deleteSession = async (digest) => {
    if (!digest) return;
    if (db.hasDb()) {
        await db.query('DELETE FROM auth_sessions WHERE token_hash = $1', [digest]);
        return;
    }
    memorySessions.delete(digest);
};

const issueSession = async (userId) => {
    const token = crypto.randomBytes(32).toString('base64url');
    await createSession(tokenHash(token), userId, new Date(Date.now() + SESSION_TTL_MS));
    return token;
};

const noStore = (res) => res.setHeader('Cache-Control', 'no-store');
const fail = (res, status, code, message) => res.status(status).json({ code, message });

const createAuth = ({ upsertUser, findUserByEmail, getUserById, localUser }) => {
    const authenticateRequest = async (req) => {
        if (process.env.BYPASS_AUTH === 'true') {
            return { user: { ...localUser }, token: null };
        }
        const token = bearer(req);
        if (!token) return null;
        try {
            const user = await findSession(tokenHash(token), getUserById);
            return user ? { user, token } : null;
        } catch (error) {
            if (error instanceof ConfigError) return null;
            throw error;
        }
    };

    const requireStudentAuth = async (req, res, next) => {
        try {
            const authenticated = await authenticateRequest(req);
            if (!authenticated) return fail(res, 401, 'UNAUTHORIZED', 'Sign in required.');
            req.user = authenticated.user;
            req.sessionToken = authenticated.token;
            return next();
        } catch (error) {
            console.error('[auth] Session check failed:', error?.code || error?.name || 'error');
            return fail(res, 500, 'INTERNAL_SERVER_ERROR', 'Something went wrong on our side.');
        }
    };

    const registerAuthRoutes = (app) => {
        app.post('/api/auth/otp/send', async (req, res) => {
            noStore(res);
            const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
            if (!EMAIL.test(email) || email.length > 254) {
                return fail(res, 400, 'INVALID_EMAIL', 'Enter a valid email address.');
            }
            const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
            try {
                authSecret();
            } catch (error) {
                console.error('[auth] OTP send failed: configuration is missing');
                return fail(res, 503, 'NOT_SET_UP', 'Synchron is not fully set up yet. Try again later.');
            }
            const ipOk = sendByIp(ip);
            const emailOk = sendByEmail(email);
            if (!ipOk || !emailOk) {
                res.setHeader('Retry-After', '60');
                return fail(res, 429, 'TOO_MANY_REQUESTS', 'Too many tries. Wait a minute and try again.');
            }
            try {
                const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
                const emailDigest = emailHash(email);
                await sendOtpEmail(email, code);
                await storeOtp(emailDigest, codeHash(emailDigest, code), new Date(Date.now() + OTP_TTL_MS));
                return res.json({ ok: true });
            } catch (error) {
                console.error('[auth] OTP send failed:', error instanceof EmailError ? error.code : error?.name || 'error');
                return fail(res, 503, 'EMAIL_UNAVAILABLE', 'We cannot send emails right now. Try again a bit later.');
            }
        });

        app.post('/api/auth/otp/verify', async (req, res) => {
            noStore(res);
            const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
            const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
            if (!EMAIL.test(email) || email.length > 254) {
                return fail(res, 400, 'INVALID_EMAIL', 'Enter a valid email address.');
            }
            if (!/^\d{6}$/.test(otp)) return fail(res, 400, 'INVALID_OTP', 'Enter the 6-digit code.');
            const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
            const checks = [guessByIp(ip), guessByEmail(email), guessHere(`${email} ${ip}`)];
            if (checks.includes(false)) {
                res.setHeader('Retry-After', '60');
                return fail(res, 429, 'TOO_MANY_REQUESTS', 'Too many tries. Wait a minute and try again.');
            }
            try {
                const result = await consumeOtp(emailHash(email), otp);
                if (result === 'expired') return fail(res, 400, 'OTP_EXPIRED', 'That code has expired. Send a new one.');
                if (result === 'too_many') return fail(res, 400, 'TOO_MANY_ATTEMPTS', 'Too many tries. Send a new code.');
                if (result === 'invalid') return fail(res, 400, 'INVALID_OTP', 'That code does not match. Check it and try again.');

                const existing = await findUserByEmail(email);
                const account = await upsertUser({
                    id: existing?.id || crypto.randomUUID(),
                    email,
                    name: existing?.name || nameFromEmail(email),
                    year: existing?.year ?? null,
                });
                if (account.blacklisted) {
                    return fail(res, 403, 'ACCOUNT_DISABLED', 'This account has been turned off. If that seems wrong, email synchron.work@gmail.com.');
                }
                const token = await issueSession(account.id);
                return res.json({ token, user: toUser(account) });
            } catch (error) {
                if (error instanceof ConfigError) {
                    console.error('[auth] OTP verify failed: configuration is missing');
                    return fail(res, 503, 'NOT_SET_UP', 'Synchron is not fully set up yet. Try again later.');
                }
                console.error('[auth] OTP verify failed:', error?.code || error?.name || 'error');
                return fail(res, 500, 'INTERNAL_SERVER_ERROR', 'Something went wrong on our side. Try again in a minute.');
            }
        });

        app.post('/api/auth/logout', async (req, res) => {
            noStore(res);
            const token = bearer(req);
            if (token) {
                try {
                    await deleteSession(tokenHash(token));
                } catch (error) {
                    console.error('[auth] Logout failed:', error?.code || error?.name || 'error');
                }
            }
            res.status(204).end();
        });

        app.get('/api/auth/me', requireStudentAuth, (req, res) => {
            noStore(res);
            res.json(req.user);
        });

        app.get('/api/auth/session', requireStudentAuth, (req, res) => {
            noStore(res);
            res.status(204).end();
        });

        registerPasskeyRoutes(app, { requireStudentAuth, issueSession, toUser, getUserById, noStore, fail });
    };

    return { authenticateRequest, requireStudentAuth, registerAuthRoutes };
};

module.exports = { createAuth };
