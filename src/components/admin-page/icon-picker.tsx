import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FaSearch, FaTimes } from 'react-icons/fa';

export interface PickerIcon {
  id: string;
  label: string;
}

interface PickerGroup {
  title: string;
  icons: PickerIcon[];
}

interface PickerData {
  common: PickerIcon[];
  groups: PickerGroup[];
}

const iconUrl = (id: string): string =>
  `/api/readme/icon?i=${encodeURIComponent(id)}`;

// One request for every picker on the page.
let cache: Promise<PickerData | null> | null = null;

const loadPicker = (): Promise<PickerData | null> => {
  cache ??= fetch('/api/readme/meta', {
    headers: { accept: 'application/json' },
  })
    .then((response) =>
      response.ok
        ? (response.json() as Promise<{ picker?: PickerData }>)
        : null,
    )
    .then((body) => body?.picker ?? null)
    .catch(() => {
      cache = null;
      return null;
    });
  return cache;
};

const Tile = ({
  icon,
  active,
  onPick,
}: {
  icon: PickerIcon;
  active: boolean;
  onPick: () => void;
}) => (
  <button
    type="button"
    title={icon.label}
    aria-label={icon.label}
    aria-pressed={active}
    onClick={onPick}
    className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
      active
        ? 'bg-primary/20 ring-1 ring-primary'
        : 'hover:bg-base-content/10 active:bg-base-content/15'
    }`}
  >
    <img src={iconUrl(icon.id)} alt="" className="h-5 w-5" />
  </button>
);

/**
 * The icon picker every card uses: a search box, the common icons first, then
 * the brands by category and the symbols. It opens as a sheet on small screens
 * so the tiles stay a comfortable tap size.
 */
export const IconPicker = ({
  value,
  onChange,
  label = 'Choose icon',
}: {
  value: string;
  onChange: (icon: string) => void;
  label?: string;
}) => {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<PickerData | null>(null);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    void loadPicker().then(setData);
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const results = useMemo(() => {
    if (!data) return [] as PickerGroup[];
    const needle = query.trim().toLowerCase();
    const match = (icon: PickerIcon) =>
      !needle ||
      icon.label.toLowerCase().includes(needle) ||
      icon.id.toLowerCase().includes(needle);
    return data.groups
      .map((group) => ({ ...group, icons: group.icons.filter(match) }))
      .filter((group) => group.icons.length);
  }, [data, query]);

  const common = useMemo(() => {
    if (!data) return [] as PickerIcon[];
    const needle = query.trim().toLowerCase();
    return needle ? [] : data.common;
  }, [data, query]);

  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
    setQuery('');
  };

  return (
    <>
      <button
        type="button"
        aria-label={label}
        onClick={() => setOpen(true)}
        className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border border-base-content/10 bg-base-content/5 transition-colors hover:border-primary/40 active:bg-base-content/10"
      >
        {value ? (
          <img src={iconUrl(value)} alt="" className="h-5 w-5" />
        ) : (
          <span className="text-[9px] text-base-content/40">none</span>
        )}
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Choose icon"
            onClick={() => setOpen(false)}
          >
            <div
              className="flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-base-200 shadow-2xl sm:max-h-[70vh] sm:rounded-3xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-base-content/10 px-4 py-3">
                <h3 className="text-sm font-semibold text-base-content">
                  Choose icon
                </h3>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setOpen(false)}
                  className="rounded-full p-2 text-base-content/50 transition-colors hover:bg-base-content/10 hover:text-base-content"
                >
                  <FaTimes className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-2 border-b border-base-content/10 px-4 py-2.5">
                <FaSearch className="h-3 w-3 flex-shrink-0 text-base-content/30" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search icons"
                  className="w-full bg-transparent text-sm text-base-content placeholder:text-base-content/30 focus:outline-none"
                />
                {value && (
                  <button
                    type="button"
                    onClick={() => pick('')}
                    className="flex-shrink-0 rounded-full px-2 py-1 text-[11px] text-base-content/50 hover:text-base-content"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3">
                {!data ? (
                  <p className="py-8 text-center text-xs text-base-content/40">
                    Loading icons…
                  </p>
                ) : (
                  <div className="grid gap-4">
                    {common.length > 0 && (
                      <section>
                        <h4 className="mb-1.5 text-[10px] font-semibold uppercase tracking-widest text-base-content/35">
                          Common
                        </h4>
                        <div className="flex flex-wrap gap-1">
                          {common.map((icon) => (
                            <Tile
                              key={icon.id}
                              icon={icon}
                              active={icon.id === value}
                              onPick={() => pick(icon.id)}
                            />
                          ))}
                        </div>
                      </section>
                    )}
                    {results.map((group) => (
                      <section key={group.title}>
                        <h4 className="mb-1.5 text-[10px] font-semibold uppercase tracking-widest text-base-content/35">
                          {group.title}
                        </h4>
                        <div className="flex flex-wrap gap-1">
                          {group.icons.map((icon) => (
                            <Tile
                              key={icon.id}
                              icon={icon}
                              active={icon.id === value}
                              onPick={() => pick(icon.id)}
                            />
                          ))}
                        </div>
                      </section>
                    ))}
                    {!common.length && !results.length && (
                      <p className="py-8 text-center text-xs text-base-content/40">
                        No icon matches “{query.trim()}”.
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="border-t border-base-content/10 px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-[11px] text-base-content/35">
                Tap an icon to use it on the card.
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
