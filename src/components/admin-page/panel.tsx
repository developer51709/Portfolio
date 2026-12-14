import { FormEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { FaCalendarAlt, FaLink, FaPlus, FaTrash } from 'react-icons/fa';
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

const KINDS: Array<{ value: ScheduleKind; label: string }> = [
  { value: 'weekly', label: 'Weekly stream' },
  { value: 'event', label: 'One-time event' },
  { value: 'holiday', label: 'Holiday stream' },
  { value: 'cancelled', label: 'Cancelled day' },
];

const labelClass =
  'px-1 text-[11px] font-medium uppercase tracking-widest text-base-content/40';

/** Inputs sit inside the tonal field cards, so they take the darker panel tone. */
const cardInputClass =
  'w-full rounded-[14px] border-0 bg-panel px-3 py-2.5 text-sm text-base-content placeholder:text-base-content/30 outline-none transition-shadow focus:ring-2 focus:ring-inset focus:ring-primary';

const pad = (value: number): string => String(value).padStart(2, '0');

const todayInput = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `entry-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** A fresh row for the chosen kind, with a useful day and time filled in. */
const blankEntry = (kind: ScheduleKind): ScheduleEntry => ({
  id: newId(),
  kind,
  title: '',
  weekday: kind === 'weekly' ? 5 : null,
  date: kind === 'weekly' ? '' : todayInput(),
  time: kind === 'cancelled' ? '' : '20:00',
  note: '',
});

const ScheduleCard = ({
  entry,
  onChange,
  onRemove,
}: {
  entry: ScheduleEntry;
  onChange: (patch: Partial<ScheduleEntry>) => void;
  onRemove: () => void;
}) => {
  const changeKind = (kind: ScheduleKind): void => {
    onChange({
      kind,
      weekday: kind === 'weekly' ? (entry.weekday ?? 5) : null,
      date: kind === 'weekly' ? '' : entry.date || todayInput(),
    });
  };

  const dated = entry.kind !== 'weekly';

  return (
    <div className="rounded-[22px] bg-field p-4">
      <div className="mb-3 flex items-center gap-2">
        <label className="min-w-0 flex-1">
          <span className={labelClass}>Type</span>
          <select
            value={entry.kind}
            onChange={(event) => changeKind(event.target.value as ScheduleKind)}
            className={`${cardInputClass} mt-1`}
          >
            {KINDS.map((kind) => (
              <option key={kind.value} value={kind.value}>
                {kind.label}
              </option>
            ))}
          </select>
        </label>
        <IconButton label="Remove this entry" onClick={onRemove}>
          <FaTrash className="h-3.5 w-3.5" />
        </IconButton>
      </div>

      <div className="grid gap-3">
        <label className="block">
          <span className={labelClass}>Title</span>
          <input
            value={entry.title}
            maxLength={80}
            placeholder={
              entry.kind === 'cancelled'
                ? 'No stream today'
                : entry.kind === 'holiday'
                  ? 'Holiday stream'
                  : 'Stream title'
            }
            onChange={(event) => onChange({ title: event.target.value })}
            className={`${cardInputClass} mt-1`}
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          {dated ? (
            <label className="block">
              <span className={labelClass}>Date</span>
              <input
                type="date"
                value={entry.date}
                onChange={(event) => onChange({ date: event.target.value })}
                className={`${cardInputClass} mt-1`}
              />
            </label>
          ) : (
            <label className="block">
              <span className={labelClass}>Day</span>
              <select
                value={entry.weekday ?? 5}
                onChange={(event) =>
                  onChange({ weekday: Number(event.target.value) })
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
          )}

          <label className="block">
            <span className={labelClass}>Time</span>
            <input
              type="time"
              value={entry.time}
              onChange={(event) => onChange({ time: event.target.value })}
              className={`${cardInputClass} mt-1`}
            />
          </label>
        </div>

        <label className="block">
          <span className={labelClass}>Note</span>
          <input
            value={entry.note}
            maxLength={160}
            placeholder={
              entry.kind === 'cancelled'
                ? 'Back next week'
                : 'Optional detail the panel shows under the title'
            }
            onChange={(event) => onChange({ note: event.target.value })}
            className={`${cardInputClass} mt-1`}
          />
        </label>
      </div>
    </div>
  );
};

/**
 * The Twitch panel page: what the panel below the stream shows.
 *
 * The About tab and the schedule each save on their own, so saving one never
 * touches the other. The schedule is a real list: weekly streams, one-time
 * events, holiday streams and cancelled days, each with its own date or day,
 * time and note.
 */
const PanelPage = ({ form, set, save, saving, savedAt }: AdminPageProps) => {
  const reduce = useReducedMotion();
  const entries = form.twitchExtensionSchedule;
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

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

  const addEntry = (kind: ScheduleKind) => {
    set({ twitchExtensionSchedule: [...entries, blankEntry(kind)] });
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

      <form onSubmit={onScheduleSubmit}>
        <Section
          icon={<FaCalendarAlt className="w-5 h-5" />}
          title="Schedule"
          description="Weekly streams, one-time events, holiday streams and cancelled days."
        >
          <div className="grid gap-4">
            <div className="flex flex-wrap gap-2">
              {KINDS.map((kind) => (
                <button
                  key={kind.value}
                  type="button"
                  onClick={() => addEntry(kind.value)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-field px-3.5 text-xs font-semibold text-base-content/70 transition-colors hover:bg-row hover:text-base-content"
                >
                  <FaPlus className="h-3 w-3" />
                  Add {kind.label.toLowerCase()}
                </button>
              ))}
            </div>

            {entries.length === 0 ? (
              <p className="rounded-[20px] bg-field px-4 py-5 text-center text-xs leading-relaxed text-base-content/45">
                No schedule entries yet. Add a weekly stream, a one-time event,
                a holiday stream or a cancelled day.
              </p>
            ) : (
              <div className="grid gap-3">
                <AnimatePresence initial={false}>
                  {entries.map((entry) => (
                    <motion.div
                      key={entry.id}
                      layout
                      initial={
                        reduce ? false : { opacity: 0, y: 8, scale: 0.99 }
                      }
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={
                        reduce ? undefined : { opacity: 0, y: -6, scale: 0.99 }
                      }
                      transition={reduce ? { duration: 0 } : spring}
                    >
                      <ScheduleCard
                        entry={entry}
                        onChange={(patch) => updateEntry(entry.id, patch)}
                        onRemove={() => removeEntry(entry.id)}
                      />
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}

            <p className="text-xs leading-relaxed text-base-content/45">
              The panel shows weekly streams first, in day order, then dated
              entries by date. A cancelled day shows as cancelled in the panel.
              {entries.length > 0
                ? ` ${entries.length} ${
                    entries.length === 1 ? 'entry' : 'entries'
                  } on the schedule.`
                : ''}
            </p>

            <SaveRow saving={saving} savedAt={savedAt} label="Save schedule" />
          </div>
        </Section>
      </form>
    </div>
  );
};

export default PanelPage;
