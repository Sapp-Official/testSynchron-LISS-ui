import { wantsLess } from '../../utils/petPrefs';
import './secret.css';

/** Type the app's name, anywhere there's nothing to type into, and it's spelled out. */
export const WORD = 'synchron';
/** Longer than this between letters and it isn't a word. */
const PAUSE = 1600;

let busy = false;
export const spellIt = () => {
    if (busy || wantsLess()) return;
    busy = true;
    import('./spell').then(({ spell }) => { if (!spell(WORD, () => { busy = false; })) busy = false; }).catch(() => { busy = false; });
};

const typing = (target) => target instanceof HTMLElement && (target.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) && !/^(checkbox|radio)$/.test(target.type)));

let sofar = '';

/** Listens ahead of the shortcuts, because the word has some of them in it. */
export const listenForWord = () => {
    let timer;
    const onKeyDown = (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.key.length !== 1) return;
        if (typing(event.target) || document.querySelector('dialog[open], .pop')) return void (sofar = '');
        const key = event.key.toLowerCase();
        sofar = key === WORD[sofar.length] ? sofar + key : key === WORD[0] ? key : '';
        clearTimeout(timer);
        timer = setTimeout(() => { sofar = ''; }, PAUSE);
        if (sofar.length < 2) return;
        event.preventDefault();
        if (sofar !== WORD) return;
        sofar = '';
        spellIt();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => {
        clearTimeout(timer);
        window.removeEventListener('keydown', onKeyDown, { capture: true });
    };
};
