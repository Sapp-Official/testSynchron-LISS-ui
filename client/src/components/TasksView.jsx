import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Circle, ListTodo, Loader2, Plus, Trash2 } from 'lucide-react';
import { addDays, format, getDay, isToday, parseISO } from 'date-fns';
import { deleteTask, fetchTasks, saveTask } from '../services/api';

const todayKey = () => format(new Date(), 'yyyy-MM-dd');

const dueDateLabel = (value) => {
    if (!value) return '';
    const date = parseISO(String(value).slice(0, 10));
    return isToday(date) ? 'Today' : format(date, 'EEE, d MMM');
};

const sortByDueDate = (tasks) => [...tasks].sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));

const groupTasks = (tasks, today) => {
    const todayDate = parseISO(today);
    const tomorrow = format(addDays(todayDate, 1), 'yyyy-MM-dd');
    const daysUntilSunday = (7 - getDay(todayDate)) % 7;
    const sunday = format(addDays(todayDate, daysUntilSunday), 'yyyy-MM-dd');
    const nextSunday = format(addDays(parseISO(sunday), 7), 'yyyy-MM-dd');
    const groups = [
        ['Overdue', (task) => task.dueDate && task.dueDate < today],
        ['Today', (task) => task.dueDate === today],
        ['Tomorrow', (task) => task.dueDate === tomorrow],
        ['Later this week', (task) => task.dueDate > tomorrow && task.dueDate <= sunday],
        ['Next week', (task) => task.dueDate > sunday && task.dueDate <= nextSunday],
        ['Later', (task) => task.dueDate > nextSunday],
        ['No date', (task) => !task.dueDate]
    ];
    const open = tasks.filter((task) => task.status !== 'Completed');
    return groups
        .map(([label, matches]) => [label, open.filter(matches).sort((a, b) => String(a.dueDate || '9').localeCompare(String(b.dueDate || '9')))])
        .filter(([, items]) => items.length > 0);
};

const doneTasks = (tasks) => tasks
    .filter((task) => task.status === 'Completed')
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

const TaskForm = ({ title, subjectId, subjects, dueDate, saving, onTitleChange, onSubjectChange, onDueDateChange, onSubmit }) => (
    <form onSubmit={onSubmit} className="mb-7 rounded-2xl border border-m-line bg-m-page/60 p-3 sm:p-4">
        <label className="sr-only" htmlFor="new-task-title">New task</label>
        <input
            id="new-task-title"
            value={title}
            onChange={(event) => onTitleChange(event.target.value)}
            maxLength={140}
            placeholder="What do you need to do?"
            className="w-full bg-transparent px-2 py-2 text-base outline-none placeholder:text-zinc-400"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
            <select
                aria-label="Subject"
                value={subjectId}
                onChange={(event) => onSubjectChange(event.target.value)}
                className="min-w-32 flex-1 rounded-lg border border-m-line bg-m-panel px-3 py-2 text-sm outline-none focus:border-accent"
            >
                <option value="">No subject</option>
                {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.label}</option>)}
            </select>
            <label className="flex items-center gap-2 rounded-lg border border-m-line bg-m-panel px-3 py-1.5 text-xs text-zinc-500">
                <span>Due</span>
                <input
                    aria-label="Due date"
                    type="date"
                    value={dueDate}
                    onChange={(event) => onDueDateChange(event.target.value)}
                    className="bg-transparent py-0.5 text-sm text-zinc-800 outline-none dark:text-zinc-100"
                />
            </label>
            <button
                disabled={!title.trim() || saving}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-zinc-900 px-3 text-sm font-medium text-white transition hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-zinc-900"
            >
                <Plus size={15} /> Add task
            </button>
        </div>
    </form>
);

const TaskEditor = ({ task, subjects, onSave, onCancel }) => {
    const [draft, setDraft] = useState(task);
    const subjectLabel = (id) => subjects.find((subject) => subject.id === id)?.label || '';
    return (
        <form
            onSubmit={(event) => { event.preventDefault(); onSave({ ...draft, title: draft.title.trim() || task.title }); }}
            className="grid w-full gap-2 rounded-xl bg-m-page/70 p-3"
        >
            <input aria-label="Task" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} maxLength={140} className="rounded-lg border border-m-line bg-m-panel px-3 py-2 text-sm" />
            <textarea aria-label="Notes" value={draft.notes || ''} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} maxLength={2000} placeholder="Notes" rows={2} className="resize-y rounded-lg border border-m-line bg-m-panel px-3 py-2 text-sm" />
            <div className="flex flex-wrap items-center gap-2">
            <select
                aria-label="Subject"
                value={draft.subjectId || ''}
                onChange={(event) => setDraft({ ...draft, subjectId: event.target.value || null, subject: subjectLabel(event.target.value) })}
                className="min-w-32 flex-1 rounded-lg border border-m-line bg-m-panel px-3 py-2 text-sm"
            >
                <option value="">No subject</option>
                {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.label}</option>)}
            </select>
                <label className="flex items-center gap-2 rounded-lg border border-m-line bg-m-panel px-3 py-1.5 text-xs text-zinc-500">
                    <span>Due</span>
                    <input aria-label="Due date" type="date" value={draft.dueDate || ''} onChange={(event) => setDraft({ ...draft, dueDate: event.target.value || null })} className="bg-transparent py-0.5 text-sm text-zinc-800 outline-none dark:text-zinc-100" />
                </label>
                <button type="submit" className="rounded-lg bg-zinc-900 px-3 py-2 text-xs font-medium text-white dark:bg-white dark:text-zinc-900">Save</button>
                <button type="button" onClick={onCancel} className="rounded-lg px-2 py-2 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-white">Cancel</button>
            </div>
        </form>
    );
};

const TaskRow = ({ task, subjects, editing, onEdit, onToggle, onDelete, onSave, onCancelEdit }) => {
    const done = task.status === 'Completed';
    const subject = subjects.find((item) => item.id === task.subjectId)?.label || task.subject;
    const details = [subject, dueDateLabel(task.dueDate)].filter(Boolean).join(' · ');

    return (
        <li className="px-3 py-3 sm:px-4">
            {editing ? (
                <TaskEditor task={task} subjects={subjects} onSave={onSave} onCancel={onCancelEdit} />
            ) : (
                <div className="flex items-center gap-3">
                    <button
                        onClick={() => onToggle(task)}
                        aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
                        className={`grid size-8 shrink-0 place-items-center rounded-full transition ${done ? 'bg-emerald-500 text-white' : 'text-zinc-300 hover:text-accent'}`}
                    >
                        {done ? <Check size={16} /> : <Circle size={20} strokeWidth={1.7} />}
                    </button>
                    <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-left">
                        <p className={`break-words text-sm font-medium ${done ? 'text-zinc-400 line-through' : 'text-zinc-900 dark:text-zinc-100'}`}>{task.title}</p>
                        {task.notes && <p className="mt-0.5 line-clamp-2 text-xs text-zinc-500">{task.notes}</p>}
                        {details && <p className="mt-0.5 text-xs text-zinc-500">{details}</p>}
                    </button>
                    <button
                        onClick={() => onDelete(task)}
                        aria-label={`Delete ${task.title}`}
                        className="grid size-8 shrink-0 place-items-center rounded-lg text-zinc-400 transition hover:bg-red-500/10 hover:text-red-500"
                    >
                        <Trash2 size={15} />
                    </button>
                </div>
            )}
        </li>
    );
};

const TaskGroup = ({ label, tasks, subjects, editingId, onEdit, onToggle, onDelete, onSave, onCancelEdit }) => (
    <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">{label}</h3>
        <ul className="divide-y divide-m-line rounded-xl border border-m-line bg-m-panel">
            {tasks.map((task) => (
                <TaskRow
                    key={task.id}
                    task={task}
                    subjects={subjects}
                    editing={editingId === task.id}
                    onEdit={() => onEdit(task.id)}
                    onToggle={onToggle}
                    onDelete={onDelete}
                    onSave={onSave}
                    onCancelEdit={onCancelEdit}
                />
            ))}
        </ul>
    </section>
);

const EmptyTasks = () => (
    <div className="rounded-2xl border border-dashed border-m-line py-14 text-center">
        <div className="mx-auto mb-3 grid size-10 place-items-center rounded-full bg-emerald-500/10 text-emerald-600">
            <Check size={19} />
        </div>
        <h3 className="font-medium">You’re all clear</h3>
        <p className="mt-1 text-sm text-zinc-500">Add a task above whenever something comes up.</p>
    </div>
);

export default function TasksView({ completeTimetable }) {
    const [tasks, setTasks] = useState([]);
    const [title, setTitle] = useState('');
    const [subjectId, setSubjectId] = useState('');
    const [dueDate, setDueDate] = useState('');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [editingId, setEditingId] = useState(null);
    const [showDone, setShowDone] = useState(false);
    const subjects = useMemo(
        () => Object.entries(completeTimetable?.subjects || {})
            .map(([id, subject]) => ({ id, label: subject.title || id, colour: subject.colour }))
            .sort((a, b) => a.label.localeCompare(b.label)),
        [completeTimetable]
    );

    const refresh = useCallback(async () => {
        try {
            setTasks(await fetchTasks());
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
            notes: ''
        };

        try {
            const result = await saveTask(task);
            setTasks((current) => sortByDueDate([...current, result.task]));
            setTitle('');
            setSubjectId('');
        } catch (requestError) {
            setError(requestError.message || 'Could not save task.');
        } finally {
            setSaving(false);
        }
    };

    const toggleTask = async (task) => {
        const updated = { ...task, status: task.status === 'Completed' ? 'Pending' : 'Completed' };
        setTasks((current) => current.map((item) => item.id === task.id ? updated : item));

        try {
            await saveTask(updated);
        } catch (requestError) {
            setTasks((current) => current.map((item) => item.id === task.id ? task : item));
            setError(requestError.message || 'Could not update task.');
        }
    };

    const updateTask = async (task) => {
        const previous = tasks.find((item) => item.id === task.id);
        setTasks((current) => sortByDueDate(current.map((item) => item.id === task.id ? task : item)));
        setEditingId(null);
        try {
            const result = await saveTask(task);
            setTasks((current) => current.map((item) => item.id === task.id ? result.task : item));
        } catch (requestError) {
            if (previous) setTasks((current) => current.map((item) => item.id === task.id ? previous : item));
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
    const groups = useMemo(() => groupTasks(tasks, today), [tasks, today]);
    const done = useMemo(() => doneTasks(tasks), [tasks]);
    const open = tasks.filter((task) => task.status !== 'Completed');
    const dueToday = tasks.filter((task) => task.status !== 'Completed' && task.dueDate === today).length;

    return (
        <section className="mx-auto w-full max-w-3xl">
            <header className="mb-7">
                <div className="mb-2 flex items-center gap-2 text-accent">
                    <ListTodo size={18} />
                    <span className="text-xs font-semibold uppercase tracking-[0.14em]">Your work</span>
                </div>
                <h2 className="text-3xl font-semibold tracking-tight text-zinc-900 dark:text-white">Tasks</h2>
                <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                    {dueToday ? `${dueToday} due today` : open.length ? `${open.length} to do, nothing due today` : 'Homework and things to remember.'}
                </p>
            </header>

            <TaskForm
                title={title}
                subjectId={subjectId}
                subjects={subjects}
                dueDate={dueDate}
                saving={saving}
                onTitleChange={setTitle}
                onSubjectChange={setSubjectId}
                onDueDateChange={setDueDate}
                onSubmit={addTask}
            />

            {error && <p role="alert" className="mb-4 rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2 text-sm text-red-600 dark:text-red-300">{error}</p>}
            {loading ? (
                <div className="flex justify-center py-16 text-zinc-400">
                    <Loader2 className="animate-spin" size={22} />
                </div>
            ) : (
                <div className="space-y-7">
                    {groups.length === 0 ? <EmptyTasks /> : groups.map(([label, items]) => (
                        <TaskGroup
                            key={label}
                            label={label}
                            tasks={items}
                            subjects={subjects}
                            editingId={editingId}
                            onEdit={setEditingId}
                            onToggle={toggleTask}
                            onDelete={removeTask}
                            onSave={updateTask}
                            onCancelEdit={() => setEditingId(null)}
                        />
                    ))}
                    {done.length > 0 && (
                        <section>
                            <button type="button" onClick={() => setShowDone((shown) => !shown)} aria-expanded={showDone} className="mb-2 flex h-9 items-center gap-2 text-sm font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
                                <span aria-hidden className={`transition-transform ${showDone ? 'rotate-90' : ''}`}>›</span>
                                {done.length} done
                            </button>
                            {showDone && <ul className="divide-y divide-m-line rounded-xl border border-m-line bg-m-panel">{done.slice(0, 50).map((task) => <TaskRow key={task.id} task={task} subjects={subjects} editing={editingId === task.id} onEdit={() => setEditingId(task.id)} onToggle={toggleTask} onDelete={removeTask} onSave={updateTask} onCancelEdit={() => setEditingId(null)} />)}</ul>}
                        </section>
                    )}
                </div>
            )}
        </section>
    );
}
