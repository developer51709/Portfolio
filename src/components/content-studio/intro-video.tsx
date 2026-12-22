import { useEffect, useRef, useState } from 'react';
import {
  FaArrowDown,
  FaArrowUp,
  FaDownload,
  FaPause,
  FaPlay,
  FaPlus,
  FaRedo,
  FaTrash,
} from 'react-icons/fa';
import {
  INTRO_HEIGHT,
  INTRO_MAX_SLIDES,
  INTRO_MAX_SLIDE_SECONDS,
  INTRO_MIN_SLIDE_SECONDS,
  INTRO_TRANSITIONS,
  INTRO_WIDTH,
  clampSlideSeconds,
  defaultIntroConfig,
  drawIntroFrame,
  introTotalMs,
  newIntroSlide,
  normalizeIntroConfig,
  readIntroColors,
  recordIntroVideo,
  type IntroConfig,
  type IntroSlide,
} from '../../utils/intro-video';
import { message, type ToastItem } from '../admin-page/ui';

const STORAGE_KEY = 'nyxen.content.intro.v1';

const loadConfig = (): IntroConfig => {
  if (typeof window === 'undefined') return defaultIntroConfig();
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored
      ? normalizeIntroConfig(JSON.parse(stored))
      : defaultIntroConfig();
  } catch {
    return defaultIntroConfig();
  }
};

const labelClass =
  'block px-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-base-content/40';
const fieldClass =
  'w-full rounded-[14px] border-0 bg-panel px-3.5 py-2.5 text-sm text-base-content placeholder:text-base-content/30 transition-shadow focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary disabled:opacity-50';
const iconButtonClass =
  'grid h-8 w-8 place-items-center rounded-full bg-panel text-base-content/50 transition-colors hover:text-base-content disabled:opacity-30 disabled:hover:text-base-content/50';
const secondaryButtonClass =
  'inline-flex h-9 items-center justify-center gap-2 rounded-full bg-field px-4 text-xs font-semibold text-base-content/70 transition-colors hover:text-base-content disabled:opacity-40';

/**
 * The intro video maker: the first tool in the content studio.
 *
 * It edits a short list of text slides, previews them on a 1080 x 1920 canvas
 * with the stream cover background, and records that canvas in the browser to
 * a vertical video file for TikTok and YouTube Shorts.
 */
const IntroVideoTool = ({
  notify,
}: {
  notify: (tone: ToastItem['tone'], text: string) => void;
}) => {
  const [config, setConfig] = useState<IntroConfig>(loadConfig);
  const [playing, setPlaying] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewFrame = useRef(0);

  // Keep the draft in this browser, so a reload does not lose the text.
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // The tool still works without storage.
    }
  }, [config]);

  // Draw the looping preview. While a recording runs, the recorder draws the
  // canvas itself and this effect stays out of the way.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || rendering) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const colors = readIntroColors();
    const total = Math.max(1, introTotalMs(config));
    if (!playing) {
      drawIntroFrame(ctx, config, colors, 0);
      return;
    }

    const startedAt = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - startedAt) % total;
      drawIntroFrame(ctx, config, colors, elapsed);
      previewFrame.current = requestAnimationFrame(tick);
    };
    previewFrame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(previewFrame.current);
  }, [config, playing, rendering]);

  const updateSlide = (id: string, patch: Partial<IntroSlide>): void => {
    setConfig((current) => ({
      ...current,
      slides: current.slides.map((slide) =>
        slide.id === id ? { ...slide, ...patch } : slide,
      ),
    }));
  };

  const addSlide = (): void => {
    setConfig((current) =>
      current.slides.length >= INTRO_MAX_SLIDES
        ? current
        : { ...current, slides: [...current.slides, newIntroSlide()] },
    );
  };

  const removeSlide = (id: string): void => {
    setConfig((current) =>
      current.slides.length <= 1
        ? current
        : {
            ...current,
            slides: current.slides.filter((slide) => slide.id !== id),
          },
    );
  };

  const moveSlide = (index: number, direction: -1 | 1): void => {
    setConfig((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.slides.length) return current;
      const slides = [...current.slides];
      const [item] = slides.splice(index, 1);
      slides.splice(target, 0, item);
      return { ...current, slides };
    });
  };

  const resetConfig = (): void => {
    setConfig(defaultIntroConfig());
    setPlaying(true);
  };

  const exportVideo = async (): Promise<void> => {
    const canvas = canvasRef.current;
    if (!canvas || rendering) return;

    cancelAnimationFrame(previewFrame.current);
    previewFrame.current = 0;
    setRendering(true);
    setProgress(0);
    try {
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await document.fonts.ready;
      }
      const result = await recordIntroVideo(
        canvas,
        config,
        readIntroColors(),
        setProgress,
      );
      const filename = `nyxen-intro.${result.extension}`;
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 15000);
      notify('success', `Intro video saved as ${filename}`);
    } catch (error) {
      notify('error', message(error));
    } finally {
      setRendering(false);
    }
  };

  const duration = introTotalMs(config) / 1000;

  return (
    <section className="rounded-[var(--radius-box)] bg-panel p-5 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
            Video
          </p>
          <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em] text-base-content sm:text-xl">
            Intro video
          </h2>
          <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-base-content/55">
            A vertical intro for TikTok and YouTube Shorts. It uses the same
            palette and animated background as the starting soon and break
            screens, with animated text slides.
          </p>
        </div>
        <span className="inline-flex h-8 shrink-0 items-center rounded-full bg-field px-3 text-[11px] font-semibold text-base-content/55">
          1080 × 1920 · 30 fps
        </span>
      </header>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)] xl:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        {/* Preview */}
        <div className="space-y-3">
          <div
            className="mx-auto w-full max-w-[300px] overflow-hidden rounded-[var(--radius-box)] bg-black shadow-2xl"
            style={{ aspectRatio: '9 / 16' }}
          >
            <canvas
              ref={canvasRef}
              width={INTRO_WIDTH}
              height={INTRO_HEIGHT}
              aria-label="Intro video preview"
              className="block h-full w-full"
            />
          </div>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setPlaying((value) => !value)}
              disabled={rendering}
              className="inline-flex h-9 items-center justify-center gap-2 rounded-full bg-field px-4 text-xs font-semibold text-base-content/70 transition-colors hover:text-base-content disabled:opacity-50"
            >
              {playing ? (
                <FaPause className="h-3 w-3" />
              ) : (
                <FaPlay className="h-3 w-3" />
              )}
              {playing ? 'Pause preview' : 'Play preview'}
            </button>
            <span className="text-xs tabular-nums text-base-content/45">
              {duration.toFixed(1)} s
            </span>
          </div>
        </div>

        {/* Editor */}
        <div className="min-w-0 space-y-4">
          <div className="grid gap-4 rounded-[18px] bg-field p-4 sm:grid-cols-2">
            <div className="grid content-start gap-1.5">
              <span className={`${labelClass} mb-0`}>Text transition</span>
              <div
                role="group"
                aria-label="Text transition"
                className="flex w-fit items-center gap-1 rounded-full bg-panel p-1"
              >
                {INTRO_TRANSITIONS.map((item) => {
                  const active = config.transition === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      disabled={rendering}
                      onClick={() =>
                        setConfig((current) => ({
                          ...current,
                          transition: item.id,
                        }))
                      }
                      className={`h-8 rounded-full px-3.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                        active
                          ? 'bg-primary text-primary-content'
                          : 'text-base-content/60 hover:text-base-content'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="grid content-start gap-1.5">
              <span className={labelClass}>Footer</span>
              <input
                value={config.footer}
                onChange={(event) =>
                  setConfig((current) => ({
                    ...current,
                    footer: event.target.value,
                  }))
                }
                maxLength={48}
                placeholder="nyxen.dev"
                disabled={rendering}
                className={fieldClass}
              />
            </label>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className={`${labelClass} mb-0`}>Slides</span>
              <span className="text-[11px] text-base-content/40">
                {config.slides.length} of {INTRO_MAX_SLIDES}
              </span>
            </div>

            {config.slides.map((slide, index) => (
              <div
                key={slide.id}
                className="space-y-3 rounded-[18px] bg-field p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-base-content/60">
                    Slide {index + 1}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <label className="flex items-center gap-1.5 pr-1 text-[11px] font-medium text-base-content/45">
                      Seconds
                      <input
                        type="number"
                        min={INTRO_MIN_SLIDE_SECONDS}
                        max={INTRO_MAX_SLIDE_SECONDS}
                        step={0.2}
                        value={slide.seconds}
                        disabled={rendering}
                        onChange={(event) => {
                          if (event.target.value === '') return;
                          const value = Number(event.target.value);
                          if (Number.isFinite(value)) {
                            updateSlide(slide.id, {
                              seconds: clampSlideSeconds(value),
                            });
                          }
                        }}
                        className="w-20 rounded-[10px] bg-panel px-2.5 py-1.5 text-right text-xs tabular-nums text-base-content focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary disabled:opacity-50"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => moveSlide(index, -1)}
                      disabled={rendering || index === 0}
                      aria-label={`Move slide ${index + 1} up`}
                      className={iconButtonClass}
                    >
                      <FaArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveSlide(index, 1)}
                      disabled={rendering || index === config.slides.length - 1}
                      aria-label={`Move slide ${index + 1} down`}
                      className={iconButtonClass}
                    >
                      <FaArrowDown className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeSlide(slide.id)}
                      disabled={rendering || config.slides.length <= 1}
                      aria-label={`Remove slide ${index + 1}`}
                      className={iconButtonClass}
                    >
                      <FaTrash className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <label className="grid gap-1.5">
                  <span className={labelClass}>Main text</span>
                  <input
                    value={slide.title}
                    onChange={(event) =>
                      updateSlide(slide.id, { title: event.target.value })
                    }
                    maxLength={80}
                    placeholder="Hey, I'm Nyxen"
                    disabled={rendering}
                    className={fieldClass}
                  />
                </label>
                <label className="grid gap-1.5">
                  <span className={labelClass}>
                    Smaller line{' '}
                    <span className="normal-case tracking-normal text-base-content/30">
                      (optional)
                    </span>
                  </span>
                  <input
                    value={slide.note}
                    onChange={(event) =>
                      updateSlide(slide.id, { note: event.target.value })
                    }
                    maxLength={120}
                    placeholder="Welcome to the channel"
                    disabled={rendering}
                    className={fieldClass}
                  />
                </label>
              </div>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={addSlide}
                disabled={rendering || config.slides.length >= INTRO_MAX_SLIDES}
                className={secondaryButtonClass}
              >
                <FaPlus className="h-3 w-3" />
                Add slide
              </button>
              <button
                type="button"
                onClick={resetConfig}
                disabled={rendering}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-base-content/45 transition-colors hover:text-base-content disabled:opacity-50"
              >
                <FaRedo className="h-2.5 w-2.5" />
                Reset to defaults
              </button>
            </div>
          </div>

          <div className="space-y-2 rounded-[18px] bg-field p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-base-content">
                  Render video
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-base-content/50">
                  {rendering
                    ? `Rendering… ${Math.round(progress * 100)}% · keep this tab open`
                    : `About ${duration.toFixed(1)} s long. Saves as MP4 when your browser supports it, otherwise WebM.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void exportVideo()}
                disabled={rendering}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-content transition-transform active:scale-[0.97] disabled:opacity-50"
              >
                <FaDownload className="h-3.5 w-3.5" />
                {rendering ? 'Rendering…' : 'Render & download'}
              </button>
            </div>
            {rendering ? (
              <div className="h-1.5 overflow-hidden rounded-full bg-panel">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-150"
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
};

export default IntroVideoTool;
