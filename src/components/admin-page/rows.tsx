import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { FaPlus, FaTimes } from 'react-icons/fa';
import type { ReadmeButtonItem, ReadmeLinkItem } from '../../interfaces/admin';
import { IconPicker } from './icon-picker';
import { DragGrip, SortableRows } from './sortable';
import { bouncy } from './ui';

/** The shell of one row: a grip, an icon, the fields and a remove button. */
const Row = ({
  handle,
  icon,
  iconLabel,
  onIcon,
  children,
  onRemove,
  removeLabel,
}: {
  handle: {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
    className: string;
    title: string;
    'aria-label': string;
  };
  icon: string;
  iconLabel: string;
  onIcon: (icon: string) => void;
  children: ReactNode;
  onRemove: () => void;
  removeLabel: string;
}) => (
  <div className="flex items-start gap-1 rounded-[20px] bg-row p-1">
    <button type="button" {...handle}>
      <DragGrip />
    </button>
    <span className="mt-0.5">
      <IconPicker value={icon} onChange={onIcon} label={iconLabel} />
    </span>
    <div className="grid min-w-0 flex-1 gap-1.5 py-1 pr-1">{children}</div>
    <button
      type="button"
      aria-label={removeLabel}
      onClick={onRemove}
      className="mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-base-content/40 transition-colors hover:bg-field hover:text-base-content"
    >
      <FaTimes className="h-3 w-3" />
    </button>
  </div>
);

/** The round, tonal button at the end of every list. */
const AddRow = ({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) => (
  <motion.button
    type="button"
    onClick={onClick}
    whileTap={{ scale: 0.94 }}
    whileHover={{ scale: 1.03 }}
    transition={bouncy}
    className="inline-flex h-9 items-center gap-1.5 justify-self-start rounded-full bg-field px-3.5 text-xs text-base-content/70 transition-colors hover:text-base-content"
  >
    <FaPlus className="h-2.5 w-2.5" />
    {children}
  </motion.button>
);

const fieldClass =
  'w-full min-w-0 rounded-[14px] bg-field px-3 py-2 text-sm text-base-content placeholder:text-base-content/30 transition-[border-radius,box-shadow] duration-200 focus:rounded-[18px] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary';

/** Rows of icon and text, with drag, add and remove. */
export const ItemRows = ({
  items,
  max,
  placeholder,
  onChange,
}: {
  items: Array<{ icon: string; label: string }>;
  max: number;
  placeholder: string;
  onChange: (items: Array<{ icon: string; label: string }>) => void;
}) => (
  <div className="grid gap-2">
    <SortableRows items={items} onChange={onChange}>
      {(item, index, handle) => (
        <Row
          handle={handle}
          icon={item.icon}
          iconLabel="Row icon"
          onIcon={(icon) =>
            onChange(
              items.map((row, i) => (i === index ? { ...row, icon } : row)),
            )
          }
          onRemove={() => onChange(items.filter((_, i) => i !== index))}
          removeLabel="Remove row"
        >
          <input
            className={fieldClass}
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
        </Row>
      )}
    </SortableRows>
    {items.length < max && (
      <AddRow onClick={() => onChange([...items, { icon: '', label: '' }])}>
        Add row
      </AddRow>
    )}
  </div>
);

/** Rows of icon, name and address for the links card. */
export const LinkRows = ({
  items,
  max,
  onChange,
}: {
  items: ReadmeLinkItem[];
  max: number;
  onChange: (items: ReadmeLinkItem[]) => void;
}) => (
  <div className="grid gap-2">
    <SortableRows items={items} onChange={onChange}>
      {(item, index, handle) => (
        <Row
          handle={handle}
          icon={item.icon}
          iconLabel="Link icon"
          onIcon={(icon) =>
            onChange(
              items.map((row, i) => (i === index ? { ...row, icon } : row)),
            )
          }
          onRemove={() => onChange(items.filter((_, i) => i !== index))}
          removeLabel="Remove link"
        >
          <input
            className={fieldClass}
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
            className={`${fieldClass} text-xs text-base-content/70`}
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
        </Row>
      )}
    </SortableRows>
    {items.length < max && (
      <AddRow
        onClick={() =>
          onChange([...items, { icon: 'link', label: '', url: '' }])
        }
      >
        Add link
      </AddRow>
    )}
  </div>
);

/** Rows of icon, name, address and style for the buttons card. */
export const ButtonRows = ({
  items,
  max,
  onChange,
}: {
  items: ReadmeButtonItem[];
  max: number;
  onChange: (items: ReadmeButtonItem[]) => void;
}) => (
  <div className="grid gap-2">
    <SortableRows items={items} onChange={onChange}>
      {(item, index, handle) => (
        <Row
          handle={handle}
          icon={item.icon}
          iconLabel="Button icon"
          onIcon={(icon) =>
            onChange(
              items.map((row, i) => (i === index ? { ...row, icon } : row)),
            )
          }
          onRemove={() => onChange(items.filter((_, i) => i !== index))}
          removeLabel="Remove button"
        >
          <div className="flex gap-1.5">
            <input
              className={fieldClass}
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
            <div className="flex flex-shrink-0 gap-1 rounded-full bg-field p-0.5">
              {(['filled', 'tonal'] as const).map((style) => (
                <button
                  key={style}
                  type="button"
                  aria-pressed={item.style === style}
                  onClick={() =>
                    onChange(
                      items.map((row, i) =>
                        i === index ? { ...row, style } : row,
                      ),
                    )
                  }
                  className={`rounded-full px-2.5 py-1 text-[11px] capitalize transition-colors ${
                    item.style === style
                      ? 'bg-primary font-medium text-primary-content'
                      : 'text-base-content/50 hover:text-base-content'
                  }`}
                >
                  {style}
                </button>
              ))}
            </div>
          </div>
          <input
            className={`${fieldClass} text-xs text-base-content/70`}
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
        </Row>
      )}
    </SortableRows>
    {items.length < max && (
      <AddRow
        onClick={() =>
          onChange([
            ...items,
            { icon: 'link', label: '', url: '', style: 'filled' },
          ])
        }
      >
        Add button
      </AddRow>
    )}
  </div>
);
