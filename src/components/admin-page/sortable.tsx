import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { FaGripVertical } from 'react-icons/fa';

export interface DragHandleProps {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  className: string;
  title: string;
  'aria-label': string;
}

const HANDLE_CLASS =
  'flex h-10 w-8 flex-shrink-0 touch-none cursor-grab items-center justify-center rounded-lg text-base-content/30 transition-colors hover:bg-base-content/5 hover:text-base-content/70 active:cursor-grabbing active:text-base-content';

/** The scroll box a drag should push, e.g. the body of the open popup. */
function scrollParent(node: HTMLElement | null): HTMLElement | null {
  let current = node?.parentElement ?? null;
  while (current) {
    const style = getComputedStyle(current);
    const scrolls = /(auto|scroll)/.test(style.overflowY);
    if (scrolls && current.scrollHeight > current.clientHeight + 1) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

/**
 * A list you can reorder by dragging the grip. Pointer events cover mouse,
 * touch and pen. The row under the finger swaps with the next one only when
 * the finger passes its middle, so a drag moves one row at a time, and the
 * popup scrolls by itself near the top or bottom edge.
 */
export const SortableRows = <T,>({
  items,
  onChange,
  children,
  className = 'grid gap-2',
}: {
  items: T[];
  onChange: (items: T[]) => void;
  children: (item: T, index: number, handle: DragHandleProps) => ReactNode;
  className?: string;
}) => {
  const listRef = useRef<HTMLDivElement>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const stopRef = useRef<(() => void) | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);

  useEffect(() => () => stopRef.current?.(), []);

  const move = (from: number, to: number) => {
    const next = [...itemsRef.current];
    const [item] = next.splice(from, 1);
    if (item === undefined) return;
    next.splice(to, 0, item);
    itemsRef.current = next;
    onChange(next);
  };

  const start = (index: number) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    stopRef.current?.();
    // Keep receiving the pointer even when it leaves the handle.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A pointer from an older gesture is already gone; the window listeners
      // still end the drag.
    }

    let current = index;
    let pointerY = event.clientY;
    let frame = 0;
    const list = listRef.current;
    const scroller = scrollParent(list);
    const previousSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    setDragging(current);

    const rows = () =>
      Array.from(list?.querySelectorAll<HTMLElement>('[data-sort-row]') ?? []);

    const step = () => {
      frame = 0;
      const all = rows();
      const row = all[current];
      if (row) {
        const rect = row.getBoundingClientRect();
        if (pointerY > rect.bottom) {
          const next = all[current + 1];
          const box = next?.getBoundingClientRect();
          if (box && pointerY > box.top + box.height / 2) {
            move(current, current + 1);
            current += 1;
            setDragging(current);
          }
        } else if (pointerY < rect.top) {
          const previous = all[current - 1];
          const box = previous?.getBoundingClientRect();
          if (box && pointerY < box.top + box.height / 2) {
            move(current, current - 1);
            current -= 1;
            setDragging(current);
          }
        }
      }

      // Near an edge, scroll the popup a little every frame.
      if (scroller) {
        const box = scroller.getBoundingClientRect();
        if (pointerY < box.top + 56) scroller.scrollTop -= 10;
        else if (pointerY > box.bottom - 56) scroller.scrollTop += 10;
      }

      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);

    const onMove = (moveEvent: PointerEvent) => {
      pointerY = moveEvent.clientY;
    };

    const onEnd = () => {
      cancelAnimationFrame(frame);
      document.body.style.userSelect = previousSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      window.removeEventListener('blur', onEnd);
      setDragging(null);
      stopRef.current = null;
    };

    stopRef.current = onEnd;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    // A drag must not survive the tab losing focus.
    window.addEventListener('blur', onEnd);
  };

  const handle = (index: number): DragHandleProps => ({
    onPointerDown: start(index),
    className: HANDLE_CLASS,
    title: 'Drag to reorder',
    'aria-label': 'Drag to reorder',
  });

  return (
    <div ref={listRef} className={className}>
      {items.map((item, index) => (
        <div
          key={index}
          data-sort-row
          className={`transition-transform duration-150 ease-out ${
            dragging === index
              ? 'relative z-10 scale-[1.02] drop-shadow-xl'
              : dragging === null
                ? ''
                : 'opacity-80'
          }`}
        >
          {children(item, index, handle(index))}
        </div>
      ))}
    </div>
  );
};

/** The grip icon a drag handle shows. */
export const DragGrip = () => <FaGripVertical className="h-4 w-4" />;
