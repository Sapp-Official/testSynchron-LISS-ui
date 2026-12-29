import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Loader2, Trash2 } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { addDays, format, getDay, isToday, parseISO } from 'date-fns';
import { deleteTask, fetchTasks, saveTask } from '../services/api';
import './tasks.css';

const LINGER = 720;
const FOLD = { duration: 0.22, ease: [0.2, 0.8, 0.2, 1] };

const ARC_PATHS = [
    'M24 8 A16 16 0 0 1 39.2 19.1',
    'M39.2 28.9 A16 16 0 0 1 24 40',
    'M14.6 37 A16 16 0 0 1 8.8 28.9',
    'M8.8 19.1 A16 16 0 0 1 18.6 9',
    'M20.6 8.4 A16 16 0 0 1 24 8',
];

const todayKey = () => format(new Date(), 'yyyy-MM-dd');

const dueDateLabel = (value, groupId) => {
    if (!value) return '';
    const date = parseISO(String(value).slice(0, 10));
    if (groupId === 'today' || groupId === 'tomorrow') return '';
    return isToday(date) ? 'Today' : format(date, 'EEE, d MMM');
};

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const sortByDueDate = (tasks) => [...tasks].sort((a, b) => String(a.dueDate || '9').localeCompare(String(b.dueDate || '9')));

const groupTasks = (tasks, today, finishing) => {
    const todayDate = parseISO(today);
    const tomorrow = format(addDays(todayDate, 1), 'yyyy-MM-dd');
    const daysUntilSunday = (7 - getDay(todayDate)) % 7;
    const sunday = format(addDays(todayDate, daysUntilSunday), 'yyyy-MM-dd');
    const nextSunday = format(addDays(parseISO(sunday), 7), 'yyyy-MM-dd');
    const defs = [
        { id: 'overdue', title: 'Overdue', matches: (task) => task.dueDate && task.dueDate < today },
        { id: 'today', title: 'Today', matches: (task) => task.dueDate === today },
        { id: 'tomorrow', title: 'Tomorrow', matches: (task) => task.dueDate === tomorrow },
        { id: 'week', title: 'Later this week', matches: (task) => task.dueDate > tomorrow && task.dueDate <= sunday },
        { id: 'next', title: 'Next week', matches: (task) => task.dueDate > sunday && task.dueDate <= nextSunday },
        { id: 'later', title: 'Later', matches: (task) => task.dueDate > nextSunday },
        { id: 'none', title: 'No date', matches: (task) => !task.dueDate },
    ];
    const visible = tasks.filter((task) => task.status !== 'Completed' || finishing.has(task.id));
    return defs
        .map((def) => ({
            id: def.id,
            title: def.title,
            tasks: visible.filter(def.matches).sort((a, b) => String(a.dueDate || '9').localeCompare(String(b.dueDate || '9'))),
        }))
        .filter((group) => group.tasks.length > 0);
};

const doneTasks = (tasks, finishing) => tasks
    .filter((task) => task.status === 'Completed' && !finishing.has(task.id))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

const SubjectDot = ({ colour }) => (
    <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: colour || 'var(--accent, #2563eb)' }}
    />
);

const RoundCheckbox = ({ checked, onChange, label }) => (
    <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={label}
        onClick={(e) => { e.stopPropagation(); onChange(!checked); }}
        className={`mt-[13px] grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border transition-colors ${
            checked
                ? 'border-accent bg-accent text-white'
                : 'border-zinc-300 bg-transparent hover:border-zinc-500 dark:border-zinc-600 dark:hover:border-zinc-400'
        }`}
    >
        {checked && <Check size={11} strokeWidth={3} />}
    </button>
);

const Editor = ({ task, subjects, onSave, onDelete, onClose }) => {
    const [title, setTitle] = useState(task.title);
    const [notes, setNotes] = useState(task.notes || '');
    const [subjectId, setSubjectId] = useState(task.subjectId || '');
    const [dueDate, setDueDate] = useState(task.dueDate ? String(task.dueDate).slice(0, 10) : '');

    const save = () => {
        const subjectLabel = subjects.find((s) => s.id === subjectId)?.label || '';
        const next = {
            ...task,
            title: title.trim() || task.title,
            notes: notes.trim(),
            subjectId: subjectId || null,
            subject: subjectLabel,
            dueDate: dueDate || null,
        };
        if (
            next.title !== task.title
            || next.notes !== (task.notes || '')
            || next.subjectId !== (task.subjectId || null)
            || next.dueDate !== (task.dueDate ? String(task.dueDate).slice(0, 10) : null)
        ) {
            onSave(next);
        } else {
            onClose();
        }
    };

    return (
        <form
            className="grid gap-3 rounded-2xl bg-zinc-900/[0.03] px-4 pb-3 pt-4 dark:bg-white/[0.04]"
            onSubmit={(e) => { e.preventDefault(); save(); }}
            onKeyDown={(e) => {
                if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
            }}
        >
            <input
                aria-label="Task"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={140}
                autoFocus
                className="w-full rounded-lg border border-m-line bg-m-panel px-3 py-2 text-sm font-medium text-zinc-900 outline-none focus:border-accent dark:text-white"
            />
            <textarea
                aria-label="Notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={2000}
                rows={2}
                placeholder="Notes"
                className="w-full resize-none rounded-lg border border-m-line bg-m-panel px-3 py-2 text-sm text-zinc-800 outline-none placeholder:text-zinc-400 focus:border-accent dark:text-zinc-100"
            />
            <div className="flex flex-wrap items-center gap-2">
                <select
                    aria-label="Subject"
                    value={subjectId}
                    onChange={(e) => setSubjectId(e.target.value)}
                    className="rounded-lg border border-m-line bg-m-panel px-2.5 py-1.5 text-xs text-zinc-700 outline-none focus:border-accent dark:text-zinc-200"
                >
                    <option value="">No subject</option>
                    {subjects.map((subject) => (
                        <option key={subject.id} value={subject.id}>{subject.label}</option>
                    ))}
                </select>
                <input
                    aria-label="Due date"
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="rounded-lg border border-m-line bg-m-panel px-2.5 py-1.5 text-xs text-zinc-700 outline-none focus:border-accent dark:text-zinc-200"
                />
            </div>
            <div className="flex items-center gap-2">
                <button
                    type="submit"
                    className="h-8 rounded-lg bg-zinc-900 px-3 text-xs font-medium text-white transition hover:opacity-85 dark:bg-white dark:text-zinc-900"
                >
                    Save
                </button>
                <button
                    type="button"
                    onClick={onClose}
                    className="h-8 rounded-lg px-2.5 text-xs font-medium text-zinc-600 transition hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                >
                    Cancel
                </button>
                <button
                    type="button"
                    onClick={() => { onClose(); onDelete(task); }}
                    className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
                >
                    <Trash2 size={14} /> Delete
                </button>
            </div>
        </form>
    );
};

const Line = ({ task, groupId, subjects, editing, onEdit, onDone, onSave, onDelete }) => {
    const subject = subjects.find((s) => s.id === task.subjectId);
    const done = task.status === 'Completed';
    const late = !done && groupId === 'overdue';
    const due = dueDateLabel(task.dueDate, groupId);

    return (
        <motion.li
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={FOLD}
            className="task"
        >
            {editing ? (
                <div className="py-2">
                    <Editor
                        task={task}
                        subjects={subjects}
                        onSave={onSave}
                        onDelete={onDelete}
                        onClose={() => onEdit(null)}
                    />
                </div>
            ) : (
                <div className="task__row">
                    <RoundCheckbox
                        checked={done}
                        onChange={(on) => onDone(task, on)}
                        label={`Done: ${task.title}`}
                    />
                    <button type="button" onClick={() => onEdit(task.id)} className="task__open">
                        <span className="sr-only">Edit </span>
                        <span className="task__text">
                            <span className={`task__title text-[15px] text-zinc-900 dark:text-zinc-100 ${done ? 'task__title--done' : ''}`}>
                                <span>{task.title}</span>
                            </span>
                            {task.notes && <span className="task__notes">{task.notes}</span>}
                        </span>
                        <span className="task__meta">
                            {(subject || task.subject) && (
                                <span className="flex min-w-0 items-center gap-2">
                                    <SubjectDot colour={subject?.colour} />
                                    <span className="truncate">{subject?.label || task.subject}</span>
                                </span>
                            )}
                            {due && (
                                <span className={`shrink-0 tabular-nums ${late ? 'text-red-600 dark:text-red-400' : ''}`}>
                                    {due}
                                </span>
                            )}
                        </span>
                    </button>
                </div>
            )}
        </motion.li>
    );
};

const AllDone = ({ lit }) => (
    <div className="py-12 text-center">
        <svg viewBox="4 4 40 40" width="72" height="72" aria-hidden="true" className={`alldone mx-auto mb-4 ${lit ? 'alldone--lit' : ''}`}>
            <g fill="none" strokeWidth="4.6" strokeLinecap="round">
                {ARC_PATHS.map((d) => <path key={d} d={d} className="stroke-zinc-200 dark:stroke-zinc-800" />)}
                {ARC_PATHS.map((d, i) => <path key={`lit-${d}`} d={d} className="alldone__arc" style={{ animationDelay: `${i * 90}ms` }} />)}
            </g>
        </svg>
        <h3 className="text-[15px] font-semibold text-zinc-900 dark:text-white">
            {lit ? 'That’s everything' : 'Nothing to do'}
        </h3>
        <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-500 dark:text-zinc-400">
            {lit
                ? 'Every task on your list is done.'
                : 'Homework, forms to bring back, things to remember. Type them in above, with the subject and the day if you like.'}
        </p>
    </div>
);

export default function TasksView({ subjects = [] }) {
    const [tasks, setTasks] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [title, setTitle] = useState('');
    const [subjectId, setSubjectId] = useState('');
    const [dueDate, setDueDate] = useState('');
    const [saving, setSaving] = useState(false);
    const [editing, setEditing] = useState(null);
    const [showDone, setShowDone] = useState(false);
    const [finishing, setFinishing] = useState(() => new Set());
    const [finished, setFinished] = useState(false);
    const timers = useRef(new Set());
    const doneId = useId();

    useEffect(() => {
        const all = timers.current;
        return () => all.forEach(clearTimeout);
    }, []);

    const refresh = useCallback(async () => {
        try {
            const data = await fetchTasks();
            setTasks(Array.isArray(data?.tasks) ? data.tasks : []);
            setError('');
        } catch (requestError) {
            setError(requestError.message || 'Could not load tasks.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { refresh(); }, [refresh]);

    const addTask = async (event) => {
        event.preventDefault();
        if (!title.trim() || saving) return;

        setSaving(true);
        setError('');
        const task = {
            id: crypto.randomUUID(),
            title: title.trim(),
            subjectId: subjectId || null,
            subject: subjects.find((item) => item.id === subjectId)?.label || '',
            dueDate: dueDate || null,
            status: 'Pending',
            notes: '',
        };

        try {
            const result = await saveTask(task);
            setTasks((current) => sortByDueDate([...current, result.task]));
            setTitle('');
            setSubjectId('');
            setDueDate('');
        } catch (requestError) {
            setError(requestError.message || 'Could not save task.');
        } finally {
            setSaving(false);
        }
    };

    const onDone = async (task, on) => {
        const updated = { ...task, status: on ? 'Completed' : 'Pending' };
        const openBefore = tasks.filter((t) => t.status !== 'Completed').length;
        setTasks((current) => current.map((item) => (item.id === task.id ? updated : item)));

        if (!on) {
            setFinishing((s) => new Set([...s].filter((id) => id !== task.id)));
        } else {
            if ('vibrate' in navigator) navigator.vibrate(8);
            setFinished(openBefore === 1);
            setFinishing((s) => new Set([...s, task.id]));
            const timer = setTimeout(() => {
                timers.current.delete(timer);
                setFinishing((s) => new Set([...s].filter((id) => id !== task.id)));
            }, LINGER);
            timers.current.add(timer);
        }

        try {
            await saveTask(updated);
        } catch (requestError) {
            setTasks((current) => current.map((item) => (item.id === task.id ? task : item)));
            setError(requestError.message || 'Could not update task.');
        }
    };

    const updateTask = async (task) => {
        const previous = tasks.find((item) => item.id === task.id);
        setTasks((current) => sortByDueDate(current.map((item) => (item.id === task.id ? task : item))));
        setEditing(null);
        try {
            const result = await saveTask(task);
            setTasks((current) => current.map((item) => (item.id === task.id ? result.task : item)));
        } catch (requestError) {
            if (previous) setTasks((current) => current.map((item) => (item.id === task.id ? previous : item)));
            setError(requestError.message || 'Could not update task.');
        }
    };

    const removeTask = async (task) => {
        setTasks((current) => current.filter((item) => item.id !== task.id));
        try {
            await deleteTask(task.id);
        } catch (requestError) {
            setTasks((current) => sortByDueDate([...current, task]));
            setError(requestError.message || 'Could not delete task.');
        }
    };

    const today = todayKey();
    const groups = useMemo(() => groupTasks(tasks, today, finishing), [tasks, today, finishing]);
    const done = useMemo(() => doneTasks(tasks, finishing), [tasks, finishing]);
    const open = tasks.filter((t) => t.status !== 'Completed');
    const urgent = groups
        .filter((g) => g.id === 'overdue' || g.id === 'today')
        .flatMap((g) => g.tasks)
        .filter((t) => t.status !== 'Completed').length;

    const subtitle = urgent
        ? `${urgent} due today${groups[0]?.id === 'overdue' ? ' or overdue' : ''}`
        : open.length
            ? `${plural(open.length, 'task')} to do, nothing due today`
            : 'Homework and things to remember';

    const renderLine = (task, groupId) => (
        <Line
            key={task.id}
            task={task}
            groupId={groupId}
            subjects={subjects}
            editing={editing === task.id}
            onEdit={setEditing}
            onDone={onDone}
            onSave={updateTask}
            onDelete={removeTask}
        />
    );

    return (
        <MotionConfig reducedMotion="user">
            <div className="mx-auto w-full max-w-[44rem]">
                <header className="mb-6 max-md:mb-4">
                    <h2 className="text-3xl font-semibold tracking-tight text-zinc-900 dark:text-white">Tasks</h2>
                    <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{subtitle}</p>
                </header>

                <form
                    onSubmit={addTask}
                    className="rounded-2xl bg-zinc-900/[0.03] px-3 py-2 transition focus-within:bg-zinc-900/[0.045] dark:bg-white/[0.04] dark:focus-within:bg-white/[0.06]"
                >
                    <label className="sr-only" htmlFor="new-task-title">New task</label>
                    <input
                        id="new-task-title"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        maxLength={140}
                        placeholder="Add a task..."
                        className="w-full bg-transparent px-1 py-1.5 text-[15px] text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-white"
                    />
                    <div className="mt-1 flex flex-wrap items-center gap-2 px-1 pb-0.5">
                        <select
                            aria-label="Subject"
                            value={subjectId}
                            onChange={(e) => setSubjectId(e.target.value)}
                            className="rounded-md bg-transparent py-1 text-xs text-zinc-500 outline-none hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                        >
                            <option value="">No subject</option>
                            {subjects.map((subject) => (
                                <option key={subject.id} value={subject.id}>{subject.label}</option>
                            ))}
                        </select>
                        <input
                            aria-label="Due date"
                            type="date"
                            value={dueDate}
                            onChange={(e) => setDueDate(e.target.value)}
                            className="rounded-md bg-transparent py-1 text-xs text-zinc-500 outline-none hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                        />
                        {title.trim() && (
                            <button
                                type="submit"
                                disabled={saving}
                                className="ml-auto h-7 rounded-md bg-zinc-900 px-2.5 text-xs font-medium text-white transition hover:opacity-85 disabled:opacity-40 dark:bg-white dark:text-zinc-900"
                            >
                                Add
                            </button>
                        )}
                    </div>
                </form>

                {error && (
                    <p role="alert" className="mt-4 rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2 text-sm text-red-600 dark:text-red-300">
                        {error}
                    </p>
                )}

                <div className="mt-6">
                    {loading ? (
                        <div className="flex justify-center py-16 text-zinc-400">
                            <Loader2 className="animate-spin" size={22} />
                        </div>
                    ) : (
                        <>
                            <AnimatePresence initial={false}>
                                {groups.map((group) => (
                                    <motion.section
                                        key={group.id}
                                        initial={{ opacity: 0 }}
                                        animate={{ opacity: 1 }}
                                        exit={{ opacity: 0 }}
                                        transition={FOLD}
                                        className="mb-7"
                                    >
                                        <h3 className={`mb-1 text-[13px] font-medium ${group.id === 'overdue' ? 'text-red-600 dark:text-red-400' : 'text-zinc-500 dark:text-zinc-400'}`}>
                                            {group.title}
                                        </h3>
                                        <ul>
                                            <AnimatePresence initial={false}>
                                                {group.tasks.map((task) => renderLine(task, group.id))}
                                            </AnimatePresence>
                                        </ul>
                                    </motion.section>
                                ))}
                            </AnimatePresence>

                            {!groups.length && <AllDone lit={finished} />}

                            {done.length > 0 && (
                                <motion.section transition={FOLD}>
                                    <button
                                        type="button"
                                        onClick={() => setShowDone((s) => !s)}
                                        aria-expanded={showDone}
                                        aria-controls={doneId}
                                        className="-ml-1.5 flex h-10 items-center gap-1.5 rounded-lg px-1.5 text-[13px] font-medium text-zinc-500 transition hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                                    >
                                        <ChevronRight size={15} aria-hidden="true" className={`transition-transform duration-200 ${showDone ? 'rotate-90' : ''}`} />
                                        {done.length} done
                                    </button>
                                    <ul id={doneId}>
                                        {showDone && done.slice(0, 50).map((task) => renderLine(task, 'done'))}
                                    </ul>
                                </motion.section>
                            )}
                        </>
                    )}
                </div>
            </div>
        </MotionConfig>
    );
}
