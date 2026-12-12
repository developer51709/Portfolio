import { FormEvent, useMemo, useState } from 'react';
import { FaCheck, FaCopy, FaGithub } from 'react-icons/fa';
import type { AdminPageProps } from './types';
import { SaveRow, Section, inputClass, labelClass } from './ui';

/** The card's built-in colours, mirrored so a cleared field previews correctly. */
const DEFAULTS = { accent: '#4f7cff', background: '#060609', text: '#f4f4f7' };
const HEX = /^#[0-9a-fA-F]{6}$/;

const PRESETS = [
  {
    name: 'Midnight',
    accent: '#4f7cff',
    background: '#060609',
    text: '#f4f4f7',
  },
  {
    name: 'Graphite',
    accent: '#b9c2cf',
    background: '#14161b',
    text: '#eceef2',
  },
  { name: 'Paper', accent: '#2f6fed', background: '#f7f7f9', text: '#12141a' },
  { name: 'Ember', accent: '#ff7a3d', background: '#140a07', text: '#f7efe9' },
];

const ColorField = ({
  label,
  value,
  fallback,
  onChange,
}: {
  label: string;
  value: string;
  fallback: string;
  onChange: (value: string) => void;
}) => (
  <label className="block">
    <span className={labelClass}>{label}</span>
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-label={label}
        value={value || fallback}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-11 flex-shrink-0 rounded-lg border border-base-content/10 bg-transparent p-0.5"
      />
      <input
        className={inputClass}
        value={value}
        placeholder={fallback}
        maxLength={7}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  </label>
);

const ReadmePage = ({ form, set, save, saving, savedAt }: AdminPageProps) => {
  const [copied, setCopied] = useState(false);

  const cardSrc = useMemo(() => {
    const params = new URLSearchParams();
    const color = (name: 'accent' | 'background' | 'text') => {
      const field = form[name].trim();
      return HEX.test(field) ? field.toLowerCase() : DEFAULTS[name];
    };
    params.set('accent', color('accent'));
    params.set('background', color('background'));
    params.set('text', color('text'));
    if (form.tagline.trim()) params.set('tagline', form.tagline.trim());
    params.set('radius', String(form.radius));
    return `/api/cards/profile?${params.toString()}`;
  }, [form]);

  const origin = window.location.origin;
  const snippet = `<p align="center">
  <a href="${origin}">
    <img src="${origin}/api/cards/profile" width="100%" alt="GitHub profile card" />
  </a>
</p>`;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save({
      profileCard: {
        accent: form.accent.trim(),
        background: form.background.trim(),
        text: form.text.trim(),
        tagline: form.tagline.trim(),
        radius: form.radius,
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
    <form onSubmit={onSubmit} className="space-y-6">
      <Section
        icon={<FaGithub className="w-4 h-4" />}
        title="Profile README card"
        description="The card your GitHub profile README shows. The server draws it on every view, so there is no workflow to run."
      >
        <div className="grid gap-5">
          <div className="rounded-xl border border-base-content/10 bg-base-content/5 p-2">
            <img
              src={cardSrc}
              alt="Profile card preview"
              width={1000}
              height={344}
              className="h-auto w-full rounded-lg"
            />
          </div>
          <p className="text-[11px] text-base-content/40">
            Live preview of unsaved changes. GitHub caches images for a few
            minutes, so the README catches up after a save.
          </p>

          <div>
            <span className={labelClass}>Presets</span>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() =>
                    set({
                      accent: preset.accent,
                      background: preset.background,
                      text: preset.text,
                    })
                  }
                  className="btn btn-xs rounded-full border border-base-content/10 bg-base-content/5 px-3 font-normal text-base-content/70 hover:border-primary/40 hover:text-base-content"
                >
                  <span
                    aria-hidden
                    className="h-2.5 w-2.5 rounded-full border border-base-content/20"
                    style={{ background: preset.accent }}
                  />
                  {preset.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => set({ accent: '', background: '', text: '' })}
                className="btn btn-xs btn-ghost rounded-full px-3 font-normal text-base-content/40"
              >
                Reset colours
              </button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <ColorField
              label="Accent"
              value={form.accent}
              fallback={DEFAULTS.accent}
              onChange={(accent) => set({ accent })}
            />
            <ColorField
              label="Background"
              value={form.background}
              fallback={DEFAULTS.background}
              onChange={(background) => set({ background })}
            />
            <ColorField
              label="Text"
              value={form.text}
              fallback={DEFAULTS.text}
              onChange={(text) => set({ text })}
            />
          </div>

          <label className="block">
            <span className={labelClass}>Corner rounding: {form.radius}px</span>
            <input
              type="range"
              min={0}
              max={40}
              step={1}
              value={form.radius}
              onChange={(event) => set({ radius: Number(event.target.value) })}
              className="w-full accent-primary"
            />
          </label>

          <label className="block">
            <span className={labelClass}>Tagline</span>
            <input
              className={inputClass}
              value={form.tagline}
              maxLength={90}
              placeholder="Full-stack developer · Discord infrastructure · Automation"
              onChange={(event) => set({ tagline: event.target.value })}
            />
            <span className="mt-1 block text-right text-[11px] text-base-content/30">
              {form.tagline.length}/90
            </span>
          </label>

          <SaveRow saving={saving} savedAt={savedAt} label="Save card style" />
        </div>
      </Section>

      <Section
        icon={<FaCopy className="w-4 h-4" />}
        title="Embed in your README"
        description="Paste this into the README of the repository with your GitHub username. It stays in sync with the colours above."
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
    </form>
  );
};

export default ReadmePage;
