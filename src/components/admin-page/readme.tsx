import {
  FormEvent,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  hexFromArgb,
  sourceColorFromImage,
} from '@material/material-color-utilities';
import {
  FaChevronDown,
  FaChevronUp,
  FaGithub,
  FaPen,
  FaPlus,
  FaTimes,
  FaTrash,
} from 'react-icons/fa';
import type {
  ReadmeBlock,
  ReadmeButtonItem,
  ReadmeLinkItem,
} from '../../interfaces/admin';
import type { AdminPageProps } from './types';
import { SaveRow, Section, inputClass, labelClass } from './ui';

const DEFAULTS = { seed: '#ff5ca8', scheme: 'tonalSpot', shape: 'cookie12' };
const HEX = /^#[0-9a-fA-F]{6}$/;

export const README_BLOCKS: Array<{ id: ReadmeBlock; label: string }> = [
  { id: 'hero', label: 'Hero' },
  { id: 'socials', label: 'Socials' },
  { id: 'about', label: 'About' },
  { id: 'stack', label: 'Stack' },
  { id: 'projects', label: 'Projects' },
  { id: 'stats', label: 'Stats' },
  { id: 'streak', label: 'Streak' },
  { id: 'wave', label: 'Wave' },
  { id: 'buttons', label: 'Buttons' },
];

/** Whole layouts from the reference generator: which blocks each shows. */
const TEMPLATES: Array<{ id: string; label: string; blocks: ReadmeBlock[] }> = [
  { id: 'full', label: 'Full', blocks: README_BLOCKS.map((block) => block.id) },
  {
    id: 'minimal',
    label: 'Minimal',
    blocks: ['hero', 'socials', 'about', 'wave'],
  },
  {
    id: 'showcase',
    label: 'Showcase',
    blocks: ['hero', 'socials', 'projects', 'stack', 'wave', 'buttons'],
  },
  {
    id: 'numbers',
    label: 'Numbers',
    blocks: ['hero', 'socials', 'stats', 'streak', 'wave'],
  },
];

const SEEDS = [
  '#ff5ca8',
  '#5b8cff',
  '#a879ff',
  '#22c55e',
  '#ff7a3d',
  '#9aa4b2',
];

const SCHEMES = [
  { id: 'tonalSpot', label: 'Tonal' },
  { id: 'vibrant', label: 'Vibrant' },
  { id: 'expressive', label: 'Expressive' },
  { id: 'fidelity', label: 'Fidelity' },
  { id: 'monochrome', label: 'Mono' },
] as const;

const SHAPES = [
  { id: 'cookie', label: 'Cookie' },
  { id: 'cookie12', label: 'Cookie 12' },
  { id: 'clover', label: 'Clover' },
  { id: 'sunny', label: 'Sunny' },
  { id: 'flower', label: 'Flower' },
  { id: 'pill', label: 'Pill' },
  { id: 'soft', label: 'Soft' },
  { id: 'gem', label: 'Gem' },
] as const;

/** Readable names for the project icons the server accepts. */
const ICON_LABELS: Record<string, string> = {
  code: 'Code',
  terminal: 'Terminal',
  rocket_launch: 'Rocket',
  widgets: 'Widgets',
  palette: 'Palette',
  star: 'Star',
  favorite: 'Heart',
  public: 'Globe',
  language: 'Globe',
  music_note: 'Music',
  sports_esports: 'Gamepad',
  monitoring: 'Chart',
  work: 'Briefcase',
  'brand:typescript': 'TypeScript',
  'brand:javascript': 'JavaScript',
  'brand:python': 'Python',
  'brand:rust': 'Rust',
  'brand:go': 'Go',
  'brand:kotlin': 'Kotlin',
  'brand:swift': 'Swift',
  'brand:react': 'React',
  'brand:nodedotjs': 'Node.js',
  'brand:nextdotjs': 'Next.js',
  'brand:vuedotjs': 'Vue',
  'brand:svelte': 'Svelte',
  'brand:html5': 'HTML5',
  'brand:css': 'CSS',
  'brand:tailwindcss': 'Tailwind',
  'brand:vite': 'Vite',
  'brand:docker': 'Docker',
  'brand:git': 'Git',
  'brand:postgresql': 'PostgreSQL',
  'brand:figma': 'Figma',
  'brand:cplusplus': 'C++',
  'brand:dotnet': '.NET',
  'brand:php': 'PHP',
  'brand:dart': 'Dart',
  'brand:github': 'GitHub',
  'brand:discord': 'Discord',
  'brand:telegram': 'Telegram',
  'brand:x': 'X',
};

const iconLabel = (id: string): string => ICON_LABELS[id] ?? id;

/** The seed the reference generator takes from an image or the avatar. */
const imageSeed = async (src: string): Promise<string> => {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = src;
  return hexFromArgb(await sourceColorFromImage(image)).toLowerCase();
};

const blockLabel = (id: ReadmeBlock): string =>
  README_BLOCKS.find((block) => block.id === id)?.label ?? id;

const Pill = ({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={active}
    className={`rounded-full px-3 py-1.5 text-xs transition-colors ${
      active
        ? 'bg-primary/15 text-primary font-medium'
        : 'bg-base-content/5 text-base-content/60 hover:text-base-content'
    }`}
  >
    {children}
  </button>
);

const Toggle = ({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) => (
  <label className="flex items-start justify-between gap-4 rounded-xl bg-base-content/5 px-4 py-3">
    <span>
      <span className="block text-sm text-base-content/80">{label}</span>
      <span className="block text-[11px] text-base-content/40">{hint}</span>
    </span>
    <input
      type="checkbox"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
      className="mt-1 h-4 w-4 accent-primary"
    />
  </label>
);

/** A preview card that opens the settings for what it shows. */
const EditableCard = ({
  label,
  onOpen,
  children,
}: {
  label: string;
  onOpen: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    onClick={onOpen}
    aria-label={`Edit ${label}`}
    className="group relative block w-full cursor-pointer rounded-lg text-left focus:outline-none"
  >
    {children}
    <span className="pointer-events-none absolute inset-0 rounded-lg ring-1 ring-transparent transition group-hover:ring-primary/60 group-focus-visible:ring-primary" />
    <span className="pointer-events-none absolute right-1.5 top-1.5 flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
      <FaPen className="h-2.5 w-2.5" /> Edit
    </span>
  </button>
);

/** Modal panel: one card's settings at a time. */
const Popup = ({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
}) => {
  const [shown, setShown] = useState(false);
  const closing = useRef(false);

  // Fade and slide in; the reverse runs before the parent unmounts the panel.
  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    setShown(false);
    window.setTimeout(onClose, 170);
  }, [onClose]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKey);
    };
  }, [close]);

  return (
    <div
      className={`fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm transition-opacity duration-200 ${
        shown ? 'opacity-100' : 'opacity-0'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={close}
    >
      <div
        className={`max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-base-content/10 bg-base-200 p-5 shadow-2xl transition-all duration-200 ease-out ${
          shown
            ? 'translate-y-0 scale-100 opacity-100'
            : 'translate-y-3 scale-95 opacity-0'
        }`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-base-content">
              {title}
            </h2>
            <p className="mt-1 text-[11px] leading-relaxed text-base-content/50">
              {description}
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="rounded-full p-2 text-base-content/50 transition-colors hover:bg-base-content/10 hover:text-base-content"
          >
            <FaTimes className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="grid gap-4">{children}</div>
        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={close}
            className="btn btn-sm rounded-full border border-base-content/10 bg-base-content/5 px-4 text-base-content/80 hover:border-primary/40 hover:text-base-content"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

const iconUrl = (id: string): string =>
  `/api/readme/icon?i=${encodeURIComponent(id)}`;

/** A small button that opens a grid of the README icons. */
const IconPicker = ({
  value,
  icons,
  onChange,
}: {
  value: string;
  icons: string[];
  onChange: (icon: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        aria-label="Choose icon"
        onClick={() => setOpen((current) => !current)}
        className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-base-content/10 bg-base-content/5 transition-colors hover:border-primary/40"
      >
        {value ? (
          <img src={iconUrl(value)} alt="" className="h-4 w-4" />
        ) : (
          <span className="text-[9px] text-base-content/40">none</span>
        )}
      </button>
      {open && (
        <div className="absolute left-0 top-10 z-10 grid max-h-44 w-64 grid-cols-8 gap-1 overflow-y-auto rounded-xl border border-base-content/15 bg-base-300 p-2 shadow-xl">
          <button
            type="button"
            title="No icon"
            onClick={() => {
              onChange('');
              setOpen(false);
            }}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[9px] text-base-content/50 hover:bg-base-content/10"
          >
            —
          </button>
          {icons.map((id) => (
            <button
              key={id}
              type="button"
              title={iconLabel(id)}
              onClick={() => {
                onChange(id);
                setOpen(false);
              }}
              className={`flex h-7 w-7 items-center justify-center rounded-md hover:bg-base-content/10 ${
                value === id ? 'bg-primary/20 ring-1 ring-primary' : ''
              }`}
            >
              <img src={iconUrl(id)} alt="" className="h-4 w-4" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

/** The icon the stack card draws for a technology, shown in its editor row. */
const stackIconUrl = (label: string): string =>
  `/api/readme/icon?label=${encodeURIComponent(label.trim() || 'code')}`;

/**
 * Stack groups, in the style of the reference editor: one card per group, a row
 * per technology with the icon the card draws, and plain add buttons.
 */
const StackGroups = ({
  groups,
  onChange,
}: {
  groups: Array<{ title: string; items: string[] }>;
  onChange: (groups: Array<{ title: string; items: string[] }>) => void;
}) => {
  const patch = (
    index: number,
    value: Partial<{ title: string; items: string[] }>,
  ) =>
    onChange(
      groups.map((group, i) => (i === index ? { ...group, ...value } : group)),
    );

  const move = (group: number, from: number, to: number) => {
    const row = groups[group];
    if (!row || to < 0 || to >= row.items.length) return;
    const items = [...row.items];
    const [item] = items.splice(from, 1);
    if (item === undefined) return;
    items.splice(to, 0, item);
    patch(group, { items });
  };

  return (
    <div className="grid gap-3">
      {groups.map((group, gi) => (
        <div
          key={gi}
          className="grid gap-2.5 rounded-3xl bg-base-content/5 p-3"
        >
          <div className="flex items-center gap-2">
            <input
              className={inputClass}
              value={group.title}
              maxLength={24}
              placeholder="Languages"
              onChange={(event) => patch(gi, { title: event.target.value })}
            />
            <button
              type="button"
              aria-label="Remove group"
              onClick={() => onChange(groups.filter((_, i) => i !== gi))}
              className="rounded-full p-2 text-base-content/40 transition-colors hover:text-base-content"
            >
              <FaTrash className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid gap-1.5">
            {group.items.map((item, ii) => (
              <div
                key={ii}
                className="flex items-center gap-1 rounded-[20px] bg-base-content/[0.07] p-1 pl-2"
              >
                <img
                  src={stackIconUrl(item)}
                  alt=""
                  className="h-4 w-4 flex-shrink-0"
                />
                <input
                  value={item}
                  maxLength={40}
                  placeholder="TypeScript"
                  onChange={(event) =>
                    patch(gi, {
                      items: group.items.map((row, i) =>
                        i === ii ? event.target.value : row,
                      ),
                    })
                  }
                  className="min-w-0 flex-1 rounded-xl bg-transparent px-2 py-1.5 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none"
                />
                <div className="flex flex-col">
                  <button
                    type="button"
                    aria-label="Move up"
                    disabled={ii === 0}
                    onClick={() => move(gi, ii, ii - 1)}
                    className="rounded p-0.5 text-base-content/40 transition-colors hover:text-base-content disabled:opacity-20"
                  >
                    <FaChevronUp className="h-2.5 w-2.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Move down"
                    disabled={ii === group.items.length - 1}
                    onClick={() => move(gi, ii, ii + 1)}
                    className="rounded p-0.5 text-base-content/40 transition-colors hover:text-base-content disabled:opacity-20"
                  >
                    <FaChevronDown className="h-2.5 w-2.5" />
                  </button>
                </div>
                <button
                  type="button"
                  aria-label="Remove technology"
                  onClick={() =>
                    patch(gi, { items: group.items.filter((_, i) => i !== ii) })
                  }
                  className="rounded-full p-2 text-base-content/40 transition-colors hover:text-base-content"
                >
                  <FaTimes className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
          {group.items.length < 14 && (
            <button
              type="button"
              onClick={() => patch(gi, { items: [...group.items, ''] })}
              className="inline-flex items-center gap-1.5 justify-self-start rounded-full bg-base-content/5 px-3 py-1.5 text-xs text-base-content/60 transition-colors hover:text-base-content"
            >
              <FaPlus className="h-2.5 w-2.5" />
              Add tech
            </button>
          )}
        </div>
      ))}
      {groups.length < 5 && (
        <button
          type="button"
          onClick={() => onChange([...groups, { title: '', items: [] }])}
          className="inline-flex items-center gap-1.5 justify-self-start rounded-full border border-base-content/15 px-3 py-1.5 text-xs text-base-content/70 transition-colors hover:border-base-content/30 hover:text-base-content"
        >
          <FaPlus className="h-2.5 w-2.5" />
          Add group
        </button>
      )}
    </div>
  );
};

/** Rows of icon and text, with add and remove. */
const ItemRows = ({
  items,
  icons,
  max,
  placeholder,
  onChange,
}: {
  items: Array<{ icon: string; label: string }>;
  icons: string[];
  max: number;
  placeholder: string;
  onChange: (items: Array<{ icon: string; label: string }>) => void;
}) => (
  <div className="grid gap-2">
    {items.map((item, index) => (
      <div key={index} className="flex items-center gap-2">
        <IconPicker
          value={item.icon}
          icons={icons}
          onChange={(icon) =>
            onChange(
              items.map((row, i) => (i === index ? { ...row, icon } : row)),
            )
          }
        />
        <input
          className={inputClass}
          value={item.label}
          maxLength={60}
          placeholder={placeholder}
          onChange={(event) =>
            onChange(
              items.map((row, i) =>
                i === index ? { ...row, label: event.target.value } : row,
              ),
            )
          }
        />
        <button
          type="button"
          aria-label="Remove row"
          onClick={() => onChange(items.filter((_, i) => i !== index))}
          className="rounded-full p-2 text-base-content/40 transition-colors hover:text-base-content"
        >
          <FaTimes className="h-3 w-3" />
        </button>
      </div>
    ))}
    {items.length < max && (
      <button
        type="button"
        onClick={() => onChange([...items, { icon: '', label: '' }])}
        className="justify-self-start rounded-full bg-base-content/5 px-3 py-1.5 text-xs text-base-content/60 transition-colors hover:text-base-content"
      >
        + Add row
      </button>
    )}
  </div>
);

/** Rows of icon, name and address for the links card. */
const LinkRows = ({
  items,
  icons,
  max,
  onChange,
}: {
  items: ReadmeLinkItem[];
  icons: string[];
  max: number;
  onChange: (items: ReadmeLinkItem[]) => void;
}) => (
  <div className="grid gap-2">
    {items.map((item, index) => (
      <div key={index} className="flex items-start gap-2">
        <IconPicker
          value={item.icon}
          icons={icons}
          onChange={(icon) =>
            onChange(
              items.map((row, i) => (i === index ? { ...row, icon } : row)),
            )
          }
        />
        <div className="grid flex-1 gap-1.5">
          <input
            className={inputClass}
            value={item.label}
            maxLength={40}
            placeholder="Website"
            onChange={(event) =>
              onChange(
                items.map((row, i) =>
                  i === index ? { ...row, label: event.target.value } : row,
                ),
              )
            }
          />
          <input
            className={inputClass}
            value={item.url}
            maxLength={200}
            spellCheck={false}
            placeholder="https://example.com"
            onChange={(event) =>
              onChange(
                items.map((row, i) =>
                  i === index ? { ...row, url: event.target.value } : row,
                ),
              )
            }
          />
        </div>
        <button
          type="button"
          aria-label="Remove link"
          onClick={() => onChange(items.filter((_, i) => i !== index))}
          className="rounded-full p-2 text-base-content/40 transition-colors hover:text-base-content"
        >
          <FaTimes className="h-3 w-3" />
        </button>
      </div>
    ))}
    {items.length < max && (
      <button
        type="button"
        onClick={() =>
          onChange([...items, { icon: 'link', label: '', url: '' }])
        }
        className="justify-self-start rounded-full bg-base-content/5 px-3 py-1.5 text-xs text-base-content/60 transition-colors hover:text-base-content"
      >
        + Add link
      </button>
    )}
  </div>
);

/** Rows of icon, name, address and style for the buttons card. */
const ButtonRows = ({
  items,
  icons,
  max,
  onChange,
}: {
  items: ReadmeButtonItem[];
  icons: string[];
  max: number;
  onChange: (items: ReadmeButtonItem[]) => void;
}) => (
  <div className="grid gap-2">
    {items.map((item, index) => (
      <div key={index} className="flex items-start gap-2">
        <IconPicker
          value={item.icon}
          icons={icons}
          onChange={(icon) =>
            onChange(
              items.map((row, i) => (i === index ? { ...row, icon } : row)),
            )
          }
        />
        <div className="grid flex-1 gap-1.5">
          <div className="flex gap-1.5">
            <input
              className={inputClass}
              value={item.label}
              maxLength={40}
              placeholder="Website"
              onChange={(event) =>
                onChange(
                  items.map((row, i) =>
                    i === index ? { ...row, label: event.target.value } : row,
                  ),
                )
              }
            />
            <select
              aria-label="Button style"
              className={`${inputClass} w-24 flex-shrink-0`}
              value={item.style}
              onChange={(event) =>
                onChange(
                  items.map((row, i) =>
                    i === index
                      ? {
                          ...row,
                          style:
                            event.target.value === 'tonal' ? 'tonal' : 'filled',
                        }
                      : row,
                  ),
                )
              }
            >
              <option value="filled">Filled</option>
              <option value="tonal">Tonal</option>
            </select>
          </div>
          <input
            className={inputClass}
            value={item.url}
            maxLength={200}
            spellCheck={false}
            placeholder="https://example.com"
            onChange={(event) =>
              onChange(
                items.map((row, i) =>
                  i === index ? { ...row, url: event.target.value } : row,
                ),
              )
            }
          />
        </div>
        <button
          type="button"
          aria-label="Remove button"
          onClick={() => onChange(items.filter((_, i) => i !== index))}
          className="rounded-full p-2 text-base-content/40 transition-colors hover:text-base-content"
        >
          <FaTimes className="h-3 w-3" />
        </button>
      </div>
    ))}
    {items.length < max && (
      <button
        type="button"
        onClick={() =>
          onChange([
            ...items,
            { icon: 'link', label: '', url: '', style: 'filled' },
          ])
        }
        className="justify-self-start rounded-full bg-base-content/5 px-3 py-1.5 text-xs text-base-content/60 transition-colors hover:text-base-content"
      >
        + Add button
      </button>
    )}
  </div>
);

type Editing =
  | { kind: 'hero' }
  | { kind: 'about' }
  | { kind: 'stack' }
  | { kind: 'socials' }
  | { kind: 'stats' }
  | { kind: 'streak' }
  | { kind: 'buttons' }
  | { kind: 'project'; index: number }
  | null;

const ReadmePage = ({ form, set, save, saving, savedAt }: AdminPageProps) => {
  const [meta, setMeta] = useState({
    socials: 0,
    buttons: 0,
    projects: 0,
    repos: [] as string[],
    icons: [] as string[],
    pickers: [] as string[],
    socialLinks: [] as ReadmeLinkItem[],
  });
  const [editing, setEditing] = useState<Editing>(null);
  const [seedBusy, setSeedBusy] = useState(false);
  const [seedError, setSeedError] = useState('');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/api/readme/meta', {
          headers: { accept: 'application/json' },
        });
        if (!response.ok) return;
        const data = (await response.json()) as Partial<typeof meta>;
        if (!cancelled) {
          setMeta((current) => ({ ...current, ...data }));
        }
      } catch {
        // The preview simply shows no link rows when this fails.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const applyAvatarSeed = async () => {
    const username = form.username.trim();
    if (!username) {
      setSeedError('Set the GitHub username on the Site page first.');
      return;
    }
    setSeedBusy(true);
    setSeedError('');
    try {
      set({
        seed: await imageSeed(
          `/api/readme/avatar?username=${encodeURIComponent(username)}`,
        ),
      });
    } catch {
      setSeedError('Could not read a colour from the avatar.');
    } finally {
      setSeedBusy(false);
    }
  };

  const applyImageSeed = async (file: File) => {
    const url = URL.createObjectURL(file);
    setSeedBusy(true);
    setSeedError('');
    try {
      set({ seed: await imageSeed(url) });
    } catch {
      setSeedError('Could not read a colour from the image.');
    } finally {
      URL.revokeObjectURL(url);
      setSeedBusy(false);
    }
  };

  const query = useMemo(() => {
    const params = new URLSearchParams();
    const seed = form.seed.trim();
    params.set('seed', HEX.test(seed) ? seed.toLowerCase() : DEFAULTS.seed);
    params.set('scheme', form.scheme || DEFAULTS.scheme);
    params.set('shape', form.avatarShape || DEFAULTS.shape);
    params.set('theme', form.theme);
    if (form.greeting.trim()) params.set('greeting', form.greeting.trim());
    if (form.subtitle.trim()) params.set('subtitle', form.subtitle.trim());
    for (const chip of form.chips) {
      if (chip.label.trim()) {
        params.append('chip', `${chip.icon}~${chip.label.trim()}`);
      }
    }
    const rows = form.about.filter((row) => row.label.trim());
    if (rows.length) {
      params.set(
        'about',
        rows.map((row) => `${row.icon}~${row.label.trim()}`).join('|'),
      );
    }
    for (const group of form.stackGroups) {
      const items = group.items
        .map((item) => item.trim())
        .filter(Boolean)
        .join(',');
      if (group.title.trim() || items) {
        params.append('sg', `${group.title.trim()}~${items}`);
      }
    }
    if (form.stack.trim()) {
      params.set(
        'stack',
        form.stack
          .split(/[\n,]/)
          .map((item) => item.trim())
          .filter(Boolean)
          .join('|'),
      );
    }
    if (form.heroName.trim()) params.set('name', form.heroName.trim());
    if (form.typing) params.set('typing', '1');
    if (form.iconFill) params.set('ifill', '1');
    // Only complete rows travel, so the preview images line up with the rows.
    for (const link of form.links) {
      const label = link.label.trim();
      const url = link.url.trim();
      if (!label || !url) continue;
      params.append('lk', `${link.icon}~${label}~${url}`);
    }
    for (const button of form.buttons) {
      const label = button.label.trim();
      const url = button.url.trim();
      if (!label || !url) continue;
      params.append('bt', `${button.icon}~${label}~${url}~${button.style}`);
    }
    // Titles and labels always travel, so an emptied field shows the default.
    params.set('atitle', form.aboutTitle.trim());
    params.set('stitle', form.stackTitle.trim());
    params.set('gtitle', form.statsTitle.trim());
    params.set('ktitle', form.streakTitle.trim());
    params.set(
      'slabels',
      [
        form.statsStars,
        form.statsContributions,
        form.statsRepos,
        form.statsFollowers,
      ]
        .map((label) => label.trim())
        .join('|'),
    );
    params.set(
      'streaklabels',
      [form.streakCurrent, form.streakLongest]
        .map((label) => label.trim())
        .join('|'),
    );
    if (!form.showLanguages) params.set('langs', '0');
    params.set('sv', form.socialsVariant);
    params.set('sf', form.socialsFill);
    params.set('ss', form.socialsShape);
    if (!form.socialsCard) params.set('scard', '0');
    if (!form.buttonsCard) params.set('bcard', '0');
    if (form.blocks.length) params.set('blocks', form.blocks.join('|'));
    // The project slots travel as `p0=repo,icon,shape` so the preview shows
    // unsaved choices in the same renderer as the README.
    for (let index = 0; index < 4; index += 1) {
      const slot = form.projects[index] ?? { repo: '', icon: '', shape: '' };
      params.set(`p${index}`, [slot.repo, slot.icon, slot.shape].join(','));
    }
    if (!form.motion) params.set('motion', '0');
    if (!form.showStats) params.set('stats', '0');
    return params.toString();
  }, [form]);

  const card = (block: string, extra?: Record<string, string>) => {
    const params = new URLSearchParams(query);
    for (const [key, value] of Object.entries(extra ?? {})) {
      params.set(key, value);
    }
    return `/api/readme/${block}?${params.toString()}`;
  };

  const setProject = (
    index: number,
    patch: Partial<{ repo: string; icon: string; shape: string }>,
  ) => {
    set({
      projects: [0, 1, 2, 3].map((slot) =>
        slot === index
          ? {
              ...(form.projects[slot] ?? { repo: '', icon: '', shape: '' }),
              ...patch,
            }
          : (form.projects[slot] ?? { repo: '', icon: '', shape: '' }),
      ),
    });
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save({
      profileCard: {
        seed: form.seed.trim(),
        scheme: form.scheme,
        avatarShape: form.avatarShape,
        greeting: form.greeting.trim(),
        subtitle: form.subtitle.trim(),
        chips: form.chips
          .map((chip) => ({ icon: chip.icon, label: chip.label.trim() }))
          .filter((chip) => chip.label),
        about: form.about
          .map((row) => ({ icon: row.icon, label: row.label.trim() }))
          .filter((row) => row.label),
        stackGroups: form.stackGroups.map((group) => ({
          title: group.title.trim(),
          items: group.items
            .map((item) => item.trim())
            .filter(Boolean)
            .slice(0, 14),
        })),
        links: form.links
          .map((link) => ({
            icon: link.icon,
            label: link.label.trim(),
            url: link.url.trim(),
          }))
          .filter((link) => link.label),
        buttons: form.buttons
          .map((button) => ({
            icon: button.icon,
            label: button.label.trim(),
            url: button.url.trim(),
            style: button.style,
          }))
          .filter((button) => button.label),
        iconFill: form.iconFill,
        stack: form.stack
          .split(/[\n,]/)
          .map((item) => item.trim())
          .filter(Boolean),
        blocks: form.blocks,
        heroName: form.heroName.trim(),
        typing: form.typing,
        aboutTitle: form.aboutTitle.trim(),
        stackTitle: form.stackTitle.trim(),
        statsTitle: form.statsTitle.trim(),
        streakTitle: form.streakTitle.trim(),
        statsLabels: [
          form.statsStars,
          form.statsContributions,
          form.statsRepos,
          form.statsFollowers,
        ]
          .map((label) => label.trim())
          .filter(Boolean),
        showLanguages: form.showLanguages,
        streakCurrent: form.streakCurrent.trim(),
        streakLongest: form.streakLongest.trim(),
        socialsVariant: form.socialsVariant,
        socialsFill: form.socialsFill,
        socialsShape: form.socialsShape as
          | 'cookie'
          | 'cookie12'
          | 'clover'
          | 'sunny'
          | 'flower'
          | 'pill'
          | 'soft'
          | 'gem',
        socialsCard: form.socialsCard,
        buttonsCard: form.buttonsCard,
        projects: [0, 1, 2, 3].map((slot) => {
          const choice = form.projects[slot] ?? {
            repo: '',
            icon: '',
            shape: '',
          };
          return { repo: choice.repo, icon: choice.icon, shape: choice.shape };
        }),
        motion: form.motion,
        showStats: form.showStats,
        theme: form.theme,
      },
    });
  };

  const shows = (id: ReadmeBlock) => form.blocks.includes(id);
  const toggleBlock = (id: ReadmeBlock) => {
    set({
      blocks: shows(id)
        ? form.blocks.filter((block) => block !== id)
        : README_BLOCKS.map((block) => block.id).filter(
            (block) => block === id || form.blocks.includes(block),
          ),
    });
  };

  const moveBlock = (index: number, step: number) => {
    const next = [...form.blocks];
    const target = index + step;
    if (target < 0 || target >= next.length) return;
    const [item] = next.splice(index, 1);
    if (!item) return;
    next.splice(target, 0, item);
    set({ blocks: next });
  };

  const linkCount = form.links.filter(
    (link) => link.label.trim() && link.url.trim(),
  ).length;
  const socials = Array.from(
    { length: linkCount || meta.socials },
    (_, index) => index,
  );
  const projects = Array.from(
    { length: Math.max(meta.projects, 1) },
    (_, index) => index,
  );
  const buttonCount = form.buttons.filter(
    (button) => button.label.trim() && button.url.trim(),
  ).length;
  const buttons = Array.from(
    { length: buttonCount || meta.buttons },
    (_, index) => index,
  );
  const activeProject =
    editing?.kind === 'project' ? form.projects[editing.index] : null;

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="space-y-6">
        <Section
          icon={<FaGithub className="w-4 h-4" />}
          title="Profile README"
          description="The cards your GitHub profile README shows. Click a card to edit its text or options. Saving also writes the README to your profile repository."
        >
          <div className="grid gap-5">
            <div className="overflow-hidden rounded-xl border border-base-content/10 bg-base-content/5">
              <div className="flex items-center justify-between gap-3 border-b border-base-content/10 px-4 py-2">
                <span className="text-[11px] text-base-content/40">
                  README.md
                </span>
                <div className="flex gap-1">
                  <Pill
                    active={form.theme === 'dark'}
                    onClick={() => set({ theme: 'dark' })}
                  >
                    Dark
                  </Pill>
                  <Pill
                    active={form.theme === 'light'}
                    onClick={() => set({ theme: 'light' })}
                  >
                    Light
                  </Pill>
                </div>
              </div>
              <div className="flex flex-col items-center gap-3 p-3">
                {shows('hero') && (
                  <EditableCard
                    label="hero text and avatar"
                    onOpen={() => setEditing({ kind: 'hero' })}
                  >
                    <img
                      src={card('hero')}
                      alt="Hero card preview"
                      width={840}
                      height={300}
                      className="h-auto w-full rounded-lg"
                    />
                  </EditableCard>
                )}
                {shows('socials') && (
                  <EditableCard
                    label="links card"
                    onOpen={() => setEditing({ kind: 'socials' })}
                  >
                    {socials.length && form.socialsCard ? (
                      <img
                        src={card('socials')}
                        alt="Links card preview"
                        className="h-auto w-full rounded-lg"
                      />
                    ) : socials.length ? (
                      <div className="flex flex-wrap justify-center gap-2">
                        {socials.map((index) => (
                          <img
                            key={index}
                            src={card('social', { i: String(index) })}
                            alt=""
                            className="h-11 w-auto"
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="w-full rounded-lg border border-dashed border-base-content/20 px-4 py-6 text-center text-[11px] text-base-content/40">
                        Links card: add links in the Links card settings.
                      </div>
                    )}
                  </EditableCard>
                )}
                {shows('about') && (
                  <EditableCard
                    label="about card"
                    onOpen={() => setEditing({ kind: 'about' })}
                  >
                    <img
                      src={card('about')}
                      alt="About card preview"
                      className="h-auto w-full rounded-lg"
                    />
                  </EditableCard>
                )}
                {shows('stack') && (
                  <EditableCard
                    label="stack card"
                    onOpen={() => setEditing({ kind: 'stack' })}
                  >
                    <img
                      src={card('stack')}
                      alt="Stack card preview"
                      className="h-auto w-full rounded-lg"
                    />
                  </EditableCard>
                )}
                {shows('projects') && (
                  <div className="grid w-full grid-cols-2 gap-3">
                    {projects.map((index) => (
                      <EditableCard
                        key={index}
                        label={`project card ${index + 1}`}
                        onOpen={() => setEditing({ kind: 'project', index })}
                      >
                        <img
                          src={card('project', { i: String(index) })}
                          alt={`Project card ${index + 1} preview`}
                          className="h-auto w-full rounded-lg"
                        />
                      </EditableCard>
                    ))}
                  </div>
                )}
                {shows('stats') && (
                  <EditableCard
                    label="activity card"
                    onOpen={() => setEditing({ kind: 'stats' })}
                  >
                    <img
                      src={card('stats')}
                      alt="Stats card preview"
                      className="h-auto w-full rounded-lg"
                    />
                  </EditableCard>
                )}
                {shows('streak') && (
                  <EditableCard
                    label="streak card"
                    onOpen={() => setEditing({ kind: 'streak' })}
                  >
                    <img
                      src={card('streak')}
                      alt="Streak card preview"
                      className="h-auto w-full rounded-lg"
                    />
                  </EditableCard>
                )}
                {shows('wave') && (
                  <img
                    src={card('wave')}
                    alt=""
                    className="h-2 w-full rounded-full"
                  />
                )}
                {shows('buttons') && buttons.length > 0 && (
                  <EditableCard
                    label="buttons card"
                    onOpen={() => setEditing({ kind: 'buttons' })}
                  >
                    {form.buttonsCard ? (
                      <img
                        src={card('buttons')}
                        alt="Buttons card preview"
                        className="h-auto w-full rounded-lg"
                      />
                    ) : (
                      <div className="flex flex-wrap justify-center gap-2">
                        {buttons.map((index) => (
                          <img
                            key={index}
                            src={card('button', { i: String(index) })}
                            alt=""
                            className="h-14 w-auto"
                          />
                        ))}
                      </div>
                    )}
                  </EditableCard>
                )}
              </div>
            </div>
            <p className="text-[11px] text-base-content/40">
              Live preview of unsaved changes. Click a card to edit it. The
              README uses GitHub&apos;s light or dark theme, chosen by the
              viewer&apos;s settings.
            </p>

            <div>
              <span className={labelClass}>Templates</span>
              <div className="flex flex-wrap gap-1.5">
                {TEMPLATES.map((template) => (
                  <Pill
                    key={template.id}
                    active={template.blocks.join() === form.blocks.join()}
                    onClick={() => set({ blocks: [...template.blocks] })}
                  >
                    {template.label}
                  </Pill>
                ))}
              </div>
            </div>

            <div>
              <span className={labelClass}>Sections</span>
              <div className="flex flex-wrap gap-1.5">
                {form.blocks.map((id, index) => (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1 rounded-full bg-primary/15 py-1 pl-3 pr-1 text-xs font-medium text-primary"
                  >
                    {blockLabel(id)}
                    <button
                      type="button"
                      aria-label={`Move ${blockLabel(id)} up`}
                      disabled={index === 0}
                      onClick={() => moveBlock(index, -1)}
                      className="rounded-full px-1 text-primary/60 transition-colors hover:text-primary disabled:opacity-30"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${blockLabel(id)} down`}
                      disabled={index === form.blocks.length - 1}
                      onClick={() => moveBlock(index, 1)}
                      className="rounded-full px-1 text-primary/60 transition-colors hover:text-primary disabled:opacity-30"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      aria-label={`Hide ${blockLabel(id)}`}
                      onClick={() => toggleBlock(id)}
                      className="rounded-full px-1.5 text-primary/60 transition-colors hover:text-primary"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {README_BLOCKS.filter((block) => !shows(block.id)).map(
                  (block) => (
                    <Pill
                      key={block.id}
                      active={false}
                      onClick={() => toggleBlock(block.id)}
                    >
                      + {block.label}
                    </Pill>
                  ),
                )}
              </div>
            </div>

            <div>
              <span className={labelClass}>Seed colour</span>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="color"
                  aria-label="Seed colour"
                  value={HEX.test(form.seed) ? form.seed : DEFAULTS.seed}
                  onChange={(event) => set({ seed: event.target.value })}
                  className="h-9 w-11 flex-shrink-0 rounded-lg border border-base-content/10 bg-transparent p-0.5"
                />
                <input
                  className={`${inputClass} max-w-[9rem]`}
                  value={form.seed}
                  placeholder={DEFAULTS.seed}
                  maxLength={7}
                  spellCheck={false}
                  onChange={(event) => set({ seed: event.target.value })}
                />
                {SEEDS.map((seed) => (
                  <button
                    key={seed}
                    type="button"
                    aria-label={`Use ${seed}`}
                    onClick={() => set({ seed })}
                    style={{ background: seed }}
                    className={`h-6 w-6 rounded-full border ${
                      form.seed.toLowerCase() === seed
                        ? 'border-base-content/70'
                        : 'border-base-content/15'
                    }`}
                  />
                ))}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void applyAvatarSeed()}
                  disabled={seedBusy}
                  className="rounded-full bg-base-content/5 px-3 py-1.5 text-xs text-base-content/60 transition-colors hover:text-base-content disabled:opacity-50"
                >
                  {seedBusy ? 'Reading…' : 'Use avatar colour'}
                </button>
                <label className="cursor-pointer rounded-full bg-base-content/5 px-3 py-1.5 text-xs text-base-content/60 transition-colors hover:text-base-content">
                  From an image
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void applyImageSeed(file);
                      event.target.value = '';
                    }}
                  />
                </label>
              </div>
              {seedError && (
                <p className="mt-2 text-[11px] text-amber-500/80">
                  {seedError}
                </p>
              )}
            </div>

            <div>
              <span className={labelClass}>Palette</span>
              <div className="flex flex-wrap gap-1.5">
                {SCHEMES.map((scheme) => (
                  <Pill
                    key={scheme.id}
                    active={form.scheme === scheme.id}
                    onClick={() => set({ scheme: scheme.id })}
                  >
                    {scheme.label}
                  </Pill>
                ))}
              </div>
            </div>

            <div className="grid gap-2">
              <Toggle
                label="Animations"
                hint="Shapes spin and text eases in. GitHub honours reduced motion."
                checked={form.motion}
                onChange={(motion) => set({ motion })}
              />
              <Toggle
                label="Filled icons"
                hint="Draw solid Material Symbols glyphs where a solid version exists."
                checked={form.iconFill}
                onChange={(iconFill) => set({ iconFill })}
              />
              <Toggle
                label="Stats section"
                hint="Stars, contributions, a 21-day calendar and the language bar."
                checked={form.showStats}
                onChange={(showStats) => set({ showStats })}
              />
            </div>

            <SaveRow
              saving={saving}
              savedAt={savedAt}
              label="Save and update README"
            />
          </div>
        </Section>
      </form>

      {editing?.kind === 'hero' && (
        <Popup
          title="Hero card"
          description="The greeting, subtitle, chips and avatar shape of the first card."
          onClose={() => setEditing(null)}
        >
          <label className="block">
            <span className={labelClass}>Greeting</span>
            <input
              className={inputClass}
              value={form.greeting}
              maxLength={40}
              placeholder="Hi, I'm"
              onChange={(event) => set({ greeting: event.target.value })}
            />
          </label>
          <label className="block">
            <span className={labelClass}>Name</span>
            <input
              className={inputClass}
              value={form.heroName}
              maxLength={32}
              placeholder="Your GitHub name"
              onChange={(event) => set({ heroName: event.target.value })}
            />
          </label>
          <label className="block">
            <span className={labelClass}>Subtitle</span>
            <input
              className={inputClass}
              value={form.subtitle}
              maxLength={140}
              placeholder="I build interfaces and small useful tools."
              onChange={(event) => set({ subtitle: event.target.value })}
            />
          </label>
          <Toggle
            label="Typing subtitle"
            hint="Types the subtitle out, then blinks. Needs animations on."
            checked={form.typing}
            onChange={(typing) => set({ typing })}
          />
          <div>
            <span className={labelClass}>Chips</span>
            <ItemRows
              items={form.chips}
              icons={meta.pickers}
              max={3}
              placeholder="Earth"
              onChange={(chips) => set({ chips })}
            />
          </div>
          <div>
            <span className={labelClass}>Avatar shape</span>
            <div className="flex flex-wrap gap-1.5">
              {SHAPES.map((shape) => (
                <Pill
                  key={shape.id}
                  active={form.avatarShape === shape.id}
                  onClick={() => set({ avatarShape: shape.id })}
                >
                  {shape.label}
                </Pill>
              ))}
            </div>
          </div>
        </Popup>
      )}

      {editing?.kind === 'about' && (
        <Popup
          title="About card"
          description="The title and the rows of the about card."
          onClose={() => setEditing(null)}
        >
          <label className="block">
            <span className={labelClass}>Title</span>
            <input
              className={inputClass}
              value={form.aboutTitle}
              maxLength={40}
              placeholder="About me"
              onChange={(event) => set({ aboutTitle: event.target.value })}
            />
          </label>
          <div>
            <span className={labelClass}>Rows</span>
            <ItemRows
              items={form.about}
              icons={meta.pickers}
              max={8}
              placeholder="Full-stack developer"
              onChange={(about) => set({ about })}
            />
          </div>
        </Popup>
      )}

      {editing?.kind === 'stack' && (
        <Popup
          title="Stack card"
          description="The title and the chips of the stack card."
          onClose={() => setEditing(null)}
        >
          <label className="block">
            <span className={labelClass}>Title</span>
            <input
              className={inputClass}
              value={form.stackTitle}
              maxLength={40}
              placeholder="Tech stack"
              onChange={(event) => set({ stackTitle: event.target.value })}
            />
          </label>
          <div>
            <span className={labelClass}>Groups</span>
            <StackGroups
              groups={form.stackGroups}
              onChange={(stackGroups) => set({ stackGroups })}
            />
          </div>
          {!form.stackGroups.length && (
            <label className="block">
              <span className={labelClass}>
                Plain list (used when there are no groups)
              </span>
              <textarea
                className={`${inputClass} min-h-[6rem] resize-y`}
                value={form.stack}
                placeholder="TypeScript, React, Node.js, Python"
                onChange={(event) => set({ stack: event.target.value })}
              />
            </label>
          )}
        </Popup>
      )}

      {editing?.kind === 'stats' && (
        <Popup
          title="Activity card"
          description="The title, the four tile labels and the language bar."
          onClose={() => setEditing(null)}
        >
          <label className="block">
            <span className={labelClass}>Title</span>
            <input
              className={inputClass}
              value={form.statsTitle}
              maxLength={40}
              placeholder="GitHub activity"
              onChange={(event) => set({ statsTitle: event.target.value })}
            />
          </label>
          <div>
            <span className={labelClass}>Tile labels</span>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ['statsStars', 'Stars earned'],
                  ['statsContributions', 'Contributions this year'],
                  ['statsRepos', 'Public repos'],
                  ['statsFollowers', 'Followers'],
                ] as const
              ).map(([key, placeholder]) => (
                <input
                  key={key}
                  className={inputClass}
                  value={form[key]}
                  maxLength={24}
                  placeholder={placeholder}
                  onChange={(event) => set({ [key]: event.target.value })}
                />
              ))}
            </div>
          </div>
          <Toggle
            label="Language bar"
            hint="Show the share of each language across your repositories."
            checked={form.showLanguages}
            onChange={(showLanguages) => set({ showLanguages })}
          />
        </Popup>
      )}

      {editing?.kind === 'streak' && (
        <Popup
          title="Streak card"
          description="The title and the two tile labels."
          onClose={() => setEditing(null)}
        >
          <label className="block">
            <span className={labelClass}>Title</span>
            <input
              className={inputClass}
              value={form.streakTitle}
              maxLength={40}
              placeholder="Streak"
              onChange={(event) => set({ streakTitle: event.target.value })}
            />
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className={labelClass}>Current</span>
              <input
                className={inputClass}
                value={form.streakCurrent}
                maxLength={24}
                placeholder="Current streak"
                onChange={(event) => set({ streakCurrent: event.target.value })}
              />
            </label>
            <label className="block">
              <span className={labelClass}>Longest</span>
              <input
                className={inputClass}
                value={form.streakLongest}
                maxLength={24}
                placeholder="Longest this year"
                onChange={(event) => set({ streakLongest: event.target.value })}
              />
            </label>
          </div>
        </Popup>
      )}

      {editing?.kind === 'socials' && (
        <Popup
          title="Links card"
          description="The card under the hero. Add each link here; the Socials page fills the card only when this list is empty."
          onClose={() => setEditing(null)}
        >
          <div>
            <span className={labelClass}>Look</span>
            <div className="flex flex-wrap gap-1.5">
              <Pill
                active={form.socialsVariant === 'chip'}
                onClick={() => set({ socialsVariant: 'chip' })}
              >
                Icon and name
              </Pill>
              <Pill
                active={form.socialsVariant === 'icon'}
                onClick={() => set({ socialsVariant: 'icon' })}
              >
                Icon only
              </Pill>
            </div>
          </div>
          <div>
            <span className={labelClass}>Fill</span>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['tonal', 'Tonal'],
                  ['filled', 'Filled'],
                  ['outlined', 'Outlined'],
                  ['brand', 'Brand'],
                ] as const
              ).map(([id, label]) => (
                <Pill
                  key={id}
                  active={form.socialsFill === id}
                  onClick={() => set({ socialsFill: id })}
                >
                  {label}
                </Pill>
              ))}
            </div>
          </div>
          <div>
            <span className={labelClass}>Shape (icon only)</span>
            <div className="flex flex-wrap gap-1.5">
              {SHAPES.map((shape) => (
                <Pill
                  key={shape.id}
                  active={form.socialsShape === shape.id}
                  onClick={() => set({ socialsShape: shape.id })}
                >
                  {shape.label}
                </Pill>
              ))}
            </div>
          </div>
          <div>
            <span className={labelClass}>Links</span>
            <LinkRows
              items={form.links}
              icons={meta.pickers}
              max={8}
              onChange={(links) => set({ links })}
            />
            {!form.links.length && meta.socialLinks.length > 0 && (
              <button
                type="button"
                onClick={() => set({ links: [...meta.socialLinks] })}
                className="mt-2 rounded-full bg-base-content/5 px-3 py-1.5 text-xs text-base-content/60 transition-colors hover:text-base-content"
              >
                Import {meta.socialLinks.length} links from Socials
              </button>
            )}
          </div>
          <Toggle
            label="Card background"
            hint="Draw the links inside one card. Off gives loose chips."
            checked={form.socialsCard}
            onChange={(socialsCard) => set({ socialsCard })}
          />
        </Popup>
      )}

      {editing?.kind === 'buttons' && (
        <Popup
          title="Buttons card"
          description="Each button has an icon, a label, a URL and a filled or tonal style. In the README every button keeps its own link."
          onClose={() => setEditing(null)}
        >
          <div>
            <span className={labelClass}>Buttons</span>
            <ButtonRows
              items={form.buttons}
              icons={meta.pickers}
              max={4}
              onChange={(buttons) => set({ buttons })}
            />
          </div>
          {!form.buttons.length && (
            <div className="grid gap-2">
              <p className="text-[11px] leading-relaxed text-base-content/40">
                While this list is empty, the card shows the website from the
                Socials page.
              </p>
              {form.social.website.trim() && (
                <button
                  type="button"
                  onClick={() =>
                    set({
                      buttons: [
                        {
                          icon: 'language',
                          label: 'Website',
                          url: form.social.website.trim(),
                          style: 'filled',
                        },
                      ],
                    })
                  }
                  className="justify-self-start rounded-full bg-base-content/5 px-3 py-1.5 text-xs text-base-content/60 transition-colors hover:text-base-content"
                >
                  Use the website from Socials
                </button>
              )}
            </div>
          )}
          <Toggle
            label="Card background"
            hint="Draw the buttons inside one card. Off gives free buttons."
            checked={form.buttonsCard}
            onChange={(buttonsCard) => set({ buttonsCard })}
          />
        </Popup>
      )}

      {editing?.kind === 'project' && activeProject && (
        <Popup
          title={`Project card ${editing.index + 1}`}
          description="Pick the repository, the icon and the shape behind the icon."
          onClose={() => setEditing(null)}
        >
          <label className="block">
            <span className={labelClass}>Repository</span>
            <select
              className={inputClass}
              value={activeProject.repo}
              onChange={(event) =>
                setProject(editing.index, { repo: event.target.value })
              }
            >
              <option value="">Default (pinned order)</option>
              {meta.repos.map((repo) => (
                <option key={repo} value={repo}>
                  {repo}
                </option>
              ))}
              {activeProject.repo &&
              !meta.repos.includes(activeProject.repo) ? (
                <option value={activeProject.repo}>{activeProject.repo}</option>
              ) : null}
            </select>
          </label>
          <label className="block">
            <span className={labelClass}>Icon</span>
            <select
              className={inputClass}
              value={activeProject.icon}
              onChange={(event) =>
                setProject(editing.index, { icon: event.target.value })
              }
            >
              <option value="">Auto (from the language)</option>
              {meta.icons.map((icon) => (
                <option key={icon} value={icon}>
                  {iconLabel(icon)}
                </option>
              ))}
            </select>
          </label>
          <div>
            <span className={labelClass}>Shape behind the icon</span>
            <div className="flex flex-wrap gap-1.5">
              <Pill
                active={!activeProject.shape}
                onClick={() => setProject(editing.index, { shape: '' })}
              >
                Auto
              </Pill>
              {SHAPES.map((shape) => (
                <Pill
                  key={shape.id}
                  active={activeProject.shape === shape.id}
                  onClick={() => setProject(editing.index, { shape: shape.id })}
                >
                  {shape.label}
                </Pill>
              ))}
            </div>
          </div>
        </Popup>
      )}
    </div>
  );
};

export default ReadmePage;
