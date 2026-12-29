import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, KeyRound, X } from 'lucide-react';
import { passkeyBrowserMessage, sendOtp, signInWithPasskey, verifyOtp } from '../services/api';
import { useCurtain } from './loader/curtain';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const AuthLoadingHold = ({ message }) => {
    useCurtain({
        wait: 0,
        message,
        hint: 'If your browser asks for local network access, choose Allow so Synchron can finish signing you in.'
    });
    return null;
};

const explain = (error) => {
    const browserMessage = passkeyBrowserMessage(error, { signIn: true });
    if (browserMessage) return browserMessage;
    if (error?.name === 'TypeError' || /failed to fetch|load failed|network|timed out|abort/i.test(error?.message || '')) {
        return 'We could not reach Synchron. Check your connection, then try again.';
    }
    if (error?.status === 429) return error.message || 'Too many tries. Wait a minute and try again.';
    switch (error?.code) {
        case 'INVALID_EMAIL': return 'That email does not look right.';
        case 'INVALID_OTP': return error.message || 'That code does not match. Check it and try again.';
        case 'OTP_EXPIRED': return 'That code has expired. Send a new one.';
        case 'TOO_MANY_ATTEMPTS': return 'Too many tries. Send a new code.';
        case 'EMAIL_UNAVAILABLE': return 'We cannot send emails right now. Try again a bit later.';
        case 'NOT_SET_UP': return 'Synchron is not fully set up yet. Try again later.';
        case 'ACCOUNT_DISABLED': return 'This account has been turned off. If that seems wrong, email synchron.work@gmail.com.';
        case 'PASSKEY_CHALLENGE_EXPIRED': return 'That passkey request expired. Try again.';
        case 'PASSKEY_FAILED': return error.message || 'That passkey could not be used. Try again or use an email code.';
        case 'PASSKEY_EXISTS': return 'That passkey is already added.';
        case 'TOO_MANY_PASSKEYS': return 'You can have up to 10 passkeys. Remove one in Settings first.';
    }
    return error?.message || 'Something went wrong at our end. Try again in a minute.';
};

const SignInDialog = ({ onClose }) => {
    const [step, setStep] = useState('email');
    const [email, setEmail] = useState('');
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [resending, setResending] = useState(false);
    const [passkeyBusy, setPasskeyBusy] = useState(false);
    const [authProcessing, setAuthProcessing] = useState(false);
    const [error, setError] = useState('');
    const [info, setInfo] = useState('');
    const firstFieldRef = useRef(null);

    useEffect(() => {
        firstFieldRef.current?.focus();
    }, [step]);

    useEffect(() => {
        const onKeyDown = (event) => {
            if (event.key === 'Escape' && !busy && !resending && !passkeyBusy) onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [busy, resending, passkeyBusy, onClose]);

    const submitPasskey = async () => {
        if (busy || passkeyBusy) return;
        setPasskeyBusy(true);
        setError('');
        setInfo('');
        setAuthProcessing(true);
        try {
            await signInWithPasskey();
            window.location.assign('/');
        } catch (err) {
            setError(explain(err));
            setPasskeyBusy(false);
            setAuthProcessing(false);
        }
    };

    const normalizedEmail = email.trim().toLowerCase();

    const submitEmail = async (event) => {
        event.preventDefault();
        if (busy) return;
        if (!EMAIL.test(normalizedEmail)) {
            setError('Enter a valid email address.');
            return;
        }
        setBusy(true);
        setError('');
        try {
            await sendOtp(normalizedEmail);
            setEmail(normalizedEmail);
            setCode('');
            setInfo(`We sent a 6-digit code to ${normalizedEmail}.`);
            setStep('code');
        } catch (err) {
            setError(explain(err));
        } finally {
            setBusy(false);
        }
    };

    const submitCode = async (event) => {
        event.preventDefault();
        if (busy) return;
        const otp = code.trim();
        if (!/^\d{6}$/.test(otp)) {
            setError('Enter the 6-digit code.');
            return;
        }
        setBusy(true);
        setError('');
        setAuthProcessing(true);
        try {
            await verifyOtp(normalizedEmail, otp);
            window.location.assign('/');
        } catch (err) {
            setError(explain(err));
            setBusy(false);
            setAuthProcessing(false);
        }
    };

    const resend = async () => {
        if (resending || busy) return;
        setResending(true);
        setError('');
        try {
            await sendOtp(normalizedEmail);
            setCode('');
            setInfo(`Sent a new code to ${normalizedEmail}.`);
        } catch (err) {
            setError(explain(err));
        } finally {
            setResending(false);
        }
    };

    const changeEmail = () => {
        setStep('email');
        setCode('');
        setError('');
        setInfo('');
    };

    return (
        <>
        {authProcessing && <AuthLoadingHold message={passkeyBusy ? 'Signing you in with your passkey' : 'Signing you in'} />}
        <motion.div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
        >
            <div className="absolute inset-0 bg-black/70" onClick={() => { if (!busy && !resending && !passkeyBusy) onClose(); }} />
            <motion.div
                role="dialog"
                aria-modal="true"
                aria-labelledby="sign-in-title"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.2 }}
                className="relative w-full max-w-md rounded-2xl border border-m-line bg-m-card p-6 text-zinc-900 dark:text-zinc-100"
            >
                <button
                    type="button"
                    onClick={onClose}
                    disabled={busy || resending || passkeyBusy}
                    aria-label="Close"
                    className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-900/[0.05] hover:text-zinc-900 disabled:opacity-40 dark:hover:bg-white/[0.06] dark:hover:text-white"
                >
                    <X size={16} />
                </button>

                {step === 'email' ? (
                    <form onSubmit={submitEmail}>
                        <h2 id="sign-in-title" className="mb-2 pr-8 text-xl font-semibold tracking-tight">Continue with email.</h2>
                        <p className="mb-5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                            Enter your email and we will send you a 6-digit code to sign in or create an account.
                        </p>
                        <label htmlFor="sign-in-email" className="mb-1.5 block text-sm font-medium">Email</label>
                        <input
                            ref={firstFieldRef}
                            id="sign-in-email"
                            name="email"
                            type="email"
                            inputMode="email"
                            autoComplete="username webauthn"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            value={email}
                            onChange={(event) => setEmail(event.target.value)}
                            disabled={busy}
                            placeholder="you@example.com"
                            className="w-full rounded-xl border border-m-line bg-m-panel px-3.5 py-2.5 text-sm outline-none focus:border-zinc-400 dark:focus:border-zinc-500"
                        />
                        {error && (
                            <p role="alert" className="mt-3 rounded-xl border border-rose-500/25 bg-rose-500/[0.07] px-3.5 py-2.5 text-sm text-rose-700 dark:text-rose-300">
                                {error}
                            </p>
                        )}
                        <div className="my-4 flex items-center gap-3">
                            <span className="h-px flex-1 bg-m-line" />
                            <span className="text-xs text-zinc-500 dark:text-zinc-400">or</span>
                            <span className="h-px flex-1 bg-m-line" />
                        </div>
                        <button
                            type="button"
                            onClick={submitPasskey}
                            disabled={busy || passkeyBusy}
                            className="flex h-10 w-full items-center justify-center gap-2 rounded-full border border-m-line bg-m-panel text-sm font-medium text-zinc-800 transition-colors hover:bg-zinc-900/[0.04] disabled:opacity-50 dark:text-zinc-100 dark:hover:bg-white/[0.06]"
                        >
                            <KeyRound size={16} />
                            {passkeyBusy ? 'Waiting for passkey' : 'Sign in with passkey'}
                        </button>
                        <div className="mt-5 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={onClose}
                                disabled={busy || passkeyBusy}
                                className="h-10 rounded-full px-4 text-sm font-medium text-zinc-600 transition-colors hover:text-zinc-900 disabled:opacity-40 dark:text-zinc-400 dark:hover:text-white"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={busy}
                                className="h-10 rounded-full bg-zinc-900 px-5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 dark:bg-white dark:text-zinc-950"
                            >
                                {busy ? 'Sending code' : 'Send code'}
                            </button>
                        </div>
                    </form>
                ) : (
                    <form onSubmit={submitCode}>
                        <h2 id="sign-in-title" className="mb-2 pr-8 text-xl font-semibold tracking-tight">Check your email.</h2>
                        <p className="mb-5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                            Enter the 6-digit code we sent to <strong className="font-medium text-zinc-900 dark:text-zinc-100">{normalizedEmail}</strong>.
                        </p>
                        <label htmlFor="sign-in-code" className="mb-1.5 block text-sm font-medium">Code</label>
                        <input
                            ref={firstFieldRef}
                            id="sign-in-code"
                            name="otp"
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            maxLength={6}
                            value={code}
                            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                            disabled={busy}
                            placeholder="123456"
                            className="w-full rounded-xl border border-m-line bg-m-panel px-3.5 py-2.5 text-base tracking-[0.3em] outline-none focus:border-zinc-400 dark:focus:border-zinc-500"
                        />
                        {info && !error && (
                            <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">{info}</p>
                        )}
                        {error && (
                            <p role="alert" className="mt-3 rounded-xl border border-rose-500/25 bg-rose-500/[0.07] px-3.5 py-2.5 text-sm text-rose-700 dark:text-rose-300">
                                {error}
                            </p>
                        )}
                        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                            <button
                                type="button"
                                onClick={changeEmail}
                                disabled={busy || resending}
                                className="inline-flex h-10 items-center gap-1.5 rounded-full px-2 text-sm font-medium text-zinc-600 transition-colors hover:text-zinc-900 disabled:opacity-40 dark:text-zinc-400 dark:hover:text-white"
                            >
                                <ArrowLeft size={15} /> Use a different email
                            </button>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={resend}
                                    disabled={busy || resending}
                                    className="h-10 rounded-full px-4 text-sm font-medium text-zinc-600 transition-colors hover:text-zinc-900 disabled:opacity-40 dark:text-zinc-400 dark:hover:text-white"
                                >
                                    {resending ? 'Sending' : 'Send a new code'}
                                </button>
                                <button
                                    type="submit"
                                    disabled={busy || resending}
                                    className="h-10 rounded-full bg-zinc-900 px-5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 dark:bg-white dark:text-zinc-950"
                                >
                                    {busy ? 'Verifying' : 'Verify'}
                                </button>
                            </div>
                        </div>
                    </form>
                )}
            </motion.div>
        </motion.div>
        </>
    );
};

export default SignInDialog;
