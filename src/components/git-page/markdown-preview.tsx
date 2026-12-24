import { Fragment, type ReactNode } from 'react';
import DiscordCodeBlock from '../discord-code-block';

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
  resolveUrl: (url: string) => string,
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

    const image = /^!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"[^"]*")?\s*\)/.exec(rest);
    if (image) {
      const raw = image[2] ?? '';
      if (!isUnsafeScheme(raw, true)) {
        nodes.push(
          <img
            key={nextKey()}
            className="git-md-image"
            src={resolveUrl(raw)}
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
        const href = resolveUrl(raw);
        const samePage = href.startsWith('#');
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
    nodes.push(text.slice(index, end));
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

/** A safe Markdown preview for repository files, with repo-relative links. */
export default function GitMarkdownPreview({
  content,
  resolveUrl,
}: {
  content: string;
  resolveUrl: (url: string) => string;
}) {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let index = 0;
  let blockKey = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';

    if (/^\s*$/.test(line)) {
      index += 1;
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
          key={`block-${blockKey++}`}
          code={codeLines.join('\n')}
          language={language}
        />,
      );
      continue;
    }

    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = (heading[1] ?? '#').length;
      const Heading = `h${Math.min(level, 6)}` as
        'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
      const key = blockKey++;
      blocks.push(
        <Heading key={`block-${key}`}>
          {renderInline(heading[2] ?? '', resolveUrl, `h${key}`)}
        </Heading>,
      );
      index += 1;
      continue;
    }

    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      blocks.push(<hr key={`block-${blockKey++}`} />);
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
      const key = blockKey++;
      blocks.push(
        <div className="git-md-table-wrap" key={`block-${key}`}>
          <table className="git-md-table">
            <thead>
              <tr>
                {header.map((cell, cellIndex) => (
                  <th key={cellIndex}>
                    {renderInline(cell, resolveUrl, `th${key}-${cellIndex}`)}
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
                        `td${key}-${rowIndex}-${cellIndex}`,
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
      const key = blockKey++;
      while (index < lines.length && /^\s*>/.test(lines[index] ?? '')) {
        quoteLines.push((lines[index] ?? '').replace(/^\s*>\s?/, ''));
        index += 1;
      }
      blocks.push(
        <blockquote key={`block-${key}`}>
          {quoteLines.map((quoteLine, quoteIndex) => (
            <Fragment key={quoteIndex}>
              {renderInline(quoteLine, resolveUrl, `q${key}-${quoteIndex}`)}
              {quoteIndex < quoteLines.length - 1 ? <br /> : null}
            </Fragment>
          ))}
        </blockquote>,
      );
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: ReactNode[] = [];
      const key = blockKey++;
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
                {renderInline(task[2] ?? '', resolveUrl, `li${key}-${itemKey}`)}
              </span>
            </li>,
          );
        } else {
          items.push(
            <li key={itemKey}>
              {renderInline(item, resolveUrl, `li${key}-${itemKey}`)}
            </li>,
          );
        }
        index += 1;
      }
      blocks.push(<ul key={`block-${key}`}>{items}</ul>);
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: ReactNode[] = [];
      const key = blockKey++;
      while (
        index < lines.length &&
        /^\s*\d+[.)]\s+/.test(lines[index] ?? '')
      ) {
        const item = (lines[index] ?? '').replace(/^\s*\d+[.)]\s+/, '');
        const itemKey = items.length;
        items.push(
          <li key={itemKey}>
            {renderInline(item, resolveUrl, `ol${key}-${itemKey}`)}
          </li>,
        );
        index += 1;
      }
      blocks.push(<ol key={`block-${key}`}>{items}</ol>);
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length && !isBlockStart(lines[index] ?? '')) {
      paragraphLines.push((lines[index] ?? '').trim());
      index += 1;
    }
    const key = blockKey++;
    blocks.push(
      <p key={`block-${key}`}>
        {renderInline(paragraphLines.join(' '), resolveUrl, `p${key}`)}
      </p>,
    );
  }

  return <div className="git-markdown">{blocks}</div>;
}
