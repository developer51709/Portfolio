import { useRef, useState } from 'react';
import { FaGripVertical } from 'react-icons/fa';
import { Reorder, useDragControls, useReducedMotion } from 'motion/react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';

export interface DragHandleProps {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  className: string;
  title: string;
  'aria-label': string;
}

/**
 * The backgrounds behind a row, nearest first, as stacked gradient layers.
 * A row sits on the popup, or on a group card, or deeper, and each of those
 * paints its own colour. Copying every layer keeps the dragged row the exact
 * shade it had at rest instead of guessing one surface colour.
 */
function backdropLayers(node: HTMLElement | null): string {
  const layers: string[] = [];
  let current = node?.parentElement ?? null;
  while (current && current !== document.body) {
    const paint = getComputedStyle(current).backgroundColor;
    if (
      paint &&
      paint !== 'transparent' &&
      !/rgba?\([^)]*,\s*0\)$/.test(paint)
    ) {
      layers.push(`linear-gradient(${paint}, ${paint})`);
    }
    current = current.parentElement;
  }
  return layers.join(', ');
}

const HANDLE_CLASS =
  'flex h-10 w-8 flex-shrink-0 touch-none cursor-grab items-center justify-center rounded-lg text-base-content/30 transition-colors hover:bg-base-content/5 hover:text-base-content/70 active:cursor-grabbing active:text-base-content';

/** The spring the Expressive Profile editor uses for its reorder list. */
const SPRING = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 32,
  mass: 0.9,
};

/**
 * A list you can reorder by dragging the grip, built on motion's Reorder.
 *
 * The list animates like the Expressive Profile editor: the row you drag lifts
 * and follows the pointer, and the rows around it spring into their new places
 * while you move, so the order swaps smoothly instead of jumping.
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
  // Stable keys per row, so layout animation follows a row across moves.
  const keys = useRef(new WeakMap<object, string>());
  const keyFor = (item: T, index: number) => {
    if (typeof item !== 'object' || item === null) return String(item);
    const known = keys.current.get(item);
    if (known) return known;
    const next = `${index}-${Math.random().toString(36).slice(2)}`;
    keys.current.set(item, next);
    return next;
  };

  return (
    <Reorder.Group
      as="div"
      axis="y"
      values={items}
      onReorder={onChange}
      className={className}
    >
      {items.map((item, index) => (
        <SortRow key={keyFor(item, index)} item={item} index={index}>
          {children}
        </SortRow>
      ))}
    </Reorder.Group>
  );
};

const SortRow = <T,>({
  item,
  index,
  children,
}: {
  item: T;
  index: number;
  children: (item: T, index: number, handle: DragHandleProps) => ReactNode;
}) => {
  const controls = useDragControls();
  const reduceMotion = useReducedMotion();
  const itemRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [backdrop, setBackdrop] = useState('');

  return (
    <Reorder.Item
      ref={itemRef}
      as="div"
      value={item}
      dragListener={false}
      dragControls={controls}
      dragElastic={0.03}
      dragMomentum={false}
      transition={reduceMotion ? { duration: 0 } : SPRING}
      whileDrag={{ scale: 1.03, zIndex: 20 }}
      className={`relative ${dragging ? 'rounded-[20px]' : ''}`}
      style={dragging ? { backgroundImage: backdrop } : undefined}
      onDragStart={() => {
        document.body.style.userSelect = 'none';
        setBackdrop(backdropLayers(itemRef.current));
        setDragging(true);
      }}
      onDragEnd={() => {
        document.body.style.userSelect = '';
        setDragging(false);
      }}
    >
      {children(item, index, {
        onPointerDown: (event) => controls.start(event),
        className: HANDLE_CLASS,
        title: 'Drag to reorder',
        'aria-label': 'Drag to reorder',
      })}
    </Reorder.Item>
  );
};

/** The grip icon a drag handle shows. */
export const DragGrip = () => <FaGripVertical className="h-4 w-4" />;
