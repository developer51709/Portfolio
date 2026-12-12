import { FormEvent, ReactNode, useEffect, useMemo, useState } from 'react';
import { FaGithub, FaPen, FaTimes } from 'react-icons/fa';
import type { ReadmeBlock } from '../../interfaces/admin';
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
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-base-content/10 bg-base-200 p-5 shadow-2xl"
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
            onClick={onClose}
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
            onClick={onClose}
            className="btn btn-sm rounded-full border border-base-content/10 bg-base-content/5 px-4 text-base-content/80 hover:border-primary/40 hover:text-base-content"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

type Editing =
  | { kind: 'hero' }
  | { kind: 'about' }
  | { kind: 'stack' }
  | { kind: 'project'; index: number }
  | null;

const ReadmePage = ({ form, set, save, saving, savedAt }: AdminPageProps) => {
  const [meta, setMeta] = useState({
    socials: 0,
    buttons: 0,
    projects: 0,
    repos: [] as string[],
    icons: [] as string[],
  });
  const [editing, setEditing] = useState<Editing>(null);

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

  const query = useMemo(() => {
    const params = new URLSearchParams();
    const seed = form.seed.trim();
    params.set('seed', HEX.test(seed) ? seed.toLowerCase() : DEFAULTS.seed);
    params.set('scheme', form.scheme || DEFAULTS.scheme);
    params.set('shape', form.avatarShape || DEFAULTS.shape);
    params.set('theme', form.theme);
    if (form.greeting.trim()) params.set('greeting', form.greeting.trim());
    if (form.subtitle.trim()) params.set('subtitle', form.subtitle.trim());
    for (const chip of [form.chip1, form.chip2, form.chip3]) {
      if (chip.trim()) params.append('chip', chip.trim());
    }
    if (form.about.trim()) {
      params.set(
        'about',
        form.about
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .join('|'),
      );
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
        chips: [form.chip1, form.chip2, form.chip3]
          .map((chip) => chip.trim())
          .filter(Boolean),
        about: form.about
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
        stack: form.stack
          .split(/[\n,]/)
          .map((item) => item.trim())
          .filter(Boolean),
        blocks: form.blocks,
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

  const socials = Array.from({ length: meta.socials }, (_, index) => index);
  const projects = Array.from(
    { length: Math.max(meta.projects, 1) },
    (_, index) => index,
  );
  const buttons = Array.from({ length: meta.buttons }, (_, index) => index);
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
                {shows('socials') && socials.length > 0 && (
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
                  <img
                    src={card('stats')}
                    alt="Stats card preview"
                    className="h-auto w-full rounded-lg"
                  />
                )}
                {shows('streak') && (
                  <img
                    src={card('streak')}
                    alt="Streak card preview"
                    className="h-auto w-full rounded-lg"
                  />
                )}
                {shows('wave') && (
                  <img
                    src={card('wave')}
                    alt=""
                    className="h-2 w-full rounded-full"
                  />
                )}
                {shows('buttons') && buttons.length > 0 && (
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
              </div>
            </div>
            <p className="text-[11px] text-base-content/40">
              Live preview of unsaved changes. Click a card to edit it. The
              README uses GitHub&apos;s light or dark theme, chosen by the
              viewer&apos;s settings.
            </p>

            <div>
              <span className={labelClass}>Sections</span>
              <div className="flex flex-wrap gap-1.5">
                {README_BLOCKS.map((block) => (
                  <Pill
                    key={block.id}
                    active={shows(block.id)}
                    onClick={() => toggleBlock(block.id)}
                  >
                    {block.label}
                  </Pill>
                ))}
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
            <span className={labelClass}>Subtitle</span>
            <input
              className={inputClass}
              value={form.subtitle}
              maxLength={140}
              placeholder="I build interfaces and small useful tools."
              onChange={(event) => set({ subtitle: event.target.value })}
            />
          </label>
          <div>
            <span className={labelClass}>Chips</span>
            <div className="grid gap-2">
              {(['chip1', 'chip2', 'chip3'] as const).map((key, index) => (
                <input
                  key={key}
                  className={inputClass}
                  value={form[key]}
                  maxLength={40}
                  placeholder={
                    ['Earth', 'TypeScript · Python', 'Berlin'][index]
                  }
                  onChange={(event) => set({ [key]: event.target.value })}
                />
              ))}
            </div>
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
          description="One item per line. Each line becomes a rounded row."
          onClose={() => setEditing(null)}
        >
          <label className="block">
            <span className={labelClass}>About items</span>
            <textarea
              className={`${inputClass} min-h-[9rem] resize-y`}
              value={form.about}
              placeholder={
                'Full-stack developer\nDiscord infrastructure\nAutomation'
              }
              onChange={(event) => set({ about: event.target.value })}
            />
          </label>
        </Popup>
      )}

      {editing?.kind === 'stack' && (
        <Popup
          title="Stack card"
          description="Separate the items with a comma or a new line."
          onClose={() => setEditing(null)}
        >
          <label className="block">
            <span className={labelClass}>Stack</span>
            <textarea
              className={`${inputClass} min-h-[9rem] resize-y`}
              value={form.stack}
              placeholder="TypeScript, React, Node.js, Python"
              onChange={(event) => set({ stack: event.target.value })}
            />
          </label>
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
