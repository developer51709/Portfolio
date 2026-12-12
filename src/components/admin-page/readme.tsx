import { FormEvent, useMemo, useState } from 'react';
import { FaCheck, FaCopy, FaGithub } from 'react-icons/fa';
import type { AdminPageProps } from './types';
import { SaveRow, Section, inputClass, labelClass } from './ui';

const DEFAULTS = { seed: '#ff5ca8', scheme: 'tonalSpot', shape: 'cookie12' };
const HEX = /^#[0-9a-fA-F]{6}$/;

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

const Pill = ({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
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

const ReadmePage = ({ form, set, save, saving, savedAt }: AdminPageProps) => {
  const [copied, setCopied] = useState(false);

  const cardSrc = useMemo(() => {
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
    if (!form.motion) params.set('motion', '0');
    if (!form.showStats) params.set('stats', '0');
    return `/api/cards/profile?${params.toString()}`;
  }, [form]);

  const origin = window.location.origin;
  const snippet = `<picture>
  <source media="(prefers-color-scheme: dark)" srcset="${origin}/api/cards/profile?theme=dark">
  <img src="${origin}/api/cards/profile?theme=light" width="100%" alt="GitHub profile card">
</picture>`;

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
        motion: form.motion,
        showStats: form.showStats,
        theme: form.theme,
      },
    });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="space-y-6">
        <Section
          icon={<FaGithub className="w-4 h-4" />}
          title="Profile README"
          description="The card your GitHub profile README shows. The server draws it on every view, so there is no workflow to run."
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
              <div className="p-2">
                <img
                  src={cardSrc}
                  alt="Profile card preview"
                  width={840}
                  height={712}
                  className="h-auto w-full rounded-lg"
                />
              </div>
            </div>
            <p className="text-[11px] text-base-content/40">
              Live preview of unsaved changes. GitHub caches images for a few
              minutes, so the README catches up after a save.
            </p>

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

            <div className="grid gap-4">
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
                <div className="grid gap-2 sm:grid-cols-3">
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
              label="Save card style"
            />
          </div>
        </Section>
      </form>

      <Section
        icon={<FaCopy className="w-4 h-4" />}
        title="Embed in your README"
        description="Paste this into the README of the repository named after your GitHub username."
      >
        <div className="grid gap-4">
          <pre className="overflow-x-auto rounded-xl border border-base-content/10 bg-base-content/5 p-4 text-[11px] leading-relaxed text-base-content/70">
            <code>{snippet}</code>
          </pre>
          <div>
            <button
              type="button"
              onClick={() => void copy()}
              className="btn btn-sm rounded-full border border-base-content/10 bg-base-content/5 gap-2 px-4 text-base-content/80 hover:border-primary/40 hover:text-base-content"
            >
              {copied ? (
                <FaCheck className="w-3.5 h-3.5 text-success" />
              ) : (
                <FaCopy className="w-3.5 h-3.5" />
              )}
              {copied ? 'Copied' : 'Copy snippet'}
            </button>
          </div>
        </div>
      </Section>
    </div>
  );
};

export default ReadmePage;
