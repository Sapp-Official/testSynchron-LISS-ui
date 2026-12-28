import React, { useEffect, useRef } from 'react';
import { drawPet, REST } from './draw';
import { usePetPrefs, setPetPrefs } from '../../utils/petPrefs';
import './pet.css';

const KINDS = [
    { id: 'bunny', label: 'Bunny' },
    { id: 'cat', label: 'Cat' },
    { id: 'bear', label: 'Bear' },
    { id: 'sprout', label: 'Sprout' }
];

const isPaper = () => !document.documentElement.classList.contains('dark');

const Portrait = ({ kind, chosen }) => {
    const canvas = useRef(null);
    useEffect(() => {
        const ctx = canvas.current?.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(2, 0, 0, 2, 0, 0);
        ctx.clearRect(0, 0, 96, 96);
        ctx.translate(48, 82);
        drawPet(ctx, 20, { ...REST, ears: chosen ? 0.6 : 0, blush: chosen ? 0.8 : 0.35 }, { kind, paper: isPaper() }, { eyes: chosen ? 'happy' : 'open', mouth: 'smile' }, { prop: null, propIn: 0, hat: null, hatIn: 0, pack: 0 }, { t: 0, ears: 0, tail: 0.2 });
    }, [kind, chosen]);
    return <canvas ref={canvas} width={192} height={192} aria-hidden />;
};

/** Which one, and what it's called. Only there once it's been turned on. */
export const PetChoices = () => {
    const { kind = 'bunny', name = '' } = usePetPrefs();
    const group = 'pet-kind';
    const field = 'pet-name';
    const save = (value) => {
        const next = String(value || '').trim().slice(0, 16);
        if (next !== name) setPetPrefs({ name: next });
    };
    return (
        <>
            <div role="radiogroup" aria-label="Which pet" className="pet-choices">
                {KINDS.map(({ id, label }) => (
                    <label key={id} className="pet-choice">
                        <input type="radio" name={group} checked={id === kind} onChange={() => setPetPrefs({ kind: id })} />
                        <Portrait kind={id} chosen={id === kind} />
                        {label}
                    </label>
                ))}
            </div>
            <form className="w-full max-w-xs" onSubmit={(e) => { e.preventDefault(); save(e.currentTarget.elements[field].value); }}>
                <label htmlFor={field} className="sr-only">Its name</label>
                <input
                    id={field}
                    defaultValue={name}
                    maxLength={16}
                    autoComplete="off"
                    placeholder="Its name: anything you like"
                    onBlur={(e) => save(e.target.value)}
                    className="h-9 w-full rounded-lg border border-m-line bg-m-card px-2.5 text-[13px] text-zinc-900 placeholder:text-zinc-400 dark:text-white"
                />
            </form>
        </>
    );
};
