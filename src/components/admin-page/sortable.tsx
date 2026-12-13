import {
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
  'flex h-10 w-8 flex-shrink-0 touch-none cursor-grab items-center justify-center rounded-lg text-base-content/30 transition-colors hover:text-base-content/70 active:cursor-grabbing active:text-base-content';

/**
 * A list you can reorder by dragging the grip. Pointer events cover mouse,
 * touch and pen, so a phone can drag rows as well as move them with a finger.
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
  const [dragging, setDragging] = useState<number | null>(null);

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
    let current = index;
    setDragging(current);

    const rows = () =>
      Array.from(
        listRef.current?.querySelectorAll<HTMLElement>('[data-sort-row]') ?? [],
      );

    const onMove = (moveEvent: PointerEvent) => {
      let target = current;
      rows().forEach((row, rowIndex) => {
        const rect = row.getBoundingClientRect();
        if (moveEvent.clientY >= rect.top && moveEvent.clientY <= rect.bottom) {
          target = rowIndex;
        }
      });
      if (target !== current) {
        move(current, target);
        current = target;
        setDragging(current);
      }
    };

    const onEnd = () => {
      setDragging(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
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
          className={dragging === index ? 'opacity-60' : undefined}
        >
          {children(item, index, handle(index))}
        </div>
      ))}
    </div>
  );
};

/** The grip icon a drag handle shows. */
export const DragGrip = () => <FaGripVertical className="h-4 w-4" />;
