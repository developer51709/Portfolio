import { FormEvent, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  FaBan,
  FaCalendarAlt,
  FaChevronLeft,
  FaChevronRight,
  FaLink,
  FaPen,
  FaPlus,
  FaTrash,
  FaUndo,
} from 'react-icons/fa';
import type { ScheduleEntry, ScheduleKind } from '../../interfaces/admin';
import type { AdminPageProps } from './types';
import { IconButton, SaveRow, Section, inputClass } from './ui';
import { spring } from '../../utils/motion';

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The stream kinds the editor can create; cancelled rows come from cancelling. */
type EditableKind = 'weekly' | 'event' | 'holiday';

const EDITOR_KINDS: Array<{ value: EditableKind; label: string }> = [
  { value: 'weekly', label: 'Recurring' },
  { value: 'event', label: 'One-time' },
  { value: 'holiday', label: 'Holiday' },
];

const KIND_BADGE: Record<ScheduleKind, { label: string; className: string }> = {
  weekly: { label: 'Recurring', className: 'bg-primary-soft text-primary' },
  event: {
    label: 'One-time',
    className: 'bg-tint-strong text-base-content/60',
  },
  holiday: { label: 'Holiday', className: 'bg-accent-soft text-accent' },
  cancelled: { label: 'Cancelled', className: 'bg-error-soft text-error' },
};

const labelClass =
  'px-1 text-[11px] font-medium uppercase tracking-widest text-base-content/40';

/** Inputs sit inside the tonal field cards, so they take the darker panel tone. */
const cardInputClass =
  'w-full rounded-[14px] border-0 bg-panel px-3 py-2.5 text-sm text-base-content placeholder:text-base-content/30 outline-none transition-shadow focus:ring-2 focus:ring-inset focus:ring-primary';

const pad = (value: number): string => String(value).padStart(2, '0');

const toDateKey = (date: Date): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const todayKey = (): string => toDateKey(new Date());

const parseKey = (key: string): Date => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year || 1970, (month || 1) - 1, day || 1);
};

const weekdayOf = (key: string): number => parseKey(key).getDay();

const formatDay = (key: string): string =>
  parseKey(key).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

/** `20:00` to `8:00 PM`. */
const formatTime = (time: string): string => {
  const [hourText, minuteText] = time.split(':');
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return time;
  const suffix = hour < 12 ? 'AM' : 'PM';
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${suffix}`;
};

const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `entry-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** Every cell of the month grid, from the Sunday on or before the 1st. */
const monthCells = (year: number, month: number): Date[] => {
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const total = Math.ceil((first.getDay() + daysInMonth) / 7) * 7;
  return Array.from(
    { length: total },
    (_, index) => new Date(year, month, 1 - first.getDay() + index),
  );
};

/** One stream shown for a day: a weekly rule, a dated entry or a cancellation. */
interface DayStream {
  id: string;
  entry: ScheduleEntry;
  recurring: boolean;
  cancelled: boolean;
  /** The dated cancelled row that marks a recurring stream as cancelled. */
  cancellation?: ScheduleEntry;
}

/** The streams that fall on one calendar day. */
const streamsForDay = (entries: ScheduleEntry[], key: string): DayStream[] => {
  const weekday = weekdayOf(key);
  const dated = entries.filter(
    (entry) => entry.kind !== 'weekly' && entry.date === key,
  );
  const cancelled = dated.filter((entry) => entry.kind === 'cancelled');
  const out: DayStream[] = [];

  for (const entry of entries) {
    if (entry.kind !== 'weekly' || entry.weekday !== weekday) continue;
    const match = cancelled.find(
      (row) =>
        row.title.trim().toLowerCase() === entry.title.trim().toLowerCase() &&
        (!row.time || row.time === entry.time),
    );
    out.push({
      id: entry.id,
      entry,
      recurring: true,
      cancelled: Boolean(match),
      cancellation: match,
    });
  }

  for (const entry of dated) {
    // A dated cancellation that hides a weekly rule is drawn on that rule row.
    if (entry.kind === 'cancelled') {
      const hidesWeekly = entries.some(
        (weekly) =>
          weekly.kind === 'weekly' &&
          weekly.weekday === weekday &&
          weekly.title.trim().toLowerCase() ===
            entry.title.trim().toLowerCase() &&
          (!entry.time || entry.time === weekly.time),
      );
      if (hidesWeekly) continue;
    }
    out.push({
      id: entry.id,
      entry,
      recurring: false,
      cancelled: entry.kind === 'cancelled',
    });
  }

  return out.sort((a, b) =>
    (a.entry.time || '99:99').localeCompare(b.entry.time || '99:99'),
  );
};

/** The editor draft: a new or existing stream, not yet written to settings. */
interface Draft {
  /** Empty for a new stream. */
  id: string;
  kind: EditableKind;
  title: string;
  weekday: number;
  date: string;
  time: string;
  note: string;
}

const RowAction = ({
  icon,
  label,
  tone = 'normal',
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  tone?: 'normal' | 'danger';
  onClick: () => void;
}) => (
  <motion.button
    type="button"
    onClick={onClick}
    whileTap={{ scale: 0.95 }}
    transition={spring}
    className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition-colors ${
      tone === 'danger'
        ? 'bg-error-soft text-error'
        : 'bg-field text-base-content/60 hover:text-base-content'
    }`}
  >
    {icon}
    {label}
  </motion.button>
);

/**
 * The Twitch panel page: what the panel below the stream shows.
 *
 * The About tab and the schedule each save on their own, so saving one never
 * touches the other. The schedule is a month calendar: pick a day to see its
 * streams, add recurring or one-time streams, and cancel a stream for one day
 * or for good. A cancelled stream shows as cancelled in the panel.
 */
const PanelPage = ({ form, set, save, saving, savedAt }: AdminPageProps) => {
  const reduce = useReducedMotion();
  const entries = form.twitchExtensionSchedule;
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  const [selectedKey, setSelectedKey] = useState(todayKey);
  const [view, setView] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [draft, setDraft] = useState<Draft | null>(null);

  const cells = useMemo(
    () => monthCells(view.year, view.month),
    [view.year, view.month],
  );

  const byDay = useMemo(() => {
    const map = new Map<string, DayStream[]>();
    for (const date of cells) {
      const key = toDateKey(date);
      map.set(key, streamsForDay(entries, key));
    }
    return map;
  }, [cells, entries]);

  const dayStreams = useMemo(
    () => streamsForDay(entries, selectedKey),
    [entries, selectedKey],
  );

  const monthLabel = new Date(view.year, view.month, 1).toLocaleDateString(
    'en-US',
    { month: 'long', year: 'numeric' },
  );

  const onAboutSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save({
      twitch: {
        extension: { about: form.twitchExtensionAbout.trim() },
      },
    });
  };

  const onScheduleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save({
      twitch: {
        extension: {
          schedule: entries.map((entry) => ({
            id: entry.id,
            kind: entry.kind,
            title: entry.title.trim(),
            weekday: entry.kind === 'weekly' ? (entry.weekday ?? 0) : null,
            date: entry.kind === 'weekly' ? '' : entry.date,
            time: entry.time,
            note: entry.note.trim(),
          })),
        },
      },
    });
  };

  const updateEntry = (id: string, patch: Partial<ScheduleEntry>) => {
    set({
      twitchExtensionSchedule: entries.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry,
      ),
    });
  };

  const removeEntry = (id: string) => {
    set({
      twitchExtensionSchedule: entries.filter((entry) => entry.id !== id),
    });
  };

  const changeMonth = (step: number) => {
    const next = new Date(view.year, view.month + step, 1);
    setView({ year: next.getFullYear(), month: next.getMonth() });
    const now = new Date();
    const sameMonth =
      next.getFullYear() === now.getFullYear() &&
      next.getMonth() === now.getMonth();
    setSelectedKey(sameMonth ? todayKey() : toDateKey(next));
  };

  const goToday = () => {
    const now = new Date();
    setView({ year: now.getFullYear(), month: now.getMonth() });
    setSelectedKey(todayKey());
  };

  const openAdd = (kind: EditableKind) => {
    const day = parseKey(selectedKey);
    setDraft({
      id: '',
      kind,
      title: '',
      weekday: day.getDay(),
      date: selectedKey,
      time: '20:00',
      note: '',
    });
  };

  const openEdit = (entry: ScheduleEntry) => {
    setDraft({
      id: entry.id,
      kind:
        entry.kind === 'weekly'
          ? 'weekly'
          : entry.kind === 'holiday'
            ? 'holiday'
            : 'event',
      title: entry.title,
      weekday: entry.weekday ?? weekdayOf(entry.date || selectedKey),
      date: entry.date || selectedKey,
      time: entry.time,
      note: entry.note,
    });
  };

  const submitDraft = (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const title = draft.title.trim();
    if (!title) return;
    if (draft.kind !== 'weekly' && !draft.date) return;
    const entry: ScheduleEntry = {
      id: draft.id || newId(),
      kind: draft.kind,
      title,
      weekday: draft.kind === 'weekly' ? draft.weekday : null,
      date: draft.kind === 'weekly' ? '' : draft.date,
      time: draft.time,
      note: draft.note.trim(),
    };
    if (draft.id) {
      updateEntry(draft.id, entry);
    } else {
      if (entries.length >= 40) return;
      set({ twitchExtensionSchedule: [...entries, entry] });
    }
    setDraft(null);
  };

  const cancelStream = (stream: DayStream) => {
    if (stream.recurring) {
      if (stream.cancellation) return;
      if (entries.length >= 40) return;
      const cancelledRow: ScheduleEntry = {
        id: newId(),
        kind: 'cancelled',
        title: stream.entry.title,
        weekday: null,
        date: selectedKey,
        time: stream.entry.time,
        note: '',
      };
      set({ twitchExtensionSchedule: [...entries, cancelledRow] });
      return;
    }
    updateEntry(stream.entry.id, { kind: 'cancelled' });
  };

  const restoreStream = (stream: DayStream) => {
    if (stream.recurring) {
      if (stream.cancellation) removeEntry(stream.cancellation.id);
      return;
    }
    updateEntry(stream.entry.id, { kind: 'event' });
  };

  const deleteStream = (stream: DayStream) => {
    removeEntry(stream.entry.id);
  };

  return (
    <div className="space-y-6">
      <Section
        icon={<FaLink className="w-5 h-5" />}
        title="Panel extension"
        description="The interactive panel below your stream and in your About tab. Viewers switch between About, Schedule and Socials."
      >
        <p className="text-xs leading-relaxed text-base-content/45">
          The panel address is{' '}
          <code className="text-base-content/70">{origin}/extension/panel</code>
          . Add it as the panel view in the{' '}
          <a
            href="https://dev.twitch.tv/console/extensions"
            target="_blank"
            rel="noreferrer"
            className="text-primary"
          >
            Twitch extension console
          </a>
          . The extension client id and secret come from the server environment,
          and the Socials tab reads the Socials page.
        </p>
      </Section>

      <form onSubmit={onAboutSubmit}>
        <Section
          icon={<FaLink className="w-5 h-5" />}
          title="About tab"
          description="The first tab viewers read. Markdown works: bold, links, lists and quotes."
        >
          <div className="grid gap-4">
            <label className="block">
              <span className={labelClass}>About text</span>
              <textarea
                value={form.twitchExtensionAbout}
                onChange={(event) =>
                  set({ twitchExtensionAbout: event.target.value })
                }
                rows={6}
                maxLength={1000}
                placeholder="Who you are and what the stream is about. Markdown works: **bold**, links, lists, quotes."
                className={`${inputClass} mt-1 min-h-28 resize-y`}
              />
            </label>

            <SaveRow saving={saving} savedAt={savedAt} label="Save About tab" />
          </div>
        </Section>
      </form>

      <Section
        icon={<FaCalendarAlt className="w-5 h-5" />}
        title="Schedule"
        description="Pick a day on the calendar to see its streams. Add recurring or one-time streams, and cancel any planned stream."
      >
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <IconButton
                label="Previous month"
                onClick={() => changeMonth(-1)}
              >
                <FaChevronLeft className="h-3.5 w-3.5" />
              </IconButton>
              <p className="min-w-[9rem] text-center text-sm font-semibold text-base-content">
                {monthLabel}
              </p>
              <IconButton label="Next month" onClick={() => changeMonth(1)}>
                <FaChevronRight className="h-3.5 w-3.5" />
              </IconButton>
              <motion.button
                type="button"
                onClick={goToday}
                whileTap={{ scale: 0.95 }}
                transition={spring}
                className="ml-1 inline-flex h-8 items-center rounded-full bg-field px-3 text-[11px] font-semibold text-base-content/60 transition-colors hover:text-base-content"
              >
                Today
              </motion.button>
            </div>

            <div className="flex flex-wrap gap-2">
              <motion.button
                type="button"
                onClick={() => openAdd('weekly')}
                disabled={entries.length >= 40}
                whileTap={{ scale: 0.96 }}
                transition={spring}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-content transition-colors disabled:opacity-50"
              >
                <FaPlus className="h-3 w-3" /> Recurring
              </motion.button>
              <motion.button
                type="button"
                onClick={() => openAdd('event')}
                disabled={entries.length >= 40}
                whileTap={{ scale: 0.96 }}
                transition={spring}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-field px-3.5 text-xs font-semibold text-base-content/70 transition-colors hover:text-base-content disabled:opacity-50"
              >
                <FaPlus className="h-3 w-3" /> One-time
              </motion.button>
            </div>
          </div>

          <div>
            <div className="grid grid-cols-7 gap-1.5">
              {WEEKDAY_SHORT.map((day) => (
                <div
                  key={day}
                  className="px-1.5 pb-1 text-center text-[10px] font-semibold uppercase tracking-[0.12em] text-base-content/35"
                >
                  {day}
                </div>
              ))}
              {cells.map((date) => {
                const key = toDateKey(date);
                const inMonth = date.getMonth() === view.month;
                const streams = byDay.get(key) ?? [];
                const selected = key === selectedKey;
                const today = key === todayKey();
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedKey(key)}
                    aria-pressed={selected}
                    aria-label={`${formatDay(key)}, ${streams.length} ${
                      streams.length === 1 ? 'stream' : 'streams'
                    }`}
                    className={`flex min-h-[74px] flex-col gap-1 rounded-[14px] p-1.5 text-left transition-colors ${
                      selected
                        ? 'bg-primary-soft text-primary'
                        : 'bg-field text-base-content hover:bg-row'
                    } ${inMonth ? '' : 'text-base-content/30'}`}
                  >
                    <span
                      className={`flex items-center justify-between px-0.5 text-[11px] font-semibold ${
                        today && !selected ? 'text-primary' : ''
                      }`}
                    >
                      {date.getDate()}
                      {today ? (
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 rounded-full bg-primary"
                        />
                      ) : null}
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      {streams.slice(0, 2).map((stream) => {
                        const badge = stream.cancelled
                          ? KIND_BADGE.cancelled
                          : KIND_BADGE[stream.entry.kind];
                        return (
                          <span
                            key={stream.id}
                            className={`truncate rounded-full px-1.5 py-0.5 text-[9px] font-semibold leading-tight ${badge.className} ${
                              stream.cancelled ? 'line-through' : ''
                            }`}
                          >
                            {stream.entry.title || 'No stream'}
                          </span>
                        );
                      })}
                      {streams.length > 2 ? (
                        <span className="px-0.5 text-[9px] font-medium text-base-content/45">
                          +{streams.length - 2} more
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-[22px] bg-field p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-base-content/40">
                  Streams on
                </p>
                <h3 className="text-sm font-semibold text-base-content">
                  {formatDay(selectedKey)}
                </h3>
              </div>
            </div>

            {dayStreams.length === 0 ? (
              <p className="rounded-[16px] bg-panel px-4 py-5 text-center text-xs leading-relaxed text-base-content/45">
                No streams on this day. Add a recurring or one-time stream to
                fill it in.
              </p>
            ) : (
              <ul className="grid gap-2">
                <AnimatePresence initial={false}>
                  {dayStreams.map((stream) => {
                    const badge = stream.cancelled
                      ? KIND_BADGE.cancelled
                      : KIND_BADGE[stream.entry.kind];
                    return (
                      <motion.li
                        key={stream.id}
                        layout
                        initial={
                          reduce ? false : { opacity: 0, y: 6, scale: 0.99 }
                        }
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={
                          reduce
                            ? undefined
                            : { opacity: 0, y: -4, scale: 0.99 }
                        }
                        transition={reduce ? { duration: 0 } : spring}
                        className="rounded-[16px] bg-panel px-3 py-2.5"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.08em] ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <p
                            className={`min-w-0 flex-1 truncate text-sm font-medium ${
                              stream.cancelled
                                ? 'line-through text-base-content/45'
                                : 'text-base-content'
                            }`}
                          >
                            {stream.entry.title ||
                              (stream.cancelled ? 'No stream' : 'Stream')}
                          </p>
                          {stream.entry.time ? (
                            <span className="text-[11px] text-base-content/45">
                              {formatTime(stream.entry.time)}
                            </span>
                          ) : null}
                        </div>
                        {stream.entry.note ? (
                          <p className="mt-1 text-[11px] leading-relaxed text-base-content/45">
                            {stream.entry.note}
                          </p>
                        ) : null}

                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {stream.cancelled ? (
                            stream.recurring || stream.entry.title.trim() ? (
                              <RowAction
                                icon={<FaUndo className="h-2.5 w-2.5" />}
                                label="Restore"
                                onClick={() => restoreStream(stream)}
                              />
                            ) : null
                          ) : (
                            <RowAction
                              icon={<FaBan className="h-2.5 w-2.5" />}
                              label={
                                stream.recurring ? 'Cancel this day' : 'Cancel'
                              }
                              tone="danger"
                              onClick={() => cancelStream(stream)}
                            />
                          )}
                          {stream.recurring ||
                          stream.entry.kind !== 'cancelled' ? (
                            <RowAction
                              icon={<FaPen className="h-2.5 w-2.5" />}
                              label={stream.recurring ? 'Edit series' : 'Edit'}
                              onClick={() => openEdit(stream.entry)}
                            />
                          ) : null}
                          <RowAction
                            icon={<FaTrash className="h-2.5 w-2.5" />}
                            label={
                              stream.recurring ? 'Delete series' : 'Delete'
                            }
                            onClick={() => deleteStream(stream)}
                          />
                        </div>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ul>
            )}
          </div>

          <AnimatePresence initial={false}>
            {draft ? (
              <motion.div
                key="schedule-draft"
                initial={reduce ? false : { opacity: 0, y: 8, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reduce ? undefined : { opacity: 0, y: -6, scale: 0.99 }}
                transition={reduce ? { duration: 0 } : spring}
                className="rounded-[22px] bg-field p-4"
              >
                <form onSubmit={submitDraft} className="grid gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-base-content">
                      {draft.id ? 'Edit stream' : 'Add stream'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setDraft(null)}
                      className="rounded-full px-3 py-1.5 text-[11px] font-semibold text-base-content/50 transition-colors hover:text-base-content"
                    >
                      Close
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {EDITOR_KINDS.map((kind) => {
                      const active = draft.kind === kind.value;
                      return (
                        <button
                          key={kind.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            setDraft({
                              ...draft,
                              kind: kind.value,
                              weekday:
                                kind.value === 'weekly'
                                  ? weekdayOf(draft.date || selectedKey)
                                  : draft.weekday,
                              date:
                                kind.value === 'weekly'
                                  ? draft.date
                                  : draft.date || selectedKey,
                            })
                          }
                          className={`h-8 rounded-full px-3.5 text-[11px] font-semibold transition-colors ${
                            active
                              ? 'bg-primary-soft text-primary'
                              : 'bg-panel text-base-content/50 hover:text-base-content'
                          }`}
                        >
                          {kind.label}
                        </button>
                      );
                    })}
                  </div>

                  <label className="block">
                    <span className={labelClass}>Title</span>
                    <input
                      value={draft.title}
                      maxLength={80}
                      autoFocus
                      placeholder={
                        draft.kind === 'holiday'
                          ? 'Holiday stream'
                          : 'Stream title'
                      }
                      onChange={(event) =>
                        setDraft({ ...draft, title: event.target.value })
                      }
                      className={`${cardInputClass} mt-1`}
                    />
                  </label>

                  <div className="grid gap-3 sm:grid-cols-2">
                    {draft.kind === 'weekly' ? (
                      <label className="block">
                        <span className={labelClass}>Repeats every</span>
                        <select
                          value={draft.weekday}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              weekday: Number(event.target.value),
                            })
                          }
                          className={`${cardInputClass} mt-1`}
                        >
                          {WEEKDAYS.map((day, index) => (
                            <option key={day} value={index}>
                              {day}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <label className="block">
                        <span className={labelClass}>Date</span>
                        <input
                          type="date"
                          value={draft.date}
                          onChange={(event) =>
                            setDraft({ ...draft, date: event.target.value })
                          }
                          className={`${cardInputClass} mt-1`}
                        />
                      </label>
                    )}

                    <label className="block">
                      <span className={labelClass}>Time</span>
                      <input
                        type="time"
                        value={draft.time}
                        onChange={(event) =>
                          setDraft({ ...draft, time: event.target.value })
                        }
                        className={`${cardInputClass} mt-1`}
                      />
                    </label>
                  </div>

                  <label className="block">
                    <span className={labelClass}>Note</span>
                    <input
                      value={draft.note}
                      maxLength={160}
                      placeholder="Optional detail the panel shows under the title"
                      onChange={(event) =>
                        setDraft({ ...draft, note: event.target.value })
                      }
                      className={`${cardInputClass} mt-1`}
                    />
                  </label>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <motion.button
                      type="submit"
                      disabled={
                        !draft.title.trim() ||
                        (draft.kind !== 'weekly' && !draft.date) ||
                        (!draft.id && entries.length >= 40)
                      }
                      whileTap={{ scale: 0.96 }}
                      transition={spring}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-content transition-colors disabled:opacity-50"
                    >
                      {draft.id ? 'Update stream' : 'Add to schedule'}
                    </motion.button>
                    <p className="text-[11px] text-base-content/40">
                      Changes stay a draft until you save the schedule.
                    </p>
                  </div>
                </form>
              </motion.div>
            ) : null}
          </AnimatePresence>

          <p className="text-xs leading-relaxed text-base-content/45">
            The panel shows recurring streams first, then dated entries. A
            cancelled stream shows as cancelled in the panel's Schedule tab.
            {entries.length > 0
              ? ` ${entries.length} ${
                  entries.length === 1 ? 'entry' : 'entries'
                } on the schedule.`
              : ''}
          </p>

          <form onSubmit={onScheduleSubmit}>
            <SaveRow saving={saving} savedAt={savedAt} label="Save schedule" />
          </form>
        </div>
      </Section>
    </div>
  );
};

export default PanelPage;
