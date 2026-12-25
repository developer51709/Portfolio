import { Fragment, createElement, type CSSProperties, type ReactNode } from 'react';

/**
 * Safe, dependency-free HTML and SVG rendering for repository Markdown
 * previews. It follows GitHub's model: a small allowlist of HTML/SVG elements
 * and attributes is kept, scripts and event handlers are removed, and links
 * and images are resolved relative to the repository file.
 */

export interface HtmlTagToken {
  name: string;
  closing: boolean;
  selfClosing: boolean;
  attrs: Record<string, string>;
  end: number;
}

export interface PreviewResolvers {
  /** Resolve images, video and other asset URLs. */
  asset: (url: string) => string;
  /** Resolve navigation links. */
  link: (url: string) => string;
}

export const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

export const DANGEROUS_HTML_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'template',
  'noscript',
  'textarea',
  'title',
  'xmp',
  'noembed',
  'noframes',
  'plaintext',
  'applet',
  'frame',
  'frameset',
]);

const ALLOWED_HTML_TAGS = new Set([
  'a',
  'abbr',
  'audio',
  'b',
  'bdi',
  'bdo',
  'blockquote',
  'br',
  'caption',
  'center',
  'cite',
  'code',
  'col',
  'colgroup',
  'dd',
  'del',
  'details',
  'dfn',
  'div',
  'dl',
  'dt',
  'em',
  'figcaption',
  'figure',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'input',
  'ins',
  'kbd',
  'li',
  'mark',
  'ol',
  'p',
  'picture',
  'pre',
  'q',
  'rp',
  'rt',
  'ruby',
  's',
  'samp',
  'small',
  'source',
  'span',
  'strike',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'time',
  'tr',
  'u',
  'ul',
  'var',
  'video',
  'wbr',
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  laquo: '\u00ab',
  raquo: '\u00bb',
  times: '\u00d7',
  check: '\u2713',
  larr: '\u2190',
  rarr: '\u2192',
  uarr: '\u2191',
  darr: '\u2193',
};

export function decodeEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi,
    (match, code: string) => {
      if (code.startsWith('#')) {
        const number =
          code[1]?.toLowerCase() === 'x'
            ? Number.parseInt(code.slice(2), 16)
            : Number.parseInt(code.slice(1), 10);
        return Number.isFinite(number) && number > 0 && number <= 0x10ffff
          ? String.fromCodePoint(number)
          : match;
      }
      return NAMED_ENTITIES[code.toLowerCase()] ?? match;
    },
  );
}

/** Parse one start/end tag at `start`. Returns null when the text is not a tag. */
export function parseHtmlTagAt(
  text: string,
  start: number,
): HtmlTagToken | null {
  if (text[start] !== '<') return null;
  let index = start + 1;
  let closing = false;
  if (text[index] === '/') {
    closing = true;
    index += 1;
  }
  if (!/[A-Za-z]/.test(text[index] ?? '')) return null;
  const nameStart = index;
  while (index < text.length && /[A-Za-z0-9-]/.test(text[index] ?? '')) {
    index += 1;
  }
  const name = text.slice(nameStart, index).toLowerCase();
  if (index < text.length && !/[\s/>]/.test(text[index] ?? '')) return null;

  if (closing) {
    while (index < text.length && /\s/.test(text[index] ?? '')) index += 1;
    if (text[index] !== '>') return null;
    return {
      name,
      closing: true,
      selfClosing: false,
      attrs: {},
      end: index + 1,
    };
  }

  const attrs: Record<string, string> = {};
  let selfClosing = false;
  while (index < text.length) {
    while (index < text.length && /\s/.test(text[index] ?? '')) index += 1;
    const char = text[index];
    if (char === '>') {
      return { name, closing: false, selfClosing, attrs, end: index + 1 };
    }
    if (char === '/' && text[index + 1] === '>') {
      return { name, closing: false, selfClosing: true, attrs, end: index + 2 };
    }
    const attrStart = index;
    while (
      index < text.length &&
      !/[\s=/>]/.test(text[index] ?? '')
    ) {
      index += 1;
    }
    if (index === attrStart) {
      index += 1;
      continue;
    }
    const attrName = text.slice(attrStart, index).toLowerCase();
    while (index < text.length && /\s/.test(text[index] ?? '')) index += 1;
    let value = '';
    if (text[index] === '=') {
      index += 1;
      while (index < text.length && /\s/.test(text[index] ?? '')) index += 1;
      const quote = text[index];
      if (quote === '"' || quote === "'") {
        index += 1;
        const endQuote = text.indexOf(quote, index);
        if (endQuote < 0) return null;
        value = text.slice(index, endQuote);
        index = endQuote + 1;
      } else {
        const valueStart = index;
        while (index < text.length && !/[\s>]/.test(text[index] ?? '')) {
          index += 1;
        }
        value = text.slice(valueStart, index);
        if (value.endsWith('/') && text[index] === '>') {
          value = value.slice(0, -1);
          selfClosing = true;
        }
      }
    }
    attrs[attrName] = decodeEntities(value);
  }
  return null;
}

/** Find the closing tag for an element opened at `from`, accounting for nesting. */
export function findClosingTag(
  text: string,
  name: string,
  from: number,
): { start: number; end: number } | null {
  let depth = 1;
  let index = from;
  while (index < text.length) {
    if (text[index] === '`') {
      const endTick = text.indexOf('`', index + 1);
      if (endTick > index) {
        index = endTick + 1;
        continue;
      }
    }
    if (text[index] !== '<') {
      index += 1;
      continue;
    }
    if (text.startsWith('<!--', index)) {
      const endComment = text.indexOf('-->', index + 4);
      index = endComment < 0 ? text.length : endComment + 3;
      continue;
    }
    const tag = parseHtmlTagAt(text, index);
    if (!tag) {
      index += 1;
      continue;
    }
    if (tag.name === name) {
      if (tag.closing) {
        depth -= 1;
        if (depth === 0) return { start: index, end: tag.end };
      } else if (!tag.selfClosing && !VOID_HTML_TAGS.has(tag.name)) {
        depth += 1;
      }
    }
    index = tag.end;
  }
  return null;
}

/** Scan a line for a matching close while tracking nested same-name tags. */
export function scanHtmlDepth(
  text: string,
  name: string,
  startDepth: number,
): { depth: number; closeStart: number; closeEnd: number } {
  let depth = startDepth;
  let index = 0;
  while (index < text.length) {
    if (text[index] === '`') {
      const endTick = text.indexOf('`', index + 1);
      if (endTick > index) {
        index = endTick + 1;
        continue;
      }
    }
    const lt = text.indexOf('<', index);
    if (lt < 0) break;
    if (text.startsWith('<!--', lt)) {
      const endComment = text.indexOf('-->', lt + 4);
      index = endComment < 0 ? text.length : endComment + 3;
      continue;
    }
    const tag = parseHtmlTagAt(text, lt);
    if (!tag) {
      index = lt + 1;
      continue;
    }
    if (tag.name === name) {
      if (tag.closing) {
        depth -= 1;
        if (depth <= 0) {
          return { depth: 0, closeStart: lt, closeEnd: tag.end };
        }
      } else if (!tag.selfClosing && !VOID_HTML_TAGS.has(tag.name)) {
        depth += 1;
      }
    }
    index = tag.end;
  }
  return { depth, closeStart: -1, closeEnd: -1 };
}

const safeUrl = (
  raw: string,
  image: boolean,
  resolveUrl: (url: string) => string,
): string | null => {
  const value = raw.trim();
  if (!value) return '';
  if (value.startsWith('#')) return value;
  const lower = value.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return null;
  }
  if (lower.startsWith('data:')) {
    if (
      !image ||
      !/^data:image\/(?:png|jpe?g|gif|webp|avif);/i.test(value)
    ) {
      return null;
    }
    return value;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^https?:|^mailto:/i.test(value)) {
    return null;
  }
  return resolveUrl(value);
};

const safeSrcset = (
  raw: string,
  resolveUrl: (url: string) => string,
): string => {
  const candidates: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const pieces = trimmed.split(/\s+/);
    const url = pieces.shift() ?? '';
    const safe = safeUrl(url, true, resolveUrl);
    if (safe === null || !safe) continue;
    candidates.push([safe, ...pieces].join(' '));
  }
  return candidates.join(', ');
};

const DIMENSION = /^(?:\d+(?:\.\d+)?(?:%|px|em|rem|vw|vh)?|auto)$/i;

const ALIGNABLE = new Set([
  'caption',
  'center',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'table',
  'td',
  'th',
  'tr',
]);

/** Create a React element for one allowed HTML tag. */
export function renderHtmlElement(
  token: HtmlTagToken,
  children: ReactNode[],
  resolve: PreviewResolvers,
  key: string,
): ReactNode {
  const name = token.name;
  if (DANGEROUS_HTML_TAGS.has(name)) return null;
  if (name === 'input') {
    if ((token.attrs.type ?? '').toLowerCase() !== 'checkbox') return null;
    return createElement('input', {
      key,
      type: 'checkbox',
      checked: 'checked' in token.attrs,
      readOnly: true,
      disabled: true,
      'aria-label': 'checked' in token.attrs ? 'Done' : 'Not done',
    });
  }
  if (!ALLOWED_HTML_TAGS.has(name)) {
    if (VOID_HTML_TAGS.has(name) || children.length === 0) return null;
    return createElement(Fragment, { key }, ...children);
  }

  const props: Record<string, unknown> = { key };
  const style: CSSProperties = {};
  for (const [attr, value] of Object.entries(token.attrs)) {
    if (attr.startsWith('on')) continue;
    if (
      attr === 'style' ||
      attr === 'class' ||
      attr === 'id' ||
      attr === 'name' ||
      attr.startsWith('data-')
    ) {
      continue;
    }
    if (attr.startsWith('aria-')) {
      props[attr] = value;
      continue;
    }
    switch (attr) {
      case 'align': {
        if (!ALIGNABLE.has(name)) break;
        const align = value.trim().toLowerCase();
        if (
          align === 'center' ||
          align === 'left' ||
          align === 'right' ||
          align === 'justify'
        ) {
          style.textAlign = align;
        }
        break;
      }
      case 'src': {
        if (name === 'img' || name === 'source' || name === 'video' || name === 'audio') {
          const safe = safeUrl(value, true, resolve.asset);
          if (safe !== null) props.src = safe;
        }
        break;
      }
      case 'href': {
        if (name === 'a') {
          const safe = safeUrl(value, false, resolve.link);
          if (safe !== null) props.href = safe;
        }
        break;
      }
      case 'srcset': {
        if (name === 'img' || name === 'source') {
          const safe = safeSrcset(value, resolve.asset);
          if (safe) props.srcSet = safe;
        }
        break;
      }
      case 'poster': {
        if (name === 'video') {
          const safe = safeUrl(value, true, resolve.asset);
          if (safe !== null) props.poster = safe;
        }
        break;
      }
      case 'width':
      case 'height': {
        const trimmed = value.trim();
        if (DIMENSION.test(trimmed)) props[attr] = trimmed;
        break;
      }
      case 'alt':
      case 'title':
        props[attr] = value;
        break;
      case 'colspan':
      case 'rowspan': {
        const number = Number.parseInt(value, 10);
        if (Number.isFinite(number) && number > 0) {
          props[attr === 'colspan' ? 'colSpan' : 'rowSpan'] = number;
        }
        break;
      }
      case 'open': {
        if (name === 'details') props.open = true;
        break;
      }
      case 'start': {
        if (name === 'ol') {
          const number = Number.parseInt(value, 10);
          if (Number.isFinite(number)) props.start = number;
        }
        break;
      }
      case 'reversed': {
        if (name === 'ol') props.reversed = true;
        break;
      }
      case 'type': {
        if (name === 'ol' || name === 'source' || name === 'video' || name === 'audio') {
          props.type = value;
        }
        break;
      }
      case 'controls': {
        if (name === 'video' || name === 'audio') props.controls = true;
        break;
      }
      case 'muted': {
        if (name === 'video' || name === 'audio') props.muted = true;
        break;
      }
      case 'loop': {
        if (name === 'video' || name === 'audio') props.loop = true;
        break;
      }
      case 'loading': {
        if (name === 'img') {
          props.loading = value.trim().toLowerCase() === 'eager' ? 'eager' : 'lazy';
        }
        break;
      }
      case 'decoding': {
        if (name === 'img') props.decoding = 'async';
        break;
      }
      case 'dir':
      case 'lang':
        props[attr] = value;
        break;
      case 'datetime': {
        if (name === 'time') props.dateTime = value;
        break;
      }
      default:
        break;
    }
  }

  if (name === 'a') {
    const href = props.href;
    if (typeof href !== 'string' || !href) {
      if (children.length === 0) return null;
      return createElement(Fragment, { key }, ...children);
    }
    if (!href.startsWith('#') && !href.startsWith('/')) {
      props.target = '_blank';
      props.rel = 'noopener noreferrer';
    }
    props.className = 'git-md-link';
  }

  if (name === 'img' && !props.src) return null;

  if (Object.keys(style).length > 0) props.style = style;

  if (name === 'center') {
    return createElement(
      'div',
      {
        key,
        style: { textAlign: 'center', ...style },
      },
      ...children,
    );
  }
  if (name === 'strike') {
    return createElement('s', props, ...children);
  }
  if (VOID_HTML_TAGS.has(name)) {
    return createElement(name, props);
  }
  return createElement(name, props, ...children);
}

const SVG_TAGS: Record<string, string> = {
  svg: 'svg',
  g: 'g',
  path: 'path',
  circle: 'circle',
  ellipse: 'ellipse',
  line: 'line',
  polyline: 'polyline',
  polygon: 'polygon',
  rect: 'rect',
  defs: 'defs',
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  stop: 'stop',
  clippath: 'clipPath',
  mask: 'mask',
  symbol: 'symbol',
  use: 'use',
  text: 'text',
  tspan: 'tspan',
  textpath: 'textPath',
  title: 'title',
  desc: 'desc',
  marker: 'marker',
  pattern: 'pattern',
  filter: 'filter',
  fegaussianblur: 'feGaussianBlur',
  feoffset: 'feOffset',
  feblend: 'feBlend',
  fecolormatrix: 'feColorMatrix',
  fecomponenttransfer: 'feComponentTransfer',
  fecomposite: 'feComposite',
  feflood: 'feFlood',
  femerge: 'feMerge',
  femergenode: 'feMergeNode',
  fedropshadow: 'feDropShadow',
  femorphology: 'feMorphology',
  feconvolvematrix: 'feConvolveMatrix',
  feturbulence: 'feTurbulence',
  fedisplacementmap: 'feDisplacementMap',
  felighting: 'feLighting',
  fedistantlight: 'feDistantLight',
  fepointlight: 'fePointLight',
  fespotlight: 'feSpotLight',
  fefunca: 'feFuncA',
  fefuncr: 'feFuncR',
  fefuncg: 'feFuncG',
  fefuncb: 'feFuncB',
  image: 'image',
  a: 'a',
  switch: 'switch',
};

const SVG_ATTR_CASE: Record<string, string> = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  spreadmethod: 'spreadMethod',
  clippathunits: 'clipPathUnits',
  maskunits: 'maskUnits',
  maskcontentunits: 'maskContentUnits',
  patternunits: 'patternUnits',
  patterncontentunits: 'patternContentUnits',
  patterntransform: 'patternTransform',
  markerwidth: 'markerWidth',
  markerheight: 'markerHeight',
  markerunits: 'markerUnits',
  refx: 'refX',
  refy: 'refY',
  textlength: 'textLength',
  lengthadjust: 'lengthAdjust',
  startoffset: 'startOffset',
  stddeviation: 'stdDeviation',
  basefrequency: 'baseFrequency',
  numoctaves: 'numOctaves',
  stitchtiles: 'stitchTiles',
  tablevalues: 'tableValues',
  xchannelselector: 'xChannelSelector',
  ychannelselector: 'yChannelSelector',
  targetx: 'targetX',
  targety: 'targetY',
  kernelmatrix: 'kernelMatrix',
  kernelunitlength: 'kernelUnitLength',
  preservealpha: 'preserveAlpha',
  specularconstant: 'specularConstant',
  specularexponent: 'specularExponent',
  surfacescale: 'surfaceScale',
  diffuseconstant: 'diffuseConstant',
  pointsatx: 'pointsAtX',
  pointsaty: 'pointsAtY',
  pointsatz: 'pointsAtZ',
  limitingconeangle: 'limitingConeAngle',
};

const SVG_STYLE_PROPS = new Set([
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'opacity',
  'stop-color',
  'stop-opacity',
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
  'display',
  'visibility',
]);

const cssPropertyName = (prop: string): string =>
  prop.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

const rewriteLocalUrl = (value: string, idPrefix: string): string | null => {
  if (/javascript:|vbscript:|expression\s*\(|@import|behavior:|-moz-binding/i.test(value)) {
    return null;
  }
  if (!/url\s*\(/i.test(value)) return value;
  const rewritten = value.replace(
    /url\(\s*['"]?#([^)'"]+)['"]?\s*\)/g,
    (_, id: string) => `url(#${idPrefix}${id})`,
  );
  if (/url\s*\(/i.test(rewritten.replace(/url\(#[^)]+\)/g, ''))) return null;
  return rewritten;
};

const parseSvgStyle = (
  value: string,
  idPrefix: string,
): CSSProperties | null => {
  const style: Record<string, string> = {};
  for (const declaration of value.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const prop = declaration.slice(0, colon).trim().toLowerCase();
    const rawValue = declaration.slice(colon + 1).trim();
    if (!SVG_STYLE_PROPS.has(prop) || !rawValue) continue;
    const safeValue = rewriteLocalUrl(rawValue, idPrefix);
    if (safeValue === null) continue;
    style[cssPropertyName(prop)] = safeValue;
  }
  return Object.keys(style).length > 0 ? style : null;
};

function convertSvgNode(
  node: Node,
  resolve: PreviewResolvers,
  key: string,
  idPrefix: string,
  depth: number,
): ReactNode {
  if (depth > 60) return null;
  if (node.nodeType === 3) return node.nodeValue ?? '';
  if (node.nodeType !== 1) return null;
  const element = node as Element;
  const lower = element.localName.toLowerCase();
  if (lower === 'script' || lower === 'style' || lower === 'foreignobject') {
    return null;
  }
  const tagName = SVG_TAGS[lower];
  const children = Array.from(element.childNodes).map((child, index) =>
    convertSvgNode(child, resolve, `${key}-${index}`, idPrefix, depth + 1),
  );
  if (!tagName) {
    if (children.length === 0) return null;
    return createElement(Fragment, { key }, ...children);
  }

  const props: Record<string, unknown> = { key };
  for (const attr of Array.from(element.attributes)) {
    const rawName = attr.name.toLowerCase();
    const value = attr.value;
    if (
      rawName.startsWith('on') ||
      rawName === 'class' ||
      rawName === 'xmlns' ||
      rawName.startsWith('xmlns:') ||
      rawName === 'xml:space' ||
      rawName === 'tabindex' ||
      rawName === 'focusable'
    ) {
      continue;
    }
    if (rawName === 'id') {
      props.id = `${idPrefix}${value.replace(/[^A-Za-z0-9_-]/g, '')}`;
      continue;
    }
    if (rawName === 'style') {
      const style = parseSvgStyle(value, idPrefix);
      if (style) props.style = style;
      continue;
    }
    if (rawName === 'href' || rawName === 'xlink:href') {
      if (tagName === 'a') {
        const safe = safeUrl(value, false, resolve.link);
        if (safe === null || !safe) continue;
        if (safe.startsWith('#')) {
          props.href = `#${idPrefix}${safe.slice(1)}`;
        } else {
          props.href = safe;
          if (!safe.startsWith('/')) {
            props.target = '_blank';
            props.rel = 'noopener noreferrer';
          }
        }
      } else if (tagName === 'image') {
        const safe = safeUrl(value, true, resolve.asset);
        if (safe !== null && safe) props.href = safe;
      } else if (value.trim().startsWith('#')) {
        props.href = `#${idPrefix}${value.trim().slice(1)}`;
      }
      continue;
    }
    const rewritten = rewriteLocalUrl(value, idPrefix);
    if (rewritten === null) continue;
    const attrName =
      rawName.startsWith('aria-') || rawName.startsWith('data-')
        ? rawName
        : (SVG_ATTR_CASE[rawName] ?? cssPropertyName(rawName));
    props[attrName] = rewritten;
  }
  return createElement(tagName, props, ...children);
}

/** Render inline or block SVG markup through a DOM parser and allowlist. */
export function renderRawSvg(
  markup: string,
  resolve: PreviewResolvers,
  key: string,
): ReactNode {
  if (typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(markup, 'text/html');
  const root = doc.body.querySelector('svg');
  if (!root) return null;
  const idPrefix = `git-md-${key.replace(/[^A-Za-z0-9_-]/g, '')}-`;
  return convertSvgNode(root, resolve, key, idPrefix, 0);
}
