const { isProduction } = require('./security');

class ConfigError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ConfigError';
    }
}

const read = (name) => process.env[name]?.trim() || undefined;

/** At least 32 characters in production; development uses a fallback so local sign-in works with no setup. */
const authSecret = () => {
    const secret = read('BETTER_AUTH_SECRET');
    if (secret && secret.length >= 32) return secret;
    if (isProduction()) {
        throw new ConfigError('BETTER_AUTH_SECRET is missing or shorter than 32 characters. Make one with: openssl rand -base64 32');
    }
    return secret ?? 'for-development-only-not-a-real-secret-at-all';
};

const resendKey = () => read('RESEND_API_KEY');
const emailFrom = () => read('EMAIL_FROM') ?? 'Synchron <hello@synchron.work>';
/** The site's public address, when it differs from the request host. */
const appUrl = () => {
    const value = read('NEXT_PUBLIC_APP_URL');
    if (!value) return null;
    try {
        return new URL(value).origin;
    } catch {
        return null;
    }
};
const adminEmails = () => new Set(
    (read('ADMIN_EMAILS') ?? '')
        .split(',')
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean)
);

module.exports = {
    ConfigError,
    authSecret,
    resendKey,
    emailFrom,
    adminEmails,
    appUrl,
};
