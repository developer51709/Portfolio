/**
 * Element-specific rows for the site's context menu.
 *
 * The menu is mounted once above every page, so it cannot reach into the state
 * of the components it is opened on. A component that owns elements with
 * actions of their own registers a resolver: when the menu opens it asks each
 * registered resolver what the pressed element offers, and draws those rows
 * above the page-wide ones.
 *
 * A resolver answers null for everything it does not own, so any number of
 * them can be active at once.
 */

/** One row contributed by a page, drawn like the menu's own rows. */
export type ContextMenuExtra = {
  /** Unique across the whole menu: it also becomes the row's element id. */
  key: string;
  label: string;
  /** A name from the menu's icon map. */
  icon?: string;
  /** Draw a hairline above this row. */
  divider?: boolean;
  disabled?: boolean;
  danger?: boolean;
  action: () => void;
};

type Resolver = (target: Element) => ContextMenuExtra[] | null;

export type ContextMenuNoticeTone = 'success' | 'error';

export interface ContextMenuNotice {
  text: string;
  tone: ContextMenuNoticeTone;
}

const resolvers = new Set<Resolver>();
const NOTICE_EVENT = 'context-menu:notice';

/** Teach the context menu about an element; call the result on unmount. */
export function registerContextMenuExtras(resolver: Resolver) {
  resolvers.add(resolver);
  return () => {
    resolvers.delete(resolver);
  };
}

/** Every registered page's rows for the element that was pressed. */
export function contextMenuExtras(target: Element | null): ContextMenuExtra[] {
  if (!target) return [];
  const extras: ContextMenuExtra[] = [];
  for (const resolver of resolvers) {
    const rows = resolver(target);
    if (rows?.length) extras.push(...rows);
  }
  return extras;
}

/** Show a short status message from the menu, on pages with or without a toast. */
export function notifyContextMenu(
  text: string,
  tone: ContextMenuNoticeTone = 'success',
): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<ContextMenuNotice>(NOTICE_EVENT, {
      detail: { text, tone },
    }),
  );
}

/** Listen for menu status messages. Returns the unsubscribe function. */
export function onContextMenuNotice(
  listener: (notice: ContextMenuNotice) => void,
): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<ContextMenuNotice>).detail;
    if (detail?.text) listener(detail);
  };
  window.addEventListener(NOTICE_EVENT, handler);
  return () => window.removeEventListener(NOTICE_EVENT, handler);
}

/** Copy text, with a fallback for browsers without the async clipboard. */
export async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '-9999px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) throw new Error('Copy failed');
}

/** Copy text and report the result through the context menu's toast. */
export async function copyWithNotice(
  text: string,
  successMessage: string,
): Promise<void> {
  try {
    await copyToClipboard(text);
    notifyContextMenu(successMessage);
  } catch {
    notifyContextMenu('Could not copy to the clipboard.', 'error');
  }
}
