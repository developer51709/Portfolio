import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  FaArrowLeft,
  FaCheck,
  FaCode,
  FaCopy,
  FaDiscord,
  FaDownload,
  FaEnvelope,
  FaEnvelopeOpen,
  FaExternalLinkAlt,
  FaEye,
  FaFile,
  FaFolder,
  FaFolderOpen,
  FaImage,
  FaKey,
  FaLink,
  FaPen,
  FaPlus,
  FaReply,
  FaSave,
  FaSyncAlt,
  FaTerminal,
  FaTimes,
  FaTrash,
} from 'react-icons/fa';
import {
  contextMenuExtras,
  copyWithNotice,
  onContextMenuNotice,
  type ContextMenuExtra,
  type ContextMenuNotice,
} from '../../utils/contextMenu';

/**
 * The site's own context menu: right-click on a desktop, long press on a phone.
 *
 * The browser's menu knows nothing about the site. This menu offers what was
 * actually pressed — selected text, a link, an image — plus the page actions
 * every screen can use. Pages add their own rows through
 * `registerContextMenuExtras`, so the Git and mail pages get file and
 * conversation actions without the menu knowing about them.
 *
 * Form fields keep the browser's menu: paste, spell-check and autofill have no
 * replacement here. Everywhere else the device's own menu is kept away, and
 * elements marked `.context-no-select` stop the text from being selected during
 * a long press.
 */

/** How long a finger rests before the menu opens on a touch screen. */
const LONG_PRESS_MS = 480;

/** Travel that turns a long press into a scroll instead. */
const MOVE_TOLERANCE = 12;

/** Room kept between the menu and the edge of the window. */
const EDGE = 12;

const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  back: FaArrowLeft,
  check: FaCheck,
  clipboard: FaCopy,
  code: FaCode,
  copy: FaCopy,
  discord: FaDiscord,
  download: FaDownload,
  edit: FaPen,
  external: FaExternalLinkAlt,
  eye: FaEye,
  file: FaFile,
  folder: FaFolder,
  folderOpen: FaFolderOpen,
  image: FaImage,
  key: FaKey,
  link: FaLink,
  mail: FaEnvelope,
  mailOpen: FaEnvelopeOpen,
  plus: FaPlus,
  reply: FaReply,
  save: FaSave,
  terminal: FaTerminal,
  refresh: FaSyncAlt,
  trash: FaTrash,
  cancel: FaTimes,
};

type MenuItem = ContextMenuExtra;

/** The sign-in link for a Discord client with its own login session. */
function discordLoginPath(path: string, client: 'canary' | 'ptb'): string {
  const url = new URL(path, window.location.origin);
  url.searchParams.set('client', client);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Where the menu belongs, in page coordinates, so it scrolls with the page. */
type OpenMenu = {
  x: number;
  y: number;
  items: MenuItem[];
  /** `y` is the menu's bottom edge: it opens upwards, out of the selection. */
  above?: boolean;
};

/** The text the press landed on, or empty when it landed away from it. */
function selectionAt(element: Element | null): string {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return '';
  const text = selection.toString().trim();
  if (!text) return '';
  if (!element) return text;
  for (let index = 0; index < selection.rangeCount; index += 1) {
    if (selection.getRangeAt(index).intersectsNode(element)) return text;
  }
  return '';
}

/** Whether the event came from inside the menu itself. */
function inside(
  target: EventTarget | null,
  container: HTMLElement | null,
): boolean {
  return Boolean(
    container && target instanceof Node && container.contains(target),
  );
}

/** Fields keep the browser's menu; everything else gets ours. */
function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(
      target.closest(
        "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
      ),
    )
  );
}

/** Whether the press landed on something that owns its long press. */
function stopsSelection(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !isEditable(target) &&
    Boolean(target.closest('.context-no-select'))
  );
}

/** Where the highlighted words are on screen, for a menu beside the text. */
function selectionAnchor(): { x: number; y: number } | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  const rects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 0 || rect.height > 0,
  );
  const first = rects[0] ?? range.getBoundingClientRect();
  if (!first || (!first.width && !first.height)) return null;
  return { x: first.left, y: first.top - 6 };
}

function MenuIcon({ name }: { name?: string }) {
  if (!name) return <span className="context-menu-icon-space" />;
  const Icon = ICONS[name] ?? FaCopy;
  return <Icon className="context-menu-icon" />;
}

export function ContextMenuHost() {
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    origin: string;
  } | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const [notice, setNotice] = useState<ContextMenuNotice | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const idPrefix = useId();
  const previousFocus = useRef<Element | null>(null);
  const noticeTimer = useRef<number | undefined>(undefined);

  const copy = useCallback((text: string) => {
    void copyWithNotice(text, 'Copied to clipboard');
  }, []);

  useEffect(
    () =>
      onContextMenuNotice((next) => {
        setNotice(next);
        if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
        noticeTimer.current = window.setTimeout(() => setNotice(null), 2600);
      }),
    [],
  );

  useEffect(
    () => () => {
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    },
    [],
  );

  /** Open at viewport x/y, or above the selected words on a touch screen. */
  const openAt = useCallback(
    (x: number, y: number, target: EventTarget | null, fromTouch = false) => {
      const element = target instanceof Element ? target : null;
      const link = element?.closest<HTMLAnchorElement>('a[href]');
      const image = element?.closest<HTMLImageElement>('img[src]');
      const selection = selectionAt(element);
      const signInPath =
        element?.closest<HTMLElement>('[data-discord-login]')?.dataset
          .discordLogin;
      const items: MenuItem[] = [];
      if (signInPath) {
        items.push(
          {
            key: 'discord-login-canary',
            label: 'Sign in with Discord Canary',
            icon: 'discord',
            action: () => {
              window.location.href = discordLoginPath(signInPath, 'canary');
            },
          },
          {
            key: 'discord-login-ptb',
            label: 'Sign in with Discord PTB',
            icon: 'discord',
            action: () => {
              window.location.href = discordLoginPath(signInPath, 'ptb');
            },
          },
        );
      }
      items.push(...contextMenuExtras(element));

      if (selection) {
        items.push({
          key: 'copy-selection',
          label: 'Copy',
          icon: 'copy',
          action: () =>
            copy(window.getSelection()?.toString().trim() || selection),
        });
      }
      if (image) {
        const source = image.currentSrc || image.src;
        items.push(
          {
            key: 'copy-image',
            label: 'Copy image link',
            icon: 'image',
            action: () => copy(source),
          },
          {
            key: 'open-image',
            label: 'Open image in new tab',
            icon: 'external',
            action: () => window.open(source, '_blank', 'noopener,noreferrer'),
          },
        );
      }
      if (link) {
        const href = link.href;
        items.push(
          {
            key: 'copy-link',
            label: 'Copy link',
            icon: 'link',
            action: () => copy(href),
          },
          {
            key: 'open-link',
            label: 'Open link in new tab',
            icon: 'external',
            action: () => window.open(href, '_blank', 'noopener,noreferrer'),
          },
        );
      }

      items.push(
        {
          key: 'copy-page',
          label: 'Copy page link',
          icon: 'link',
          divider: items.length > 0,
          action: () => copy(window.location.href),
        },
        {
          key: 'back',
          label: 'Back',
          icon: 'back',
          action: () => window.history.back(),
        },
      );

      const anchor = fromTouch && selection ? selectionAnchor() : null;
      previousFocus.current = document.activeElement;
      setMenu({
        x: (anchor?.x ?? x) + window.scrollX,
        y: (anchor?.y ?? y) + window.scrollY,
        above: Boolean(anchor),
        items,
      });
      setPosition(null);
      setHighlighted(0);
    },
    [copy],
  );

  const close = useCallback((restoreFocus = false) => {
    setMenu(null);
    setPosition(null);
    const previous = previousFocus.current;
    if (
      restoreFocus &&
      previous instanceof HTMLElement &&
      previous.isConnected
    ) {
      previous.focus({ preventScroll: true });
    }
  }, []);

  const run = useCallback(
    (item: MenuItem | undefined) => {
      if (!item || item.disabled) return;
      close(true);
      item.action();
    },
    [close],
  );

  // Reachable without a mouse: Shift+F10 and the context-menu key open it on
  // whatever has focus, where the browser's own menu would go.
  useEffect(() => {
    if (menu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'ContextMenu' &&
        !(event.shiftKey && event.key === 'F10')
      ) {
        return;
      }
      const focused = document.activeElement;
      if (!(focused instanceof Element) || isEditable(focused)) return;
      event.preventDefault();
      const rect = focused.getBoundingClientRect();
      openAt(
        rect.left + Math.min(rect.width, 16),
        rect.top + Math.min(rect.height, 20),
        focused,
      );
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menu, openAt]);

  // The gesture: the browser's context menu on a desktop, and a finger that
  // stays still on a touch screen, where iOS has no context-menu event.
  useEffect(() => {
    let pressTimer: number | undefined;
    let pressPoint: { x: number; y: number } | null = null;
    let openedByTouchAt = 0;
    let suppressClickUntil = 0;
    let insideHoldStartedAt = 0;
    let suppressInsideClick = false;

    const cancelPress = () => {
      if (pressTimer !== undefined) window.clearTimeout(pressTimer);
      pressTimer = undefined;
      pressPoint = null;
    };

    const onContextMenu = (event: MouseEvent) => {
      if (inside(event.target, menuRef.current)) {
        event.preventDefault();
        return;
      }
      if (isEditable(event.target)) return;
      event.preventDefault();
      if (Date.now() - openedByTouchAt < 900) {
        cancelPress();
        return;
      }
      cancelPress();
      openAt(event.clientX, event.clientY, event.target);
    };

    const onTouchStart = (event: TouchEvent) => {
      cancelPress();
      suppressInsideClick = false;
      insideHoldStartedAt = 0;
      if (inside(event.target, menuRef.current)) {
        // A new touch on the open menu is a deliberate tap on a row, not the
        // release of the long press that opened it.
        suppressClickUntil = 0;
        insideHoldStartedAt = Date.now();
        return;
      }
      if (event.touches.length !== 1 || isEditable(event.target)) return;
      const touch = event.touches[0];
      if (!touch) return;
      const target = event.target;
      const point = { x: touch.clientX, y: touch.clientY };
      pressPoint = point;
      pressTimer = window.setTimeout(() => {
        pressTimer = undefined;
        pressPoint = null;
        openedByTouchAt = Date.now();
        navigator.vibrate?.(10);
        openAt(point.x, point.y, target, true);
      }, LONG_PRESS_MS);
    };

    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!pressPoint || !touch) return;
      if (
        Math.hypot(touch.clientX - pressPoint.x, touch.clientY - pressPoint.y) >
        MOVE_TOLERANCE
      ) {
        cancelPress();
      }
    };

    const onTouchEnd = () => {
      if (
        insideHoldStartedAt &&
        Date.now() - insideHoldStartedAt >= LONG_PRESS_MS
      ) {
        suppressInsideClick = true;
      }
      insideHoldStartedAt = 0;
      if (openedByTouchAt && Date.now() - openedByTouchAt < 600) {
        suppressClickUntil = Date.now() + 450;
      }
      cancelPress();
    };

    const onClick = (event: MouseEvent) => {
      if (suppressInsideClick && inside(event.target, menuRef.current)) {
        suppressInsideClick = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      suppressInsideClick = false;
      // The lift that ends the opening long press must not press the row that
      // just appeared under the finger, even when that row is ours.
      if (suppressClickUntil && Date.now() < suppressClickUntil) {
        suppressClickUntil = 0;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (inside(event.target, menuRef.current)) suppressClickUntil = 0;
    };

    // A long press on a file or conversation row must not start selecting the
    // text under the finger; fields are exempt so editing still works.
    const onSelectStart = (event: Event) => {
      if (stopsSelection(event.target)) event.preventDefault();
    };

    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchmove', onTouchMove, { passive: true });
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('touchcancel', cancelPress, { passive: true });
    document.addEventListener('selectstart', onSelectStart);
    window.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', cancelPress);
      document.removeEventListener('selectstart', onSelectStart);
      window.removeEventListener('click', onClick, true);
      cancelPress();
    };
  }, [openAt]);

  /** Place the card at the pointer, clamped inside the visible window. */
  const place = useCallback(() => {
    const element = menuRef.current;
    if (!menu || !element) return;
    const size = element.getBoundingClientRect();
    const root = document.documentElement;
    const anchorLeft = menu.x - window.scrollX;
    const anchorTop = menu.y - window.scrollY;
    const wantedTop = menu.above ? anchorTop - size.height : anchorTop;
    const maxLeft = Math.max(EDGE, root.clientWidth - size.width - EDGE);
    const maxTop = Math.max(EDGE, root.clientHeight - size.height - EDGE);
    const left = Math.round(Math.min(Math.max(anchorLeft, EDGE), maxLeft));
    const top = Math.round(Math.min(Math.max(wantedTop, EDGE), maxTop));
    const origin = `${
      anchorLeft > maxLeft ? 'right' : 'left'
    } ${menu.above || wantedTop > maxTop ? 'bottom' : 'top'}`;
    setPosition((current) =>
      current &&
      current.left === left &&
      current.top === top &&
      current.origin === origin
        ? current
        : { left, top, origin },
    );
  }, [menu]);

  useLayoutEffect(() => {
    place();
  }, [place]);

  // Focus the menu once, as soon as it is on screen, so arrow keys and Enter
  // reach it. Scrolling moves the card, not the visitor's attention.
  const focusedFor = useRef<OpenMenu | null>(null);
  useLayoutEffect(() => {
    if (!position || focusedFor.current === menu) return;
    focusedFor.current = menu;
    menuRef.current?.focus({ preventScroll: true });
  }, [position, menu]);

  // A tap elsewhere, Escape or a browser Back dismisses the menu. Scrolling
  // follows the page instead of closing it.
  useEffect(() => {
    if (!menu) return;
    let pressOrigin: { x: number; y: number } | null = null;
    const onPointerDown = (event: PointerEvent) => {
      if (!event.isPrimary || inside(event.target, menuRef.current)) {
        pressOrigin = null;
        return;
      }
      pressOrigin = { x: event.clientX, y: event.clientY };
    };
    const onPointerUp = (event: PointerEvent) => {
      const origin = pressOrigin;
      pressOrigin = null;
      if (
        !origin ||
        !event.isPrimary ||
        inside(event.target, menuRef.current)
      ) {
        return;
      }
      if (
        Math.hypot(event.clientX - origin.x, event.clientY - origin.y) >
        MOVE_TOLERANCE
      ) {
        return;
      }
      close();
    };
    const clearPress = () => {
      pressOrigin = null;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close(true);
    };
    const dismiss = () => close();
    const dismissOnWindowBlur = (event: FocusEvent) => {
      // Moving focus from the menu to one of its rows is not the window
      // losing focus; only close when the whole window is blurred.
      if (event.target === window) dismiss();
    };
    let frame = 0;
    const follow = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        place();
      });
    };
    window.addEventListener('scroll', follow, { passive: true, capture: true });
    window.addEventListener('resize', follow);
    window.addEventListener('popstate', dismiss);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', clearPress, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', dismissOnWindowBlur);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('pointercancel', clearPress, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
      window.removeEventListener('popstate', dismiss);
      window.removeEventListener('blur', dismissOnWindowBlur);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [menu, close, place]);

  // A phone may settle the selection just after the card opens; then the
  // Copy row appears above the words instead of leaving a long drag with
  // nothing to press.
  useEffect(() => {
    if (!menu) return;
    const sync = () => {
      if (menu.items.some((item) => item.key === 'copy-selection')) return;
      const selection = window.getSelection();
      const text = selection?.toString().trim() ?? '';
      if (!selection || !text || selection.rangeCount === 0) return;
      const words = selection.getRangeAt(0).getBoundingClientRect();
      const copyItem: MenuItem = {
        key: 'copy-selection',
        label: 'Copy',
        icon: 'copy',
        action: () => copy(window.getSelection()?.toString().trim() || text),
      };
      setMenu((current) => {
        if (
          !current ||
          current.items.some((item) => item.key === 'copy-selection')
        ) {
          return current;
        }
        const anchored =
          words.width || words.height
            ? {
                x: words.left + window.scrollX,
                y: words.top - 6 + window.scrollY,
                above: true,
              }
            : {};
        return { ...current, ...anchored, items: [copyItem, ...current.items] };
      });
      setHighlighted(0);
    };
    document.addEventListener('selectionchange', sync);
    return () => document.removeEventListener('selectionchange', sync);
  }, [menu, copy]);

  // Keep the highlighted row visible when a tall menu scrolls on a short screen.
  useEffect(() => {
    const element = menuRef.current;
    const row = element?.querySelector<HTMLElement>(
      '.context-menu-item.is-highlighted',
    );
    if (!element || !row || element.scrollHeight <= element.clientHeight) {
      return;
    }
    if (row.offsetTop < element.scrollTop) element.scrollTop = row.offsetTop;
    else if (
      row.offsetTop + row.offsetHeight >
      element.scrollTop + element.clientHeight
    ) {
      element.scrollTop =
        row.offsetTop + row.offsetHeight - element.clientHeight;
    }
  }, [highlighted, menu]);

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!menu) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setHighlighted(
        (current) => (current + step + menu.items.length) % menu.items.length,
      );
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setHighlighted(event.key === 'Home' ? 0 : menu.items.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      run(menu.items[highlighted]);
    } else if (event.key === 'Tab') {
      close(true);
    }
  };

  if (!menu && !notice) return null;

  return (
    <>
      {menu
        ? createPortal(
            <div
              ref={menuRef}
              className="context-menu"
              role="menu"
              aria-label="Page menu"
              aria-activedescendant={
                position
                  ? `${idPrefix}-${menu.items[highlighted]?.key ?? ''}`
                  : undefined
              }
              tabIndex={-1}
              style={
                {
                  left: position?.left ?? menu.x,
                  top: position?.top ?? menu.y,
                  visibility: position ? 'visible' : 'hidden',
                  transformOrigin: position?.origin,
                  '--context-menu-shift': position?.origin.endsWith('bottom')
                    ? '3px'
                    : '-3px',
                } as CSSProperties
              }
              onKeyDown={onMenuKeyDown}
            >
              {menu.items.map((item, index) => (
                <Fragment key={item.key}>
                  {item.divider && (
                    <div className="context-menu-separator" role="separator" />
                  )}
                  <button
                    id={`${idPrefix}-${item.key}`}
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    disabled={item.disabled}
                    className={`context-menu-item${
                      index === highlighted ? ' is-highlighted' : ''
                    }${item.danger ? ' is-danger' : ''}`}
                    onPointerEnter={() => setHighlighted(index)}
                    onClick={() => run(item)}
                  >
                    <MenuIcon name={item.icon} />
                    <span>{item.label}</span>
                  </button>
                </Fragment>
              ))}
            </div>,
            document.body,
          )
        : null}
      {notice
        ? createPortal(
            <div
              role="status"
              className={`context-menu-notice${
                notice.tone === 'error' ? ' is-error' : ''
              }`}
            >
              {notice.text}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
