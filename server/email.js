const { ConfigError, emailFrom, resendKey } = require('./env');
const { isProduction } = require('./security');

/** Emails go through Resend. Without a key, development prints them to the server console. */

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = '#1c1a17';
const SOFT = '#6b645a';
const CREAM = '#f6f1e7';
const PAPER = '#fffdf8';
const LINE = '#e6decf';

const codePage = (heading, body, otp, after) => `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escape(heading)}</title>
</head>
<body style="margin:0;padding:0;background:${CREAM};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM};">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;">
<tr><td style="padding:0 4px 20px;font:600 15px/1 ${FONT};color:${INK};letter-spacing:-0.01em;">Synchron<span style="color:${SOFT};letter-spacing:3px;" aria-hidden="true">&nbsp;&middot;&middot;&middot;&middot;&middot;</span></td></tr>
<tr><td style="background:${PAPER};border:1px solid ${LINE};border-radius:16px;padding:32px 28px 16px;">
<h1 style="margin:0 0 12px;font:600 24px/1.25 ${FONT};letter-spacing:-0.02em;color:${INK};">${escape(heading)}</h1>
${body.map((text) => `<p style="margin:0 0 16px;font:400 16px/1.55 ${FONT};color:${INK};">${escape(text)}</p>`).join('\n')}
<p style="margin:12px 0 24px;padding:14px 18px;background:${CREAM};border:1px solid ${LINE};border-radius:12px;font:600 28px/1.2 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;letter-spacing:6px;text-align:center;color:${INK};">${escape(otp)}</p>
<p style="margin:0 0 16px;font:400 14px/1.55 ${FONT};color:${SOFT};">${escape(after)}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

const otpEmail = (otp, expiresInMinutes = 10) => {
    const heading = 'Sign in to Synchron';
    const body = [`Enter this code to verify your email and sign in. It works once, for ${expiresInMinutes} minutes.`];
    const after = "If you didn't ask for this, ignore it and nothing will happen.";
    return {
        subject: `Your Synchron code: ${otp}`,
        text: [heading, otp, ...body, after, 'Synchron'].join('\n\n'),
        html: codePage(heading, body, otp, after),
    };
};

class EmailError extends Error {
    constructor(code) {
        super("Resend didn't accept the email");
        this.name = 'EmailError';
        this.code = code;
    }
}

const sendOtpEmail = async (to, otp) => {
    const mail = otpEmail(otp);
    const key = resendKey();
    if (!key) {
        if (isProduction()) throw new ConfigError('RESEND_API_KEY is not set, so sign-in codes cannot be sent.');
        console.info(`\n--- Email to ${to}: ${mail.subject}\n${mail.text}\n---\n`);
        return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let response;
    try {
        response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${key}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                from: emailFrom(),
                to,
                subject: mail.subject,
                text: mail.text,
                html: mail.html,
            }),
            signal: controller.signal,
        });
    } catch (error) {
        throw new EmailError(error?.name === 'AbortError' ? 'timeout' : 'network');
    } finally {
        clearTimeout(timer);
    }

    if (!response.ok) {
        let code = `HTTP_${response.status}`;
        try {
            const body = await response.json();
            if (body?.name) code = String(body.name);
        } catch {}
        throw new EmailError(code);
    }
};

module.exports = {
    otpEmail,
    sendOtpEmail,
    EmailError,
};
