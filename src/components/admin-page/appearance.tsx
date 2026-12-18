import { CSSProperties, FormEvent, useMemo, useState } from 'react';
import {
  hexFromArgb,
  sourceColorFromImage,
} from '@material/material-color-utilities';
import { motion } from 'motion/react';
import { FaPalette } from 'react-icons/fa';
import {
  APPEARANCE_RADII,
  APPEARANCE_SCHEMES,
  appearanceSettings,
  appearanceVars,
} from '../../utils/appearance';
import type { AdminPageProps } from './types';
import { ColorPicker } from './color-picker';
import { SaveRow, Section, Segmented, bouncy, spring } from './ui';

/** Colours the README card palette ships with, offered as quick starts. */
const SWATCHES = [
  '#4f7cff',
  '#ff5ca8',
  '#8b5cf6',
  '#22c55e',
  '#f59e0b',
  '#ef4444',
  '#06b6d4',
  '#a3a3a3',
];

/** The seed the reference generator takes from an image or the avatar. */
const imageSeed = async (src: string): Promise<string> => {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = src;
  return hexFromArgb(await sourceColorFromImage(image)).toLowerCase();
};

/**
 * The site palette page.
 *
 * It edits the same three choices the README card makes — seed colour, Material
 * 3 scheme and light or dark mode — plus a corner style, and shows the result on
 * a live card before saving. Saving writes the palette onto the document, so
 * every page follows at once.
 */
const AppearancePage = ({
  form,
  set,
  save,
  saving,
  savedAt,
}: AdminPageProps) => {
  const [seedBusy, setSeedBusy] = useState(false);
  const [seedError, setSeedError] = useState('');

  const current = appearanceSettings({
    seed: form.appearanceSeed,
    scheme: form.appearanceScheme,
    mode: form.appearanceMode,
    radius: form.appearanceRadius,
  });

  // Scoped variables: the preview recolours, the console stays as it is until
  // the owner saves.
  const previewStyle = useMemo(
    () => appearanceVars(current) as CSSProperties,
    [current],
  );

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
        appearanceSeed: await imageSeed(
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
      set({ appearanceSeed: await imageSeed(url) });
    } catch {
      setSeedError('Could not read a colour from the image.');
    } finally {
      URL.revokeObjectURL(url);
      setSeedBusy(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save({
      appearance: {
        seed: form.appearanceSeed,
        scheme: form.appearanceScheme,
        mode: form.appearanceMode,
        radius: form.appearanceRadius,
      },
    });
  };

  return (
    <form onSubmit={onSubmit}>
      <Section
        icon={<FaPalette className="w-5 h-5" />}
        title="Site palette"
        description="One seed colour grows into every surface and accent on the site and the README cards. An empty seed keeps the site's blue."
      >
        <div className="grid gap-5">
          <div className="grid gap-2">
            <span className="text-xs font-medium uppercase tracking-[0.14em] text-base-content/45">
              Seed colour
            </span>
            <div className="flex items-center gap-3">
              <ColorPicker
                label="seed colour"
                value={current.seed}
                swatches={SWATCHES}
                onChange={(seed) => set({ appearanceSeed: seed })}
              />
              <span className="text-sm text-base-content/60">
                {current.seed.toUpperCase()}
              </span>
              {form.appearanceSeed ? (
                <button
                  type="button"
                  onClick={() => set({ appearanceSeed: '' })}
                  className="text-xs text-base-content/45 underline underline-offset-2 hover:text-base-content/70"
                >
                  Use the default
                </button>
              ) : (
                <span className="text-xs text-base-content/35">
                  Default blue
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <motion.button
                type="button"
                onClick={() => void applyAvatarSeed()}
                disabled={seedBusy}
                whileTap={{ scale: 0.94 }}
                whileHover={{ scale: 1.03 }}
                transition={bouncy}
                className="h-9 rounded-full bg-field px-3.5 text-xs text-base-content/70 transition-colors hover:text-base-content disabled:opacity-50"
              >
                {seedBusy ? 'Reading…' : 'Use avatar colour'}
              </motion.button>
              <motion.label
                whileTap={{ scale: 0.94 }}
                whileHover={{ scale: 1.03 }}
                transition={bouncy}
                className={`flex h-9 cursor-pointer items-center rounded-full bg-field px-3.5 text-xs text-base-content/70 transition-colors hover:text-base-content ${
                  seedBusy ? 'pointer-events-none opacity-50' : ''
                }`}
              >
                From an image
                <input
                  type="file"
                  accept="image/*"
                  disabled={seedBusy}
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void applyImageSeed(file);
                    event.target.value = '';
                  }}
                />
              </motion.label>
            </div>
            {seedError && (
              <p className="text-[11px] text-amber-500/80">{seedError}</p>
            )}
          </div>

          <div className="grid gap-2">
            <span className="text-xs font-medium uppercase tracking-[0.14em] text-base-content/45">
              Palette style
            </span>
            {/* Five names are too wide for one row on a phone, so they sit in
                two columns and keep the same sliding pill as a normal group. */}
            <div className="grid grid-cols-2 gap-1 rounded-[20px] bg-field p-1 sm:grid-cols-5">
              {APPEARANCE_SCHEMES.map((option) => {
                const selected = option.value === current.scheme;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => set({ appearanceScheme: option.value })}
                    aria-pressed={selected}
                    className={`relative rounded-[16px] px-3 py-2 text-xs font-medium transition-colors ${
                      selected
                        ? 'text-primary-content'
                        : 'text-base-content/60 hover:text-base-content'
                    }`}
                  >
                    {selected && (
                      <motion.span
                        layoutId="appearance-scheme"
                        transition={spring}
                        className="absolute inset-0 rounded-[16px] bg-primary"
                      />
                    )}
                    <span className="relative">{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <span className="text-xs font-medium uppercase tracking-[0.14em] text-base-content/45">
                Theme
              </span>
              <Segmented
                options={[
                  { value: 'dark' as const, label: 'Dark' },
                  { value: 'light' as const, label: 'Light' },
                ]}
                value={current.mode}
                onChange={(mode) => set({ appearanceMode: mode })}
              />
              <span className="text-[11px] text-base-content/35">
                Both modes grow from the same seed colour.
              </span>
            </div>
            <div className="grid gap-2">
              <span className="text-xs font-medium uppercase tracking-[0.14em] text-base-content/45">
                Corners
              </span>
              <Segmented
                options={APPEARANCE_RADII.map(({ value, label }) => ({
                  value,
                  label,
                }))}
                value={current.radius}
                onChange={(radius) => set({ appearanceRadius: radius })}
              />
            </div>
          </div>

          {/* A small slice of the site in the chosen palette. */}
          <div style={previewStyle} className="rounded-[28px] bg-base-100 p-4 ">
            <div className="rounded-[var(--radius-box)]  bg-card p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-base-content/45">
                    Preview
                  </p>
                  <p className="mt-1 text-base font-semibold text-base-content">
                    Nyxen
                  </p>
                </div>
                <span className="rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-content">
                  Sponsor
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className="rounded-full bg-primary-soft px-3 py-1 text-xs text-primary">
                  Primary
                </span>
                <span className="rounded-full bg-secondary-soft px-3 py-1 text-xs text-secondary">
                  Secondary
                </span>
                <span className="rounded-full bg-accent-soft px-3 py-1 text-xs text-accent">
                  Accent
                </span>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <div className="rounded-[calc(var(--radius-box)*0.6)] bg-field px-3 py-2 text-[11px] text-base-content/70">
                  Field
                </div>
                <div className="rounded-[calc(var(--radius-box)*0.6)] bg-row px-3 py-2 text-[11px] text-base-content/70">
                  Row
                </div>
                <div className="rounded-[calc(var(--radius-box)*0.6)] bg-panel px-3 py-2 text-[11px] text-base-content/70">
                  Panel
                </div>
              </div>
            </div>
          </div>

          <p className="rounded-[20px] bg-field px-4 py-3 text-xs leading-relaxed text-base-content/45">
            The palette applies to every page after you save. The README cards
            use the same seed colour, so they follow this page.
          </p>

          <SaveRow saving={saving} savedAt={savedAt} label="Save appearance" />
        </div>
      </Section>
    </form>
  );
};

export default AppearancePage;
