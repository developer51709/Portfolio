import { Fragment, type ReactNode } from 'react';
import DiscordCodeBlock from '../discord-code-block';
import {
  DANGEROUS_HTML_TAGS,
  VOID_HTML_TAGS,
  decodeEntities,
  findClosingTag,
  parseHtmlTagAt,
  renderHtmlElement,
  renderRawSvg,
  scanHtmlDepth,
  type PreviewResolvers,
} from './html-preview';

const INLINE_SPECIAL = /[\\`![\]<*_~]/;
const ESCAPABLE = /^\\([\\`*_{}[\]()#+\-.!~|>])/;

const isUnsafeScheme = (url: string, image: boolean): boolean => {
  const value = url.trim().toLowerCase();
  if (!value) return true;
  if (
    value.startsWith('javascript:') ||
    value.startsWith('vbscript:') ||
    value.startsWith('file:')
  ) {
    return true;
  }
  if (value.startsWith('data:')) {
    return !(image && value.startsWith('data:image/'));
  }
  return false;
};

function renderInline(
  text: string,
  resolveUrl: PreviewResolvers,
  prefix: string,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let index = 0;
  let key = 0;
  const nextKey = () => `${prefix}-${key++}`;

  while (index < text.length) {
    const rest = text.slice(index);
    const escape = ESCAPABLE.exec(rest);
    if (escape) {
      nodes.push(escape[1]);
      index += escape[0].length;
      continue;
    }

    const code = /^`([^`\n]+)`/.exec(rest);
    if (code) {
      nodes.push(
        <code key={nextKey()} className="git-md-inline-code">
          {code[1]}
        </code>,
      );
      index += code[0].length;
      continue;
    }

    if (rest.startsWith('<!--')) {
      const endComment = rest.indexOf('-->', 4);
      index += endComment < 0 ? rest.length : endComment + 3;
      continue;
    }

    if (rest[0] === '<') {
      const tag = parseHtmlTagAt(rest, 0);
      if (tag) {
        if (tag.closing) {
          index += tag.end;
          continue;
        }
        const name = tag.name;
        if (DANGEROUS_HTML_TAGS.has(name)) {
          if (VOID_HTML_TAGS.has(name) || tag.selfClosing) {
            index += tag.end;
            continue;
          }
          const close = findClosingTag(rest, name, tag.end);
          index += close ? close.end : rest.length;
          continue;
        }
        if (name === 'svg' && !tag.selfClosing) {
          const close = findClosingTag(rest, 'svg', tag.end);
          if (close) {
            const node = renderRawSvg(
              rest.slice(0, close.end),
              resolveUrl,
              nextKey(),
            );
            if (node) nodes.push(node);
            index += close.end;
            continue;
          }
        }
        if (VOID_HTML_TAGS.has(name) || tag.selfClosing) {
          const node = renderHtmlElement(tag, [], resolveUrl, nextKey());
          if (node) nodes.push(node);
          index += tag.end;
          continue;
        }
        const close = findClosingTag(rest, name, tag.end);
        if (close) {
          const inner = rest.slice(tag.end, close.start);
          const children =
            name === 'code' ||
            name === 'pre' ||
            name === 'kbd' ||
            name === 'samp'
              ? [decodeEntities(inner)]
              : renderInline(inner, resolveUrl, nextKey());
          const node = renderHtmlElement(tag, children, resolveUrl, nextKey());
          if (node) nodes.push(node);
          index += close.end;
          continue;
        }
        index += tag.end;
        continue;
      }
    }

    const image = /^!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/.exec(rest);
    if (image) {
      const raw = image[2] ?? '';
      if (!isUnsafeScheme(raw, true)) {
        nodes.push(
          <img
            key={nextKey()}
            className="git-md-image"
            src={resolveUrl.asset(raw)}
            alt={image[1] ?? ''}
            loading="lazy"
          />,
        );
      } else {
        nodes.push(image[0]);
      }
      index += image[0].length;
      continue;
    }

    const link = /^\[([^\]]+)\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/.exec(rest);
    if (link) {
      const raw = link[2] ?? '';
      if (!isUnsafeScheme(raw, false)) {
        const href = resolveUrl.link(raw);
        const samePage = href.startsWith('#') || href.startsWith('/');
        nodes.push(
          <a
            key={nextKey()}
            className="git-md-link"
            href={href}
            {...(samePage
              ? {}
              : { target: '_blank', rel: 'noopener noreferrer' })}
          >
            {renderInline(link[1] ?? '', resolveUrl, nextKey())}
          </a>,
        );
      } else {
        nodes.push(link[0]);
      }
      index += link[0].length;
      continue;
    }

    const auto = /^<((?:https?:\/\/|mailto:)[^>\s]+)>/.exec(rest);
    if (auto) {
      const href = auto[1] ?? '';
      nodes.push(
        <a
          key={nextKey()}
          className="git-md-link"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {href}
        </a>,
      );
      index += auto[0].length;
      continue;
    }

    const bare = /^(https?:\/\/[^\s<>()]+)/.exec(rest);
    if (bare) {
      const raw = (bare[1] ?? '').replace(/[.,;:!?]+$/, '');
      nodes.push(
        <a
          key={nextKey()}
          className="git-md-link"
          href={raw}
          target="_blank"
          rel="noopener noreferrer"
        >
          {raw}
        </a>,
      );
      index += raw.length;
      continue;
    }

    const strongMarker = rest.startsWith('**')
      ? '**'
      : rest.startsWith('__')
        ? '__'
        : '';
    if (strongMarker) {
      const end = rest.indexOf(strongMarker, 2);
      if (end > 2 && rest[2] !== ' ' && rest[end - 1] !== ' ') {
        nodes.push(
          <strong key={nextKey()}>
            {renderInline(rest.slice(2, end), resolveUrl, nextKey())}
          </strong>,
        );
        index += end + 2;
        continue;
      }
    }

    if (rest.startsWith('~~')) {
      const end = rest.indexOf('~~', 2);
      if (end > 2 && rest[2] !== ' ' && rest[end - 1] !== ' ') {
        nodes.push(
          <del key={nextKey()}>
            {renderInline(rest.slice(2, end), resolveUrl, nextKey())}
          </del>,
        );
        index += end + 2;
        continue;
      }
    }

    const marker = rest[0] === '*' || rest[0] === '_' ? rest[0] : '';
    if (marker) {
      const boundaryOk =
        marker === '*' || index === 0 || !/\w/.test(text[index - 1] ?? '');
      const end = rest.indexOf(marker, 1);
      if (
        boundaryOk &&
        end > 1 &&
        rest[1] !== ' ' &&
        rest[end - 1] !== ' ' &&
        !rest.slice(1, end).includes('\n')
      ) {
        nodes.push(
          <em key={nextKey()}>
            {renderInline(rest.slice(1, end), resolveUrl, nextKey())}
          </em>,
        );
        index += end + 1;
        continue;
      }
    }

    let end = index + 1;
    while (end < text.length && !INLINE_SPECIAL.test(text[end] ?? '')) {
      end += 1;
    }
    nodes.push(decodeEntities(text.slice(index, end)));
    index = end;
  }
  return nodes;
}

const splitTableRow = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());

const isTableSeparator = (line: string): boolean => {
  const cells = splitTableRow(line);
  return (
    cells.length > 0 &&
    cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')))
  );
};

const isBlockStart = (line: string): boolean =>
  /^\s*$/.test(line) ||
  /^\s*```/.test(line) ||
  /^#{1,6}\s/.test(line) ||
  /^\s*>/.test(line) ||
  /^\s*(?:[-*+]|\d+[.)])\s+/.test(line) ||
  /^\s*(?:[-*_]\s*){3,}$/.test(line);

const startsHtmlBlock = (line: string): boolean => {
  const trimmed = line.trimStart();
  if (!trimmed.startsWith('<')) return false;
  if (trimmed.startsWith('<!--')) return true;
  return parseHtmlTagAt(line, line.length - trimmed.length) !== null;
};

const headingSlug = (text: string): string =>
  text
    .replace(/<[^>]*>/g, '')
    .replace(/[`*_~[\]()]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-') || 'section';

function renderBlocks(
  source: string,
  resolveUrl: PreviewResolvers,
  prefix: string,
): ReactNode[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let index = 0;
  let blockKey = 0;
  const headingIds = new Map<string, number>();

  while (index < lines.length) {
    const line = lines[index] ?? '';

    if (/^\s*$/.test(line)) {
      index += 1;
      continue;
    }

    if (/^\s*<!--/.test(line)) {
      let searchFrom = line.indexOf('<!--') + 4;
      while (index < lines.length) {
        const endComment = (lines[index] ?? '').indexOf('-->', searchFrom);
        searchFrom = 0;
        index += 1;
        if (endComment >= 0) break;
      }
      continue;
    }

    if (/^\s*```/.test(line)) {
      const language = line.trim().slice(3).trim().split(/\s+/)[0] ?? '';
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index] ?? '')) {
        codeLines.push(lines[index++] ?? '');
      }
      if (index < lines.length) index += 1;
      blocks.push(
        <DiscordCodeBlock
          key={`${prefix}-block-${blockKey++}`}
          code={codeLines.join('\n')}
          language={language}
        />,
      );
      continue;
    }

    const trimmedStart = line.trimStart();
    if (trimmedStart.startsWith('<')) {
      const offset = line.length - trimmedStart.length;
      const htmlTag = parseHtmlTagAt(line, offset);
      if (htmlTag) {
        const name = htmlTag.name;
        if (htmlTag.closing) {
          index += 1;
          continue;
        }
        const key = `${prefix}-html-${blockKey++}`;
        const rest = line.slice(htmlTag.end);

        if (VOID_HTML_TAGS.has(name) || htmlTag.selfClosing) {
          const node = renderHtmlElement(htmlTag, [], resolveUrl, key);
          if (node) blocks.push(node);
          if (rest.trim()) {
            blocks.push(
              <p key={`${key}-tail`}>
                {renderInline(rest.trim(), resolveUrl, `${key}-tail`)}
              </p>,
            );
          }
          index += 1;
          continue;
        }

        if (DANGEROUS_HTML_TAGS.has(name)) {
          let endLine = -1;
          let depth = 1;
          let inFence = false;
          const first = scanHtmlDepth(rest, name, 1);
          if (first.closeStart >= 0) {
            endLine = index;
          } else {
            depth = first.depth;
            for (let j = index + 1; j < lines.length; j += 1) {
              const current = lines[j] ?? '';
              if (/^\s*```/.test(current)) {
                inFence = !inFence;
                continue;
              }
              if (inFence) continue;
              const scan = scanHtmlDepth(current, name, depth);
              if (scan.closeStart >= 0) {
                endLine = j;
                break;
              }
              depth = scan.depth;
            }
          }
          index = endLine >= 0 ? endLine + 1 : lines.length;
          continue;
        }

        const firstScan = scanHtmlDepth(rest, name, 1);
        if (firstScan.closeStart >= 0) {
          blocks.push(
            <Fragment key={key}>
              {renderInline(line.slice(offset), resolveUrl, key)}
            </Fragment>,
          );
          index += 1;
          continue;
        }

        let depth = firstScan.depth;
        let inFence = false;
        let endLine = -1;
        let closeStartOnEnd = -1;
        let closeEndOnEnd = -1;
        for (let j = index + 1; j < lines.length; j += 1) {
          const current = lines[j] ?? '';
          if (/^\s*```/.test(current)) {
            inFence = !inFence;
            continue;
          }
          if (inFence) continue;
          const scan = scanHtmlDepth(current, name, depth);
          if (scan.closeStart >= 0) {
            endLine = j;
            closeStartOnEnd = scan.closeStart;
            closeEndOnEnd = scan.closeEnd;
            break;
          }
          depth = scan.depth;
        }

        if (endLine < 0) {
          if (rest.trim()) {
            blocks.push(
              <p key={`${key}-tail`}>
                {renderInline(rest.trim(), resolveUrl, `${key}-tail`)}
              </p>,
            );
          }
          index += 1;
          continue;
        }

        if (name === 'svg') {
          const raw = [
            line.slice(offset),
            ...lines.slice(index + 1, endLine),
            (lines[endLine] ?? '').slice(0, closeEndOnEnd),
          ].join('\n');
          const node = renderRawSvg(raw, resolveUrl, key);
          if (node) blocks.push(node);
        } else if (
          name === 'pre' ||
          name === 'code' ||
          name === 'kbd' ||
          name === 'samp'
        ) {
          const inner = [
            rest,
            ...lines.slice(index + 1, endLine),
            (lines[endLine] ?? '').slice(0, closeStartOnEnd),
          ].join('\n');
          const node = renderHtmlElement(
            htmlTag,
            [decodeEntities(inner)],
            resolveUrl,
            key,
          );
          if (node) blocks.push(node);
        } else {
          const inner = [
            rest,
            ...lines.slice(index + 1, endLine),
            (lines[endLine] ?? '').slice(0, closeStartOnEnd),
          ].join('\n');
          const children = renderBlocks(inner, resolveUrl, key);
          const node = renderHtmlElement(htmlTag, children, resolveUrl, key);
          if (node) blocks.push(node);
        }
        index = endLine + 1;
        continue;
      }
    }

    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = (heading[1] ?? '#').length;
      const Heading = `h${Math.min(level, 6)}` as
        | 'h1'
        | 'h2'
        | 'h3'
        | 'h4'
        | 'h5'
        | 'h6';
      const key = `${prefix}-${blockKey++}`;
      const baseSlug = headingSlug(heading[2] ?? '');
      const seen = headingIds.get(baseSlug) ?? 0;
      headingIds.set(baseSlug, seen + 1);
      const id = seen === 0 ? baseSlug : `${baseSlug}-${seen}`;
      blocks.push(
        <Heading key={key} id={id}>
          {renderInline(heading[2] ?? '', resolveUrl, key)}
        </Heading>,
      );
      index += 1;
      continue;
    }

    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      blocks.push(<hr key={`${prefix}-${blockKey++}`} />);
      index += 1;
      continue;
    }

    if (
      line.trimStart().startsWith('|') &&
      index + 1 < lines.length &&
      isTableSeparator(lines[index + 1] ?? '')
    ) {
      const header = splitTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (
        index < lines.length &&
        (lines[index] ?? '').trimStart().startsWith('|')
      ) {
        rows.push(splitTableRow(lines[index] ?? ''));
        index += 1;
      }
      const key = `${prefix}-${blockKey++}`;
      blocks.push(
        <div className="git-md-table-wrap" key={key}>
          <table className="git-md-table">
            <thead>
              <tr>
                {header.map((cell, cellIndex) => (
                  <th key={cellIndex}>
                    {renderInline(cell, resolveUrl, `${key}-th-${cellIndex}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex}>
                      {renderInline(
                        cell,
                        resolveUrl,
                        `${key}-td-${rowIndex}-${cellIndex}`,
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoteLines: string[] = [];
      const key = `${prefix}-${blockKey++}`;
      while (index < lines.length && /^\s*>/.test(lines[index] ?? '')) {
        quoteLines.push((lines[index] ?? '').replace(/^\s*>\s?/, ''));
        index += 1;
      }
      blocks.push(
        <blockquote key={key}>
          {quoteLines.map((quoteLine, quoteIndex) => (
            <Fragment key={quoteIndex}>
              {renderInline(quoteLine, resolveUrl, `${key}-q-${quoteIndex}`)}
              {quoteIndex < quoteLines.length - 1 ? <br /> : null}
            </Fragment>
          ))}
        </blockquote>,
      );
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: ReactNode[] = [];
      const key = `${prefix}-${blockKey++}`;
      while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index] ?? '')) {
        const item = (lines[index] ?? '').replace(/^\s*[-*+]\s+/, '');
        const task = /^\[([ xX])\]\s+(.*)$/.exec(item);
        const itemKey = items.length;
        if (task) {
          const done = (task[1] ?? '').toLowerCase() === 'x';
          items.push(
            <li key={itemKey} className="git-md-task">
              <input
                type="checkbox"
                checked={done}
                readOnly
                aria-label={done ? 'Done' : 'Not done'}
              />
              <span>
                {renderInline(task[2] ?? '', resolveUrl, `${key}-li-${itemKey}`)}
              </span>
            </li>,
          );
        } else {
          items.push(
            <li key={itemKey}>
              {renderInline(item, resolveUrl, `${key}-li-${itemKey}`)}
            </li>,
          );
        }
        index += 1;
      }
      blocks.push(<ul key={key}>{items}</ul>);
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: ReactNode[] = [];
      const key = `${prefix}-${blockKey++}`;
      while (
        index < lines.length &&
        /^\s*\d+[.)]\s+/.test(lines[index] ?? '')
      ) {
        const item = (lines[index] ?? '').replace(/^\s*\d+[.)]\s+/, '');
        const itemKey = items.length;
        items.push(
          <li key={itemKey}>
            {renderInline(item, resolveUrl, `${key}-ol-${itemKey}`)}
          </li>,
        );
        index += 1;
      }
      blocks.push(<ol key={key}>{items}</ol>);
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length) {
      const current = lines[index] ?? '';
      if (isBlockStart(current) || startsHtmlBlock(current)) break;
      paragraphLines.push(current.trim());
      index += 1;
    }
    if (paragraphLines.length === 0) {
      paragraphLines.push(line.trim());
      index += 1;
    }
    const key = `${prefix}-${blockKey++}`;
    blocks.push(
      <p key={key}>
        {renderInline(paragraphLines.join(' '), resolveUrl, key)}
      </p>,
    );
  }

  return blocks;
}

/** A safe Markdown preview for repository files, with repo-relative links. */
export default function GitMarkdownPreview({
  content,
  resolveUrl,
  resolveLinkUrl,
}: {
  content: string;
  resolveUrl: (url: string) => string;
  resolveLinkUrl?: (url: string) => string;
}) {
  return (
    <div className="git-markdown">
      {renderBlocks(
        content,
        { asset: resolveUrl, link: resolveLinkUrl ?? resolveUrl },
        'md',
      )}
    </div>
  );
}
