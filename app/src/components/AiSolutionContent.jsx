import React, { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import '../styles/ai-solution.css';

export function renderKatexHtml(expr, displayMode = false) {
  return katex.renderToString(String(expr || '').trim(), {
    displayMode,
    throwOnError: false,
    strict: false,
    trust: false
  });
}

function MathSpan({ expr, display = false }) {
  const html = useMemo(() => renderKatexHtml(expr, display), [expr, display]);
  if (display) {
    return (
      <div
        className="ai-md-math-block"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

const ESCAPABLE_CHARS = new Set(['*', '_', '~', '`', '$', '#', '[', ']', '(', ')', '\\']);

const LATEX_MATH_ENVS = new Set([
  'aligned',
  'align',
  'align*',
  'equation',
  'equation*',
  'gather',
  'gather*',
  'cases',
  'matrix',
  'pmatrix',
  'bmatrix',
  'Bmatrix',
  'vmatrix',
  'Vmatrix',
  'array',
  'split',
  'multline',
  'multline*'
]);

const LATEX_SYMBOL_MAP = {
  cdot: '·',
  times: '×',
  div: '÷',
  pm: '±',
  mp: '∓',
  neq: '≠',
  ne: '≠',
  leq: '≤',
  le: '≤',
  geq: '≥',
  ge: '≥',
  approx: '≈',
  equiv: '≡',
  sim: '∼',
  propto: '∝',
  to: '→',
  rightarrow: '→',
  leftarrow: '←',
  leftrightarrow: '↔',
  Rightarrow: '⇒',
  Leftarrow: '⇐',
  Leftrightarrow: '⇔',
  infty: '∞',
  degree: '°',
  circ: '°',
  angle: '∠',
  triangle: '△',
  perp: '⊥',
  parallel: '∥',
  in: '∈',
  notin: '∉',
  subset: '⊂',
  subseteq: '⊆',
  cup: '∪',
  cap: '∩',
  emptyset: '∅',
  forall: '∀',
  exists: '∃',
  sum: '∑',
  prod: '∏',
  int: '∫',
  partial: '∂',
  nabla: '∇',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  varepsilon: 'ε',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  iota: 'ι',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  pi: 'π',
  rho: 'ρ',
  sigma: 'σ',
  tau: 'τ',
  upsilon: 'υ',
  phi: 'φ',
  varphi: 'φ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Xi: 'Ξ',
  Pi: 'Π',
  Sigma: 'Σ',
  Phi: 'Φ',
  Psi: 'Ψ',
  Omega: 'Ω',
  ldots: '…',
  cdots: '⋯'
};

function readBalancedBraces(str, openIdx) {
  if (str[openIdx] !== '{') return null;
  let depth = 0;
  let i = openIdx;
  while (i < str.length) {
    if (str[i] === '\\' && i + 1 < str.length) {
      i += 2;
      continue;
    }
    if (str[i] === '{') depth++;
    else if (str[i] === '}') {
      depth--;
      if (depth === 0) {
        return {
          content: str.slice(openIdx + 1, i),
          endIdx: i
        };
      }
    }
    i++;
  }
  return null;
}

function findClosingToken(str, fromIndex, token) {
  let idx = fromIndex;
  while (idx < str.length) {
    if (str[idx] === '\\' && idx + 1 < str.length) {
      idx += 2;
      continue;
    }
    if (str.startsWith(token, idx)) {
      return idx;
    }
    idx++;
  }
  return -1;
}

function findClosingSingleMarker(str, fromIndex, marker) {
  let idx = fromIndex;
  while (idx < str.length) {
    if (str[idx] === '\\' && idx + 1 < str.length) {
      idx += 2;
      continue;
    }
    if (str[idx] === marker && !str.startsWith(marker + marker, idx)) {
      if (idx > fromIndex && !/\s/.test(str[idx - 1])) {
        if (marker === '_') {
          const nextChar = str[idx + 1] || '';
          if (!nextChar || !/[a-zA-Zа-яА-ЯёЁ0-9]/.test(nextChar)) {
            return idx;
          }
        } else {
          return idx;
        }
      }
    }
    idx++;
  }
  return -1;
}

function findClosingDollar(str, fromIndex) {
  let idx = fromIndex;
  while (idx < str.length) {
    const ch = str[idx];
    if (ch === '\n') return -1;
    if (ch === '\\' && idx + 1 < str.length) {
      idx += 2;
      continue;
    }
    if (ch === '$') {
      if (str[idx + 1] === '$') {
        idx += 2;
        continue;
      }
      if (idx > fromIndex && !/\s/.test(str[idx - 1])) {
        return idx;
      }
    }
    idx++;
  }
  return -1;
}

function renderInline(text, keyPrefix = 'in') {
  const str = String(text || '');
  if (!str) return null;

  const nodes = [];
  let buf = '';
  let i = 0;
  let seq = 0;

  const flushBuf = () => {
    if (buf) {
      nodes.push(buf);
      buf = '';
    }
  };

  while (i < str.length) {
    const ch = str[i];

    // Display math inside inline context: $$...$$
    if (str.startsWith('$$', i)) {
      const closeIdx = findClosingToken(str, i + 2, '$$');
      if (closeIdx !== -1 && closeIdx > i + 2) {
        flushBuf();
        const inner = str.slice(i + 2, closeIdx).trim();
        const tabBlock = tryParseTabular(inner);
        if (tabBlock) {
          nodes.push(renderTabularBlock(tabBlock, `${keyPrefix}-dt-${seq++}`));
        } else {
          nodes.push(
            <MathSpan key={`${keyPrefix}-dm-${seq++}`} expr={inner} display />
          );
        }
        i = closeIdx + 2;
        continue;
      }
    }

    // Display math \[...\]
    if (str.startsWith('\\[', i)) {
      const closeIdx = str.indexOf('\\]', i + 2);
      if (closeIdx !== -1 && closeIdx > i + 2) {
        flushBuf();
        const inner = str.slice(i + 2, closeIdx).trim();
        const tabBlock = tryParseTabular(inner);
        if (tabBlock) {
          nodes.push(renderTabularBlock(tabBlock, `${keyPrefix}-bt-${seq++}`));
        } else {
          nodes.push(
            <MathSpan key={`${keyPrefix}-bm-${seq++}`} expr={inner} display />
          );
        }
        i = closeIdx + 2;
        continue;
      }
    }

    // Inline math \(...\)
    if (str.startsWith('\\(', i)) {
      const closeIdx = str.indexOf('\\)', i + 2);
      if (closeIdx !== -1 && closeIdx > i + 2) {
        flushBuf();
        nodes.push(
          <MathSpan key={`${keyPrefix}-pm-${seq++}`} expr={str.slice(i + 2, closeIdx)} />
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // Stray inline LaTeX commands outside math delimiters
    if (ch === '\\' && i + 1 < str.length && /[a-zA-Z]/.test(str[i + 1])) {
      const cmdMatch = str.slice(i + 1).match(/^([a-zA-Z]+)/);
      if (cmdMatch) {
        const cmd = cmdMatch[1];
        const afterCmd = i + 1 + cmd.length;

        if (cmd === 'frac' && str[afterCmd] === '{') {
          const num = readBalancedBraces(str, afterCmd);
          if (num && str[num.endIdx + 1] === '{') {
            const den = readBalancedBraces(str, num.endIdx + 1);
            if (den) {
              flushBuf();
              nodes.push(
                <MathSpan
                  key={`${keyPrefix}-lfrac-${seq++}`}
                  expr={`\\frac{${num.content}}{${den.content}}`}
                />
              );
              i = den.endIdx + 1;
              continue;
            }
          }
        }

        if (cmd === 'sqrt' && str[afterCmd] === '{') {
          const arg = readBalancedBraces(str, afterCmd);
          if (arg) {
            flushBuf();
            nodes.push(
              <MathSpan
                key={`${keyPrefix}-lsqrt-${seq++}`}
                expr={`\\sqrt{${arg.content}}`}
              />
            );
            i = arg.endIdx + 1;
            continue;
          }
        }

        if (
          (cmd === 'textbf' ||
            cmd === 'textit' ||
            cmd === 'emph' ||
            cmd === 'underline' ||
            cmd === 'texttt' ||
            cmd === 'text' ||
            cmd === 'mathrm' ||
            cmd === 'boxed') &&
          str[afterCmd] === '{'
        ) {
          const arg = readBalancedBraces(str, afterCmd);
          if (arg) {
            flushBuf();
            const k = `${keyPrefix}-lcmd-${seq++}`;
            if (cmd === 'textbf') {
              nodes.push(<strong key={k}>{renderInline(arg.content, k)}</strong>);
            } else if (cmd === 'textit' || cmd === 'emph') {
              nodes.push(<em key={k}>{renderInline(arg.content, k)}</em>);
            } else if (cmd === 'underline') {
              nodes.push(<u key={k}>{renderInline(arg.content, k)}</u>);
            } else if (cmd === 'texttt') {
              nodes.push(<code key={k} className="sched-ai-code">{arg.content}</code>);
            } else if (cmd === 'boxed') {
              nodes.push(<MathSpan key={k} expr={`\\boxed{${arg.content}}`} />);
            } else {
              nodes.push(<Fragment key={k}>{renderInline(arg.content, k)}</Fragment>);
            }
            i = arg.endIdx + 1;
            continue;
          }
        }

        if (Object.prototype.hasOwnProperty.call(LATEX_SYMBOL_MAP, cmd)) {
          const nextCh = str[afterCmd] || '';
          if (!nextCh || !/[a-zA-Z]/.test(nextCh)) {
            buf += LATEX_SYMBOL_MAP[cmd];
            i = afterCmd + (nextCh === ' ' ? 0 : 0);
            continue;
          }
        }
      }
    }

    // Escaped punctuation (including \$)
    if (ch === '\\' && i + 1 < str.length && ESCAPABLE_CHARS.has(str[i + 1])) {
      buf += str[i + 1];
      i += 2;
      continue;
    }

    // Safe inline HTML tags (<br>, <sub>, <sup>, <b>, <strong>, <i>, <em>, <u>, <s>, <del>, <code>)
    if (ch === '<') {
      const brMatch = str.slice(i).match(/^<br\s*\/?>/i);
      if (brMatch) {
        flushBuf();
        nodes.push(<br key={`${keyPrefix}-br-${seq++}`} />);
        i += brMatch[0].length;
        continue;
      }
      const tagMatch = str
        .slice(i)
        .match(/^<(sub|sup|b|strong|i|em|u|s|del|code)>([\s\S]*?)<\/\1>/i);
      if (tagMatch) {
        flushBuf();
        const tag = tagMatch[1].toLowerCase();
        const inner = tagMatch[2];
        const k = `${keyPrefix}-html-${seq++}`;
        if (tag === 'sub') nodes.push(<sub key={k}>{renderInline(inner, k)}</sub>);
        else if (tag === 'sup') nodes.push(<sup key={k}>{renderInline(inner, k)}</sup>);
        else if (tag === 'b' || tag === 'strong') nodes.push(<strong key={k}>{renderInline(inner, k)}</strong>);
        else if (tag === 'i' || tag === 'em') nodes.push(<em key={k}>{renderInline(inner, k)}</em>);
        else if (tag === 'u') nodes.push(<u key={k}>{renderInline(inner, k)}</u>);
        else if (tag === 's' || tag === 'del') nodes.push(<del key={k}>{renderInline(inner, k)}</del>);
        else nodes.push(<code key={k} className="sched-ai-code">{inner}</code>);
        i += tagMatch[0].length;
        continue;
      }
    }

    // Inline code `...`
    if (ch === '`') {
      const closeIdx = str.indexOf('`', i + 1);
      if (closeIdx !== -1 && closeIdx > i + 1 && !str.slice(i + 1, closeIdx).includes('\n')) {
        flushBuf();
        nodes.push(
          <code key={`${keyPrefix}-c-${seq++}`} className="sched-ai-code">
            {str.slice(i + 1, closeIdx)}
          </code>
        );
        i = closeIdx + 1;
        continue;
      }
    }

    // Inline math $...$
    if (ch === '$' && i + 1 < str.length && str[i + 1] !== '$' && !/\s/.test(str[i + 1])) {
      const closeIdx = findClosingDollar(str, i + 1);
      if (closeIdx !== -1) {
        flushBuf();
        nodes.push(
          <MathSpan key={`${keyPrefix}-im-${seq++}`} expr={str.slice(i + 1, closeIdx)} />
        );
        i = closeIdx + 1;
        continue;
      }
    }

    // Markdown link [label](https://...)
    if (ch === '[') {
      const linkMatch = str.slice(i).match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/);
      if (linkMatch) {
        flushBuf();
        const k = `${keyPrefix}-a-${seq++}`;
        nodes.push(
          <a
            key={k}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            onClick={e => e.stopPropagation()}
          >
            {renderInline(linkMatch[1], k)}
          </a>
        );
        i += linkMatch[0].length;
        continue;
      }
    }

    // Bold + italic ***...***
    if (str.startsWith('***', i) && i + 3 < str.length && !/\s/.test(str[i + 3])) {
      const closeIdx = findClosingToken(str, i + 3, '***');
      if (closeIdx !== -1 && closeIdx > i + 3 && !/\s/.test(str[closeIdx - 1])) {
        flushBuf();
        const k = `${keyPrefix}-bi-${seq++}`;
        nodes.push(
          <strong key={k}>
            <em>{renderInline(str.slice(i + 3, closeIdx), k)}</em>
          </strong>
        );
        i = closeIdx + 3;
        continue;
      }
    }

    // Bold **...** or __...__
    if (
      (str.startsWith('**', i) || str.startsWith('__', i)) &&
      i + 2 < str.length &&
      !/\s/.test(str[i + 2])
    ) {
      const marker = str.slice(i, i + 2);
      const closeIdx = findClosingToken(str, i + 2, marker);
      if (closeIdx !== -1 && closeIdx > i + 2 && !/\s/.test(str[closeIdx - 1])) {
        flushBuf();
        const k = `${keyPrefix}-b-${seq++}`;
        nodes.push(<strong key={k}>{renderInline(str.slice(i + 2, closeIdx), k)}</strong>);
        i = closeIdx + 2;
        continue;
      }
    }

    // Strikethrough ~~...~~
    if (str.startsWith('~~', i) && i + 2 < str.length && !/\s/.test(str[i + 2])) {
      const closeIdx = findClosingToken(str, i + 2, '~~');
      if (closeIdx !== -1 && closeIdx > i + 2 && !/\s/.test(str[closeIdx - 1])) {
        flushBuf();
        const k = `${keyPrefix}-s-${seq++}`;
        nodes.push(<del key={k}>{renderInline(str.slice(i + 2, closeIdx), k)}</del>);
        i = closeIdx + 2;
        continue;
      }
    }

    // Italic *...* or _..._
    if ((ch === '*' || ch === '_') && i + 1 < str.length && !/\s/.test(str[i + 1])) {
      const prevChar = i > 0 ? str[i - 1] : '';
      const validBoundary = ch !== '_' || !prevChar || !/[a-zA-Zа-яА-ЯёЁ0-9]/.test(prevChar);
      if (validBoundary) {
        const closeIdx = findClosingSingleMarker(str, i + 1, ch);
        if (closeIdx !== -1) {
          flushBuf();
          const k = `${keyPrefix}-em-${seq++}`;
          nodes.push(<em key={k}>{renderInline(str.slice(i + 1, closeIdx), k)}</em>);
          i = closeIdx + 1;
          continue;
        }
      }
    }

    buf += ch;
    i++;
  }

  flushBuf();
  return nodes;
}

function renderLinesWithBreaks(lines, keyPrefix) {
  return lines.map((line, idx) => (
    <Fragment key={`${keyPrefix}-l-${idx}`}>
      {idx > 0 && <br />}
      {renderInline(line, `${keyPrefix}-l-${idx}`)}
    </Fragment>
  ));
}

function splitUnescapedAmpersands(rowStr) {
  const cells = [];
  let cur = '';
  for (let i = 0; i < rowStr.length; i++) {
    if (rowStr[i] === '\\' && rowStr[i + 1] === '&') {
      cur += '&';
      i++;
      continue;
    }
    if (rowStr[i] === '&') {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += rowStr[i];
  }
  cells.push(cur.trim());
  return cells;
}

function parseLatexTabularCell(raw) {
  const trimmed = raw.trim();
  const mcMatch = trimmed.match(/^\\multicolumn\{(\d+)\}\{[^}]*\}/);
  if (mcMatch) {
    const braceStart = mcMatch[0].length;
    const body = readBalancedBraces(trimmed, braceStart);
    if (body) {
      return {
        colSpan: Math.max(1, Number(mcMatch[1]) || 1),
        text: body.content.trim()
      };
    }
  }
  return { colSpan: 1, text: trimmed };
}

function tryParseTabular(rawText) {
  const trimmed = String(rawText || '').trim();
  const startMatch = trimmed.match(/^\\begin\{tabular\*?\}(?:\{[^}]*\})?\{[^}]*\}/);
  if (!startMatch) return null;
  const endMatch = trimmed.match(/\\end\{tabular\*?\}\s*$/);
  if (!endMatch) return null;

  let body = trimmed.slice(startMatch[0].length, trimmed.length - endMatch[0].length);
  body = body
    .replace(/\\(?:hline|toprule|midrule|bottomrule)\b/g, '')
    .replace(/\\cline\{[^}]*\}/g, '');

  // Разбиваем строки по `\\` или одиночному `\` в конце строки (часто встречается в ответах ИИ)
  const rawLines = body
    .replace(/\\\\/g, '\n')
    .replace(/\\\s*(?=\n|$)/g, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);

  const parsedRows = rawLines
    .map(row => splitUnescapedAmpersands(row).map(parseLatexTabularCell))
    .filter(cells => cells.some(c => c.text !== ''));

  if (!parsedRows.length) return null;
  return {
    type: 'latex_table',
    headers: parsedRows[0],
    rows: parsedRows.slice(1)
  };
}

function renderTabularBlock(block, key) {
  return (
    <div key={key} className="ai-md-table-wrap">
      <table className="ai-md-table ai-md-latex-table">
        <thead>
          <tr>
            {block.headers.map((cell, ci) => (
              <th key={`${key}-th-${ci}`} colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}>
                {renderInline(cell.text, `${key}-th-${ci}`)}
              </th>
            ))}
          </tr>
        </thead>
        {block.rows.length > 0 && (
          <tbody>
            {block.rows.map((row, ri) => (
              <tr key={`${key}-tr-${ri}`}>
                {row.map((cell, ci) => (
                  <td key={`${key}-td-${ri}-${ci}`} colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}>
                    {renderInline(cell.text, `${key}-td-${ri}-${ci}`)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        )}
      </table>
    </div>
  );
}

function isTableSeparator(line) {
  return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line.trim());
}

function parseTableAlignments(sepLine) {
  return splitTableRow(sepLine).map(cell => {
    const t = cell.trim();
    const left = t.startsWith(':');
    const right = t.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map(cell => cell.trim());
}

const ORDERED_ITEM_RE = /^(\s*)(\d+)[.)]\s+(.*)$/;
const UNORDERED_ITEM_RE = /^(\s*)[-*+•]\s+(.*)$/;
const HEADING_RE = /^(#{1,6})\s+(.+)$/;
const HR_RE = /^([-*_])(?:\s*\1){2,}\s*$/;
const LATEX_ENV_START_RE = /^\\begin\{([a-zA-Z*]+)\}/;

function isBlockStarter(line, nextLine) {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('```')) return true;
  if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) return true;
  if (LATEX_ENV_START_RE.test(trimmed)) return true;
  if (HEADING_RE.test(trimmed)) return true;
  if (HR_RE.test(trimmed)) return true;
  if (trimmed.startsWith('>')) return true;
  if (UNORDERED_ITEM_RE.test(line)) return true;
  if (ORDERED_ITEM_RE.test(line)) return true;
  if (trimmed.includes('|') && nextLine && isTableSeparator(nextLine)) return true;
  return false;
}

function parseListItems(lines, startIdx, isOrdered, baseIndent) {
  const items = [];
  let i = startIdx;
  const re = isOrdered ? ORDERED_ITEM_RE : UNORDERED_ITEM_RE;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) break;
    const match = line.match(re);
    if (!match) break;

    const indent = match[1].length;
    if (indent < baseIndent) break;
    if (indent > baseIndent) {
      if (items.length > 0) {
        const subOrdered = ORDERED_ITEM_RE.test(line);
        const sub = parseListItems(lines, i, subOrdered, indent);
        items[items.length - 1].children.push(sub.block);
        i = sub.nextIdx;
        continue;
      }
      break;
    }

    let rawContent = isOrdered ? match[3] : match[2];
    let checked = null;
    if (!isOrdered) {
      const taskMatch = rawContent.match(/^\[( |x|X)\]\s+(.*)$/);
      if (taskMatch) {
        checked = taskMatch[1].toLowerCase() === 'x';
        rawContent = taskMatch[2];
      }
    }

    const item = { lines: [rawContent], checked, children: [] };
    items.push(item);
    i++;

    while (i < lines.length) {
      const next = lines[i];
      if (!next.trim()) break;
      const nextUnordered = next.match(UNORDERED_ITEM_RE);
      const nextOrdered = next.match(ORDERED_ITEM_RE);
      if (nextUnordered) {
        if (nextUnordered[1].length > baseIndent) {
          const sub = parseListItems(lines, i, false, nextUnordered[1].length);
          item.children.push(sub.block);
          i = sub.nextIdx;
          continue;
        }
        break;
      }
      if (nextOrdered) {
        if (nextOrdered[1].length > baseIndent) {
          const sub = parseListItems(lines, i, true, nextOrdered[1].length);
          item.children.push(sub.block);
          i = sub.nextIdx;
          continue;
        }
        break;
      }
      if (/^\s{2,}\S/.test(next) && !isBlockStarter(next, lines[i + 1])) {
        item.lines.push(next.trim());
        i++;
        continue;
      }
      break;
    }
  }

  const firstMatch = lines[startIdx]?.match(ORDERED_ITEM_RE);
  return {
    block: {
      type: isOrdered ? 'ol' : 'ul',
      start: isOrdered ? Number(firstMatch?.[2]) || 1 : 1,
      items
    },
    nextIdx: i
  };
}

function renderListBlock(block, key) {
  const Tag = block.type === 'ol' ? 'ol' : 'ul';
  return (
    <Tag
      key={key}
      start={block.type === 'ol' && block.start !== 1 ? block.start : undefined}
      className={block.type === 'ol' ? 'ai-md-ol' : 'ai-md-ul'}
    >
      {block.items.map((item, ii) => {
        const lk = `${key}-li-${ii}`;
        const isTask = item.checked !== null;
        return (
          <li key={lk} className={`ai-md-li ${isTask ? 'ai-md-task' : ''}`}>
            {isTask && (
              <span
                className={`ai-md-checkbox ${item.checked ? 'checked' : ''}`}
                aria-hidden="true"
              >
                {item.checked ? '✓' : ''}
              </span>
            )}
            <div style={isTask ? { flex: 1, minWidth: 0 } : undefined}>
              {renderLinesWithBreaks(item.lines, lk)}
              {item.children.map((child, ci) => renderListBlock(child, `${lk}-sub-${ci}`))}
            </div>
          </li>
        );
      })}
    </Tag>
  );
}

function parseBlocks(rawText) {
  const lines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: 'code', lang, content: codeLines.join('\n') });
      continue;
    }

    // Display math block $$...$$ (или tabular внутри $$...$$)
    if (trimmed.startsWith('$$')) {
      let expr = '';
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        expr = trimmed.slice(2, -2);
        i++;
      } else {
        const mathLines = [trimmed.slice(2)];
        i++;
        while (i < lines.length) {
          const curTrim = lines[i].trim();
          const endIdx = curTrim.indexOf('$$');
          if (endIdx !== -1) {
            mathLines.push(curTrim.slice(0, endIdx));
            i++;
            break;
          }
          mathLines.push(lines[i]);
          i++;
        }
        expr = mathLines.join('\n');
      }
      const tabBlock = tryParseTabular(expr);
      blocks.push(tabBlock || { type: 'math', expr });
      continue;
    }

    // Display math block \[...\] (или tabular внутри \[...\])
    if (trimmed.startsWith('\\[')) {
      let expr = '';
      if (trimmed.length > 4 && trimmed.endsWith('\\]')) {
        expr = trimmed.slice(2, -2);
        i++;
      } else {
        const mathLines = [trimmed.slice(2)];
        i++;
        while (i < lines.length) {
          const curTrim = lines[i].trim();
          const endIdx = curTrim.indexOf('\\]');
          if (endIdx !== -1) {
            mathLines.push(curTrim.slice(0, endIdx));
            i++;
            break;
          }
          mathLines.push(lines[i]);
          i++;
        }
        expr = mathLines.join('\n');
      }
      const tabBlock = tryParseTabular(expr);
      blocks.push(tabBlock || { type: 'math', expr });
      continue;
    }

    // Bare LaTeX \begin{...} ... \end{...}
    const envMatch = trimmed.match(LATEX_ENV_START_RE);
    if (envMatch) {
      const envName = envMatch[1];
      const endToken = `\\end{${envName}}`;
      const envLines = [line];
      let closed = trimmed.includes(endToken) && trimmed.indexOf(endToken) > 0;
      i++;
      while (!closed && i < lines.length) {
        envLines.push(lines[i]);
        if (lines[i].includes(endToken)) {
          closed = true;
        }
        i++;
      }
      const rawEnv = envLines.join('\n');
      if (envName === 'tabular' || envName === 'tabular*') {
        const tabBlock = tryParseTabular(rawEnv);
        if (tabBlock) {
          blocks.push(tabBlock);
          continue;
        }
      }
      if (envName === 'itemize' || envName === 'enumerate') {
        const inner = rawEnv
          .replace(new RegExp(`^\\\\begin\\{${envName}\\}`), '')
          .replace(new RegExp(`\\\\end\\{${envName}\\}\\s*$`), '');
        const items = inner
          .split(/\\item\b/)
          .map(s => s.trim())
          .filter(Boolean)
          .map(s => ({ lines: s.split('\n').map(x => x.trim()).filter(Boolean), checked: null, children: [] }));
        if (items.length) {
          blocks.push({
            type: envName === 'enumerate' ? 'ol' : 'ul',
            start: 1,
            items
          });
          continue;
        }
      }
      if (LATEX_MATH_ENVS.has(envName)) {
        blocks.push({ type: 'math', expr: rawEnv });
        continue;
      }
    }

    // Heading
    const headingMatch = trimmed.match(HEADING_RE);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2].trim()
      });
      i++;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'quote', lines: quoteLines });
      continue;
    }

    // GFM Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const alignments = parseTableAlignments(lines[i + 1]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', headers, alignments, rows });
      continue;
    }

    // Unordered list
    const ulMatch = line.match(UNORDERED_ITEM_RE);
    if (ulMatch) {
      const parsed = parseListItems(lines, i, false, ulMatch[1].length);
      blocks.push(parsed.block);
      i = parsed.nextIdx;
      continue;
    }

    // Ordered list
    const olMatch = line.match(ORDERED_ITEM_RE);
    if (olMatch) {
      const parsed = parseListItems(lines, i, true, olMatch[1].length);
      blocks.push(parsed.block);
      i = parsed.nextIdx;
      continue;
    }

    // Paragraph
    const paraLines = [line];
    i++;
    while (i < lines.length && !isBlockStarter(lines[i], lines[i + 1])) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({ type: 'paragraph', lines: paraLines });
  }

  return blocks;
}

function splitRevealTokens(rawText) {
  const str = String(rawText || '');
  if (!str) return [];
  const tokens = [];
  let i = 0;

  while (i < str.length) {
    // Code fence ```...```
    if (str.startsWith('```', i)) {
      const end = str.indexOf('```', i + 3);
      if (end !== -1) {
        tokens.push(str.slice(i, end + 3));
        i = end + 3;
        continue;
      }
    }

    // Display math $$...$$
    if (str.startsWith('$$', i)) {
      const end = findClosingToken(str, i + 2, '$$');
      if (end !== -1) {
        tokens.push(str.slice(i, end + 2));
        i = end + 2;
        continue;
      }
    }

    // Display math \[...\]
    if (str.startsWith('\\[', i)) {
      const end = str.indexOf('\\]', i + 2);
      if (end !== -1) {
        tokens.push(str.slice(i, end + 2));
        i = end + 2;
        continue;
      }
    }

    // Inline math \(...\)
    if (str.startsWith('\\(', i)) {
      const end = str.indexOf('\\)', i + 2);
      if (end !== -1) {
        tokens.push(str.slice(i, end + 2));
        i = end + 2;
        continue;
      }
    }

    // LaTeX environment \begin{...}...\end{...}
    if (str.startsWith('\\begin{', i)) {
      const envMatch = str.slice(i).match(/^\\begin\{([a-zA-Z*]+)\}/);
      if (envMatch) {
        const endToken = `\\end{${envMatch[1]}}`;
        const endIdx = str.indexOf(endToken, i + envMatch[0].length);
        if (endIdx !== -1) {
          tokens.push(str.slice(i, endIdx + endToken.length));
          i = endIdx + endToken.length;
          continue;
        }
      }
    }

    // Inline math $...$
    if (str[i] === '$' && i + 1 < str.length && str[i + 1] !== '$' && !/\s/.test(str[i + 1])) {
      const end = findClosingDollar(str, i + 1);
      if (end !== -1) {
        tokens.push(str.slice(i, end + 1));
        i = end + 1;
        continue;
      }
    }

    // Inline HTML tag <...>
    if (str[i] === '<') {
      const end = str.indexOf('>', i + 1);
      if (end !== -1 && end - i < 24) {
        tokens.push(str.slice(i, end + 1));
        i = end + 1;
        continue;
      }
    }

    // Regular word + trailing horizontal whitespace, or newline
    if (str[i] === '\n') {
      tokens.push('\n');
      i++;
      continue;
    }

    let j = i;
    while (j < str.length && !/\s/.test(str[j]) && str[j] !== '$' && str[j] !== '<') {
      if (str.startsWith('\\(', j) || str.startsWith('\\[', j) || str.startsWith('\\begin{', j)) {
        break;
      }
      j++;
    }
    if (j === i) j++;
    while (j < str.length && (str[j] === ' ' || str[j] === '\t')) {
      j++;
    }
    tokens.push(str.slice(i, j));
    i = j;
  }

  return tokens;
}

export default function AiSolutionContent({ text, animate = false, onProgress = null }) {
  const fullText = String(text || '');
  const tokens = useMemo(() => (animate ? splitRevealTokens(fullText) : null), [animate, fullText]);
  const [revealedCount, setRevealedCount] = useState(() => (animate && tokens ? Math.min(tokens.length, 3) : 0));
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;

  useEffect(() => {
    if (!animate || !tokens || tokens.length === 0) {
      setRevealedCount(0);
      return;
    }
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) {
      setRevealedCount(tokens.length);
      return;
    }

    let count = Math.min(tokens.length, 3);
    setRevealedCount(count);
    const step = Math.max(1, Math.ceil(tokens.length / 50));
    let lastTime = 0;
    let rafId = 0;

    const tick = now => {
      if (!lastTime || now - lastTime >= 32) {
        lastTime = now;
        count = Math.min(tokens.length, count + step);
        setRevealedCount(count);
        onProgressRef.current?.();
        if (count >= tokens.length) return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [animate, tokens]);

  const isAnimating = Boolean(animate && tokens && revealedCount < tokens.length);
  const visibleText = useMemo(() => {
    if (!isAnimating || !tokens) return fullText;
    return tokens.slice(0, revealedCount).join('');
  }, [isAnimating, tokens, revealedCount, fullText]);

  const blocks = useMemo(() => parseBlocks(visibleText), [visibleText]);

  return (
    <div className="ai-md">
      {blocks.map((block, idx) => {
        const k = `b-${idx}`;
        switch (block.type) {
          case 'heading': {
            const Tag = `h${Math.min(6, Math.max(1, block.level))}`;
            return (
              <Tag key={k} className={`ai-md-h${block.level}`}>
                {renderInline(block.text, k)}
              </Tag>
            );
          }
          case 'math':
            return <MathSpan key={k} expr={block.expr} display />;
          case 'code':
            return (
              <div key={k} className="ai-md-code-block">
                {block.lang && <div className="ai-md-code-lang">{block.lang}</div>}
                <pre className="ai-md-pre">
                  <code>{block.content}</code>
                </pre>
              </div>
            );
          case 'hr':
            return <hr key={k} className="ai-md-hr" />;
          case 'quote':
            return (
              <blockquote key={k} className="ai-md-quote">
                {renderLinesWithBreaks(block.lines, k)}
              </blockquote>
            );
          case 'latex_table':
            return renderTabularBlock(block, k);
          case 'table':
            return (
              <div key={k} className="ai-md-table-wrap">
                <table className="ai-md-table">
                  <thead>
                    <tr>
                      {block.headers.map((h, ci) => (
                        <th
                          key={`${k}-th-${ci}`}
                          style={{ textAlign: block.alignments?.[ci] || 'left' }}
                        >
                          {renderInline(h, `${k}-th-${ci}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, ri) => (
                      <tr key={`${k}-tr-${ri}`}>
                        {block.headers.map((_, ci) => (
                          <td
                            key={`${k}-td-${ri}-${ci}`}
                            style={{ textAlign: block.alignments?.[ci] || 'left' }}
                          >
                            {renderInline(row[ci] ?? '', `${k}-td-${ri}-${ci}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'ul':
          case 'ol':
            return renderListBlock(block, k);
          case 'paragraph':
          default:
            return <p key={k}>{renderLinesWithBreaks(block.lines, k)}</p>;
        }
      })}
      {isAnimating && <span className="ai-md-cursor" aria-hidden="true" />}
    </div>
  );
}
