import type { ReactNode } from 'react';
import { languageFor, type Language } from '../discord-code-block';

type TokenPiece = { text: string; kind: string | null };

const tokenClass = (kind: string): string =>
  kind.startsWith('is-')
    ? `discord-code-token ${kind}`
    : `discord-code-token discord-code-${kind}`;

function collectPieces(
  code: string,
  pattern: RegExp,
  classify: (groups: Record<string, string | undefined>) => string,
): TokenPiece[] {
  const pieces: TokenPiece[] = [];
  let cursor = 0;
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(code))) {
    if (match.index > cursor) {
      pieces.push({ text: code.slice(cursor, match.index), kind: null });
    }
    const groups = (match.groups ?? {}) as Record<string, string | undefined>;
    pieces.push({ text: match[0], kind: classify(groups) });
    cursor = pattern.lastIndex;
    if (pattern.lastIndex === match.index) pattern.lastIndex += 1;
  }
  if (cursor < code.length) {
    pieces.push({ text: code.slice(cursor), kind: null });
  }
  return pieces;
}

function languagePieces(code: string, language: Language): TokenPiece[] {
  if (!code) return [];
  if (language.diff) {
    const lines = code.split('\n');
    const pieces: TokenPiece[] = [];
    lines.forEach((line, index) => {
      const kind =
        line.startsWith('+') && !line.startsWith('+++')
          ? 'is-added'
          : line.startsWith('-') && !line.startsWith('---')
            ? 'is-removed'
            : line.startsWith('@@')
              ? 'is-hunk'
              : '';
      pieces.push({
        text: line + (index < lines.length - 1 ? '\n' : ''),
        kind: kind || null,
      });
    });
    return pieces.filter((piece) => piece.text);
  }
  if (language.html) {
    const pattern =
      /(?<comment><!--[\s\S]*?-->)|(?<keyword><![A-Za-z][^>]*>)|(?<tag><\/?[\w:-]+)|(?<constant>&[#\w]+;)|(?<property>[\w:-]+)(?=\s*=)|(?<string>"[^"]*"|'[^']*')|(?<operator>[<>/=])/g;
    return collectPieces(code, pattern, (groups) => {
      if (groups.comment) return 'comment';
      if (groups.keyword) return 'keyword';
      if (groups.tag) return 'tag';
      if (groups.constant) return 'constant';
      if (groups.property) return 'property';
      if (groups.string) return 'string';
      return 'operator';
    });
  }

  const source: string[] = [];
  if (language.comment) {
    source.push(String.raw`(?<comment>${language.comment})`);
  }
  if (language.hexColors) {
    source.push(String.raw`(?<hex>#[0-9a-fA-F]{3,8}\b)`);
  }
  if (language.atRules) {
    source.push(String.raw`(?<atRule>@[\w-]+)`);
  }
  if (language.properties) {
    source.push(
      String.raw`(?<property>(?:"(?:\\.|[^"\\\n])*"|'[^'\n]*'|[A-Za-z_$-][\w$.-]*)(?=\s*:))`,
    );
  }
  if (language.strings) {
    const triple = language.tripleStrings
      ? String.raw`"""[\s\S]*?"""|'''[\s\S]*?'''|`
      : '';
    source.push(
      String.raw`(?<string>${triple}"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\.|[^\x60\\])*\x60)`,
    );
  }
  if (language.controls?.length) {
    source.push(String.raw`(?<control>\b(?:${language.controls.join('|')})\b)`);
  }
  if (language.types?.length) {
    source.push(String.raw`(?<type>\b(?:${language.types.join('|')})\b)`);
  }
  if (language.keywords?.length) {
    source.push(String.raw`(?<keyword>\b(?:${language.keywords.join('|')})\b)`);
  }
  if (language.constants?.length) {
    source.push(
      String.raw`(?<constant>\b(?:${language.constants.join('|')})\b)`,
    );
  }
  if (language.decorators) {
    source.push(String.raw`(?<decorator>@[A-Za-z_][\w.]*)`);
  }
  if (language.classTypes) {
    source.push(String.raw`(?<classType>\b[A-Z][A-Za-z0-9_]*\b)`);
  }
  source.push(
    String.raw`(?<number>\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b)`,
  );
  if (language.selectors) {
    source.push(String.raw`(?<selector>::?[A-Za-z-]+|[.#][A-Za-z_][\w-]*)`);
  }
  if (language.functions) {
    source.push(String.raw`(?<function>[A-Za-z_$][\w$]*(?=\s*\())`);
  }
  if (language.members) {
    source.push(String.raw`(?<member>(?<=\.)[A-Za-z_$][\w$]*)`);
  }
  if (language.operators) {
    source.push(String.raw`(?<operator>[{}()\[\];,.:=+\-*/%<>!?&|^~@]+)`);
  }
  if (!source.length) return [{ text: code, kind: null }];

  let pattern: RegExp;
  try {
    pattern = new RegExp(source.join('|'), 'g');
  } catch {
    return [{ text: code, kind: null }];
  }
  return collectPieces(code, pattern, (groups) => {
    if (groups.comment) return 'comment';
    if (groups.hex) return 'number';
    if (groups.atRule) return 'keyword';
    if (groups.property) return 'property';
    if (groups.string) return 'string';
    if (groups.control) return 'control';
    if (groups.keyword) return 'keyword';
    if (groups.constant) return 'constant';
    if (groups.type) return 'type';
    if (groups.decorator) return 'function';
    if (groups.classType) return 'type';
    if (groups.number) return 'number';
    if (groups.selector) return 'selector';
    if (groups.function) return 'function';
    if (groups.member) return 'property';
    return 'operator';
  });
}

/** Highlight code and split it into lines for a line-numbered viewer. */
export function highlightLines(code: string, language = ''): ReactNode[][] {
  const pieces = languagePieces(code, languageFor(language));
  const lines: ReactNode[][] = [[]];
  let tokenIndex = 0;
  for (const piece of pieces) {
    const parts = piece.text.split('\n');
    parts.forEach((part, partIndex) => {
      if (partIndex > 0) lines.push([]);
      if (!part) return;
      if (piece.kind) {
        lines[lines.length - 1]?.push(
          <span
            key={`line-token-${tokenIndex++}`}
            className={tokenClass(piece.kind)}
          >
            {part}
          </span>,
        );
      } else {
        lines[lines.length - 1]?.push(part);
      }
    });
  }
  return lines;
}
