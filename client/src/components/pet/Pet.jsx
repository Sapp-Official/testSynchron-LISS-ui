import { useEffect, useMemo, useRef } from 'react';
import { doingNow } from './brain';
import { askPet } from './ears';
import { firstTime, wantsLess } from '../../utils/petPrefs';
import './pet.css';

/** The creature on the shelf at the corner of Home, for anyone who's turned it on in Settings. Goes inside the shelf's box. */
export const Pet = ({ view, kind, name, pi = false, rest = false }) => {
    const spot = useRef(null);
    const creature = useRef(null);
    const doing = useMemo(() => {
        const current = doingNow(view);
        return rest ? { ...current, id: 'resting', says: 'sitting on the timetable', tricks: [], every: [30, 60] } : current;
    }, [JSON.stringify(view), rest]);
    const latest = useRef({ doing, kind });
    useEffect(() => { latest.current = { doing, kind }; });

    useEffect(() => {
        const at = spot.current;
        const ring = at?.closest('.pet-shelf');
        if (!at || !ring) return undefined;
        let gone = false;
        import('./creature').then(({ createCreature }) => {
            if (gone) return;
            const { doing: now, kind: which } = latest.current;
            // It hatches the first time, and again if they pick another.
            const still = wantsLess();
            const hatch = now.id !== 'asleep' && firstTime('synchron:pet', which);
            creature.current = createCreature(ring, at, { doing: now, kind: which, hatch: hatch && !still, still });
        }).catch(() => {});
        return () => {
            gone = true;
            creature.current?.destroy();
            creature.current = null;
        };
    }, []);

    // What it's doing changes a handful of times a day, though the view is a new one every second.
    const key = JSON.stringify({ id: doing.id, says: doing.says, prop: doing.prop, hat: doing.hat, pack: doing.pack });
    useEffect(() => { creature.current?.update(latest.current.doing, kind); }, [key, kind]);
    useEffect(() => { if (pi) askPet('pi'); }, [pi]);

    return (
        <button
            ref={spot}
            type="button"
            className="pet"
            aria-label={`${name || 'Your ring pet'}, ${doing.says}. Pat`}
            // A finger or a mouse is dealt with as it happens. This is for the keyboard, and for screen readers.
            onClick={(event) => { if (event.detail === 0) creature.current?.pat(); }}
            onContextMenu={(event) => event.preventDefault()}
        />
    );
};
