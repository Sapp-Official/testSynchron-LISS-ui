import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Circle, ListTodo, Loader2, Plus, Trash2 } from 'lucide-react';
import { format, isToday, parseISO } from 'date-fns';
import { deleteTask, fetchTasks, saveTask } from '../services/api';

const todayKey = () => format(new Date(), 'yyyy-MM-dd');

const dueDateLabel = (value) => {
    if (!value) return '';
    const date = parseISO(String(value).slice(0, 10));
    return isToday(date) ? 'Today' : format(date, 'EEE, d MMM');
};

const sortByDueDate = (tasks) => [...tasks].sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));

const groupTasks = (tasks, today) => {
    const open = tasks.filter((task) => task.status !== 'Completed');
    const done = tasks.filter((task) => task.status === 'Completed');
    const overdue = open.filter((task) => String(task.dueDate).slice(0, 10) < today);
    const dueToday = open.filter((task) => String(task.dueDate).slice(0, 10) === today);
    const upcoming = open.filter((task) => String(task.dueDate).slice(0, 10) > today);

    return [
        ['Overdue', overdue],
        ['Today', dueToday],
        ['Upcoming', upcoming],
        ['Done', done]
    ].filter(([, items]) => items.length > 0);
};

const TaskForm = ({ title, subject, dueDate, saving, onTitleChange, onSubjectChange, onDueDateChange, onSubmit }) => (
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
            <input
                aria-label="Subject"
                value={subject}
                onChange={(event) => onSubjectChange(event.target.value)}
                placeholder="Subject (optional)"
                maxLength={80}
                className="min-w-32 flex-1 rounded-lg border border-m-line bg-m-panel px-3 py-2 text-sm outline-none focus:border-accent"
            />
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

const TaskRow = ({ task, onToggle, onDelete }) => {
    const done = task.status === 'Completed';
    const details = [task.subject, dueDateLabel(task.dueDate)].filter(Boolean).join(' · ');

    return (
        <li className="flex items-center gap-3 px-3 py-3 sm:px-4">
            <button
                onClick={() => onToggle(task)}
                aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
                className={`grid size-8 shrink-0 place-items-center rounded-full transition ${done ? 'bg-emerald-500 text-white' : 'text-zinc-300 hover:text-accent'}`}
            >
                {done ? <Check size={16} /> : <Circle size={20} strokeWidth={1.7} />}
            </button>
            <div className="min-w-0 flex-1">
                <p className={`break-words text-sm font-medium ${done ? 'text-zinc-400 line-through' : 'text-zinc-900 dark:text-zinc-100'}`}>
                    {task.title}
                </p>
                {details && <p className="mt-0.5 text-xs text-zinc-500">{details}</p>}
            </div>
            <button
                onClick={() => onDelete(task)}
                aria-label={`Delete ${task.title}`}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-zinc-400 transition hover:bg-red-500/10 hover:text-red-500"
            >
                <Trash2 size={15} />
            </button>
        </li>
    );
};

const TaskGroup = ({ label, tasks, onToggle, onDelete }) => (
    <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">{label}</h3>
        <ul className="divide-y divide-m-line rounded-xl border border-m-line bg-m-panel">
            {tasks.map((task) => (
                <TaskRow key={task.id} task={task} onToggle={onToggle} onDelete={onDelete} />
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

export default function TasksView() {
    const [tasks, setTasks] = useState([]);
    const [title, setTitle] = useState('');
    const [subject, setSubject] = useState('');
    const [dueDate, setDueDate] = useState(todayKey);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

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
        if (!title.trim() || !dueDate || saving) return;

        setSaving(true);
        setError('');
        const task = {
            id: crypto.randomUUID(),
            title: title.trim(),
            subject: subject.trim(),
            dueDate,
            status: 'Pending',
            notes: ''
        };

        try {
            const result = await saveTask(task);
            setTasks((current) => sortByDueDate([...current, result.task]));
            setTitle('');
            setSubject('');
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

    const removeTask = async (task) => {
        setTasks((current) => current.filter((item) => item.id !== task.id));

        try {
            await deleteTask(task.id);
        } catch (requestError) {
            setTasks((current) => sortByDueDate([...current, task]));
            setError(requestError.message || 'Could not delete task.');
        }
    };

    const groups = useMemo(() => groupTasks(tasks, todayKey()), [tasks]);

    return (
        <section className="mx-auto w-full max-w-3xl">
            <header className="mb-7">
                <div className="mb-2 flex items-center gap-2 text-accent">
                    <ListTodo size={18} />
                    <span className="text-xs font-semibold uppercase tracking-[0.14em]">Your work</span>
                </div>
                <h2 className="text-3xl font-semibold tracking-tight text-zinc-900 dark:text-white">Tasks</h2>
                <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Homework, forms, and things to remember.</p>
            </header>

            <TaskForm
                title={title}
                subject={subject}
                dueDate={dueDate}
                saving={saving}
                onTitleChange={setTitle}
                onSubjectChange={setSubject}
                onDueDateChange={setDueDate}
                onSubmit={addTask}
            />

            {error && <p role="alert" className="mb-4 rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2 text-sm text-red-600 dark:text-red-300">{error}</p>}
            {loading ? (
                <div className="flex justify-center py-16 text-zinc-400">
                    <Loader2 className="animate-spin" size={22} />
                </div>
            ) : groups.length === 0 ? (
                <EmptyTasks />
            ) : (
                <div className="space-y-7">
                    {groups.map(([label, items]) => (
                        <TaskGroup key={label} label={label} tasks={items} onToggle={toggleTask} onDelete={removeTask} />
                    ))}
                </div>
            )}
        </section>
    );
}
