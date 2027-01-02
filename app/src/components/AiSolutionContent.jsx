import React, { Fragment, useMemo } from 'react';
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
        nodes.push(
          <MathSpan key={`${keyPrefix}-dm-${seq++}`} expr={str.slice(i + 2, closeIdx)} display />
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // Display math \[...\]
    if (str.startsWith('\\[', i)) {
      const closeIdx = str.indexOf('\\]', i + 2);
      if (closeIdx !== -1 && closeIdx > i + 2) {
        flushBuf();
        nodes.push(
          <MathSpan key={`${keyPrefix}-bm-${seq++}`} expr={str.slice(i + 2, closeIdx)} display />
        );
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

    // Escaped punctuation (including \$)
    if (ch === '\\' && i + 1 < str.length && ESCAPABLE_CHARS.has(str[i + 1])) {
      buf += str[i + 1];
      i += 2;
      continue;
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

function isTableSeparator(line) {
  return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line.trim());
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map(cell => cell.trim());
}

const ORDERED_ITEM_RE = /^\s*(\d+)[.)]\s+(.*)$/;
const UNORDERED_ITEM_RE = /^\s*[-*•]\s+(.*)$/;
const HEADING_RE = /^(#{1,4})\s+(.+)$/;
const HR_RE = /^([-*_])(?:\s*\1){2,}\s*$/;

function isBlockStarter(line, nextLine) {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('```')) return true;
  if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) return true;
  if (HEADING_RE.test(trimmed)) return true;
  if (HR_RE.test(trimmed)) return true;
  if (trimmed.startsWith('>')) return true;
  if (UNORDERED_ITEM_RE.test(line)) return true;
  if (ORDERED_ITEM_RE.test(line)) return true;
  if (trimmed.includes('|') && nextLine && isTableSeparator(nextLine)) return true;
  return false;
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
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: 'code', content: codeLines.join('\n') });
      continue;
    }

    // Display math block $$...$$
    if (trimmed.startsWith('$$')) {
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        blocks.push({ type: 'math', expr: trimmed.slice(2, -2) });
        i++;
        continue;
      }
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
      blocks.push({ type: 'math', expr: mathLines.join('\n') });
      continue;
    }

    // Display math block \[...\]
    if (trimmed.startsWith('\\[')) {
      if (trimmed.length > 4 && trimmed.endsWith('\\]')) {
        blocks.push({ type: 'math', expr: trimmed.slice(2, -2) });
        i++;
        continue;
      }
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
      blocks.push({ type: 'math', expr: mathLines.join('\n') });
      continue;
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

    // Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Unordered list
    if (UNORDERED_ITEM_RE.test(line)) {
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(UNORDERED_ITEM_RE);
        if (m) {
          items.push([m[1]]);
          i++;
          while (
            i < lines.length &&
            /^\s{2,}\S/.test(lines[i]) &&
            !UNORDERED_ITEM_RE.test(lines[i]) &&
            !ORDERED_ITEM_RE.test(lines[i])
          ) {
            items[items.length - 1].push(lines[i].trim());
            i++;
          }
          continue;
        }
        break;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    const firstOrdered = line.match(ORDERED_ITEM_RE);
    if (firstOrdered) {
      const start = Number(firstOrdered[1]) || 1;
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(ORDERED_ITEM_RE);
        if (m) {
          items.push([m[2]]);
          i++;
          while (
            i < lines.length &&
            /^\s{2,}\S/.test(lines[i]) &&
            !ORDERED_ITEM_RE.test(lines[i]) &&
            !UNORDERED_ITEM_RE.test(lines[i])
          ) {
            items[items.length - 1].push(lines[i].trim());
            i++;
          }
          continue;
        }
        break;
      }
      blocks.push({ type: 'ol', start, items });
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

export default function AiSolutionContent({ text }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);

  return (
    <div className="ai-md">
      {blocks.map((block, idx) => {
        const k = `b-${idx}`;
        switch (block.type) {
          case 'heading': {
            const Tag = `h${Math.min(4, Math.max(1, block.level))}`;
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
              <pre key={k} className="ai-md-pre">
                <code>{block.content}</code>
              </pre>
            );
          case 'hr':
            return <hr key={k} className="ai-md-hr" />;
          case 'quote':
            return (
              <blockquote key={k} className="ai-md-quote">
                {renderLinesWithBreaks(block.lines, k)}
              </blockquote>
            );
          case 'table':
            return (
              <div key={k} className="ai-md-table-wrap">
                <table className="ai-md-table">
                  <thead>
                    <tr>
                      {block.headers.map((h, ci) => (
                        <th key={`${k}-th-${ci}`}>{renderInline(h, `${k}-th-${ci}`)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, ri) => (
                      <tr key={`${k}-tr-${ri}`}>
                        {block.headers.map((_, ci) => (
                          <td key={`${k}-td-${ri}-${ci}`}>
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
            return (
              <ul key={k} className="ai-md-ul">
                {block.items.map((itemLines, ii) => (
                  <li key={`${k}-li-${ii}`} className="ai-md-li">
                    {renderLinesWithBreaks(itemLines, `${k}-li-${ii}`)}
                  </li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={k} start={block.start} className="ai-md-ol">
                {block.items.map((itemLines, ii) => (
                  <li key={`${k}-li-${ii}`} className="ai-md-li">
                    {renderLinesWithBreaks(itemLines, `${k}-li-${ii}`)}
                  </li>
                ))}
              </ol>
            );
          case 'paragraph':
          default:
            return <p key={k}>{renderLinesWithBreaks(block.lines, k)}</p>;
        }
      })}
    </div>
  );
}
