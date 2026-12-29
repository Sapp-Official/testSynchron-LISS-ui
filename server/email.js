const { ConfigError, appUrl, emailFrom, resendKey } = require('./env');
const { isProduction } = require('./security');

/** Emails go through Resend. Without a key, development prints them to the server console. */

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace";

const PAGE = '#f5eee2';
const PANEL = '#fbf6ed';
const CARD = '#fffcf6';
const LINE = '#e2dacb';
const INK = '#181512';
const INK_2 = '#5a544a';
const INK_3 = '#6c6458';

const logoUrl = () => `${appUrl() ?? 'https://liss.synchron.work'}/synchron-ring-warm-icon.png`;

const codePage = (heading, body, otp, after) => `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escape(heading)}</title>
</head>
<body style="margin:0;padding:0;background:${PAGE};color:${INK};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PAGE};">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:440px;">
<tr><td style="padding:0 2px 16px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" style="padding-right:8px;"><img src="${escape(logoUrl())}" width="24" height="24" alt="" style="display:block;width:24px;height:24px;border-radius:6px;border:0;"></td>
<td valign="middle" style="font:600 15px/1 ${FONT};color:${INK};letter-spacing:-0.015em;">Synchron</td>
</tr></table>
</td></tr>
<tr><td style="background:${CARD};border:1px solid ${LINE};border-radius:14px;padding:28px 24px 12px;">
<h1 style="margin:0 0 10px;font:600 22px/1.25 ${FONT};letter-spacing:-0.02em;color:${INK};">${escape(heading)}</h1>
${body.map((text) => `<p style="margin:0 0 18px;font:400 15px/1.5 ${FONT};color:${INK_2};">${escape(text)}</p>`).join('\n')}
<p style="margin:0 0 20px;padding:14px 16px;background:${PANEL};border:1px solid ${LINE};border-radius:10px;font:600 28px/1.2 ${MONO};font-variant-numeric:tabular-nums;letter-spacing:6px;text-align:center;color:${INK};">${escape(otp)}</p>
<p style="margin:0 0 16px;font:400 13px/1.5 ${FONT};color:${INK_3};">${escape(after)}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

const otpEmail = (otp, expiresInMinutes = 10) => {
    const heading = 'Sign in to Synchron';
    const body = [`Enter this code to sign in. It expires in ${expiresInMinutes} minutes.`];
    const after = "If you didn't ask for this, ignore it.";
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
