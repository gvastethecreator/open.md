/**
 * Pure rich-Read HTML builders for companion formats.
 * Invalid/large inputs degrade safely (plain + warning banner).
 */

export const DEFAULT_CSV_ROW_CAP = 500;
export const DEFAULT_CSV_COL_CAP = 200;
export const DEFAULT_JSON_NODE_CAP = 2000;
const MAX_JSON_NODE_CAP = 10_000;
const MAX_JSON_DEPTH = 32;
const STRUCTURED_LINE_CAP = 500;
const PLAIN_TEXT_CHAR_CAP = 256 * 1024;

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function banner(message, tone = 'warning') {
  return `<p class="format-read-banner format-read-banner--${tone}" role="status">${escapeHtml(message)}</p>`;
}

function plainPre(source, { language = null, warning = null } = {}) {
  const langClass = language ? ` language-${escapeHtml(language)}` : '';
  const head = warning ? banner(warning) : '';
  return `${head}<pre class="format-read-plain" data-plain-text="true" data-full-document-highlight="true"><code class="${langClass.trim()}">${escapeHtml(source)}</code></pre>`;
}

function wrapRich(inner, { format, warning = null } = {}) {
  const head = warning ? banner(warning) : '';
  return `${head}<div class="format-read format-read--${escapeHtml(format || 'text')}" data-format-read="${escapeHtml(format || 'text')}">${inner}</div>`;
}

function renderJsonNode(value, depth, state) {
  state.count += 1;
  if (value === null) return '<span class="json-null">null</span>';
  if (typeof value === 'boolean') return `<span class="json-bool">${value}</span>`;
  if (typeof value === 'number') return `<span class="json-number">${escapeHtml(String(value))}</span>`;
  if (typeof value === 'string') return `<span class="json-string">"${escapeHtml(value)}"</span>`;

  if (Array.isArray(value)) {
    if (value.length === 0) return '<span class="json-array">[]</span>';
    if (depth >= MAX_JSON_DEPTH) {
      state.truncated = true;
      state.depthLimited = true;
      return `<span class="json-truncated">… (${value.length} items)</span>`;
    }
    const items = [];
    for (let index = 0; index < value.length; index += 1) {
      if (state.count >= state.nodeCap) {
        if (!state.truncated) items.push('<li class="json-truncated">…</li>');
        state.truncated = true;
        break;
      }
      items.push(`<li class="json-item"><span class="json-index">${index}</span>${renderJsonNode(value[index], depth + 1, state)}</li>`);
    }
    return `<details class="json-collapsible" ${depth < 2 ? 'open' : ''}><summary>Array (${value.length})</summary><ul class="json-array">${items.join('')}</ul></details>`;
  }

  if (typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length === 0) return '<span class="json-object">{}</span>';
    if (depth >= MAX_JSON_DEPTH) {
      state.truncated = true;
      state.depthLimited = true;
      return `<span class="json-truncated">… (${keys.length} keys)</span>`;
    }
    const items = [];
    for (const key of keys) {
      if (state.count >= state.nodeCap) {
        if (!state.truncated) items.push('<li class="json-truncated">…</li>');
        state.truncated = true;
        break;
      }
      items.push(`<li class="json-item"><span class="json-key">${escapeHtml(key)}</span>${renderJsonNode(value[key], depth + 1, state)}</li>`);
    }
    return `<details class="json-collapsible" ${depth < 2 ? 'open' : ''}><summary>Object (${keys.length})</summary><ul class="json-object">${items.join('')}</ul></details>`;
  }

  return `<span class="json-unknown">${escapeHtml(String(value))}</span>`;
}

/**
 * @returns {{ html: string, warning: string | null, mode: 'rich' | 'plain' }}
 */
export function renderJsonRead(source, { nodeCap = DEFAULT_JSON_NODE_CAP } = {}) {
  const text = typeof source === 'string' ? source : '';
  const cap = Math.min(MAX_JSON_NODE_CAP, Math.max(1, Math.floor(Number(nodeCap) || DEFAULT_JSON_NODE_CAP)));
  try {
    const value = JSON.parse(text);
    const state = { count: 0, nodeCap: cap, truncated: false, depthLimited: false };
    const tree = renderJsonNode(value, 0, state);
    const warning = state.truncated
      ? (state.count >= cap
        ? `Showing the first ${cap} JSON values.`
        : `Nested JSON depth capped at ${MAX_JSON_DEPTH} levels.`)
      : null;
    return {
      html: wrapRich(tree, { format: 'json', warning }),
      warning,
      mode: 'rich',
      truncated: state.truncated,
    };
  } catch {
    const truncated = text.length > PLAIN_TEXT_CHAR_CAP;
    const warning = 'Invalid JSON — showing plain text. Edit mode can still fix the source.'
      + (truncated ? ` Showing the first ${PLAIN_TEXT_CHAR_CAP} characters for performance.` : '');
    return {
      html: plainPre(text.slice(0, PLAIN_TEXT_CHAR_CAP), { language: 'json', warning }),
      warning,
      mode: 'plain',
      truncated,
    };
  }
}

function parseCsvRows(source, rowCap, colCap = DEFAULT_CSV_COL_CAP) {
  const text = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!text) return { rows: [], rowCount: 0, colTruncated: false };

  const rows = [];
  let rowCount = 0;
  let colTruncated = false;
  let row = [];
  let cell = '';
  let inQuotes = false;
  let hasContent = false;

  const commitCell = () => {
    if (row.length < colCap) row.push(cell);
    else colTruncated = true;
    cell = '';
  };

  const finishRow = () => {
    commitCell();
    rowCount += 1;
    if (rows.length < rowCap) rows.push(row);
    row = [];
    hasContent = false;
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      hasContent = true;
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      hasContent = true;
    } else if (ch === ',') {
      hasContent = true;
      commitCell();
    } else if (ch === '\n') {
      finishRow();
    } else {
      hasContent = true;
      cell += ch;
    }
  }

  if (hasContent || row.length > 0) {
    finishRow();
  }
  return { rows, rowCount, colTruncated };
}

/**
 * @returns {{ html: string, warning: string | null, mode: 'rich' | 'plain', rowCount: number, truncated: boolean }}
 */
export function renderCsvRead(source, { rowCap = DEFAULT_CSV_ROW_CAP, colCap = DEFAULT_CSV_COL_CAP } = {}) {
  const text = typeof source === 'string' ? source : '';
  const cap = Math.max(1, Math.floor(Number(rowCap) || DEFAULT_CSV_ROW_CAP));
  const maxCols = Math.max(1, Math.floor(Number(colCap) || DEFAULT_CSV_COL_CAP));
  const { rows, rowCount, colTruncated } = parseCsvRows(text, cap, maxCols);
  if (rowCount === 0) {
    return {
      html: wrapRich('<p class="format-read-empty">Empty CSV</p>', { format: 'csv' }),
      warning: null,
      mode: 'rich',
      rowCount: 0,
      truncated: false,
    };
  }

  const rowTruncated = rowCount > cap;
  const truncated = rowTruncated || colTruncated;
  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const header = rows[0] || [];
  const body = rows.slice(1);

  const headCells = Array.from({ length: colCount }, (_, i) => (
    `<th scope="col">${escapeHtml(header[i] ?? '')}</th>`
  )).join('');
  const bodyHtml = body.map((row) => {
    const cells = Array.from({ length: colCount }, (_, i) => (
      `<td>${escapeHtml(row[i] ?? '')}</td>`
    )).join('');
    return `<tr>${cells}</tr>`;
  }).join('');

  const warnings = [];
  if (rowTruncated) warnings.push(`Showing first ${cap} of ${rowCount} rows for performance.`);
  if (colTruncated) warnings.push(`Columns capped at ${maxCols}.`);
  const warning = warnings.length > 0 ? warnings.join(' ') : null;

  const table = `<div class="format-read-table-wrap"><table class="format-read-table"><thead><tr>${headCells}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`;
  return {
    html: wrapRich(table, { format: 'csv', warning }),
    warning,
    mode: 'rich',
    rowCount,
    truncated,
  };
}

/**
 * Structured-ish view for INI/YAML/TOML/env: section headings + key lines.
 * Never throws; falls back to plain for pathological input.
 */
export function renderStructuredTextRead(source, { format = 'ini' } = {}) {
  const text = typeof source === 'string' ? source : '';
  if (!text.trim()) {
    return {
      html: wrapRich('<p class="format-read-empty">Empty file</p>', { format }),
      warning: null,
      mode: 'rich',
    };
  }

  try {
    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const truncated = lines.length > STRUCTURED_LINE_CAP;
    const warning = truncated ? `Showing first ${STRUCTURED_LINE_CAP} of ${lines.length} lines for performance.` : null;
    const parts = [];
    let buffer = [];

    const flushBuffer = () => {
      if (buffer.length === 0) return;
      const body = buffer.map((line) => {
        const trimmed = line.trim();
        const indent = format === 'yaml' ? line.length - line.trimStart().length : 0;
        const indentation = indent ? ` style="padding-inline-start: ${indent}ch"` : '';
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) {
          return `<div class="struct-comment">${escapeHtml(line)}</div>`;
        }
        let split = -1;
        let sep = ':';
        if (format === 'yaml') {
          if (!trimmed.startsWith('-')) {
            const colonSpace = trimmed.indexOf(': ');
            if (colonSpace > 0) split = colonSpace;
            else if (trimmed.endsWith(':') && trimmed.length > 1 && !trimmed.includes('://')) {
              split = trimmed.length - 1;
            }
          }
        } else {
          const eq = trimmed.indexOf('=');
          const colon = trimmed.indexOf(':');
          const validColon = colon > 0 && !trimmed.slice(colon).startsWith('://');
          if (eq > 0 && (!validColon || eq < colon)) {
            split = eq;
            sep = '=';
          } else if (validColon) {
            split = colon;
            sep = ':';
          }
        }
        if (split > 0) {
          const key = trimmed.slice(0, split).trim();
          const value = trimmed.slice(split + 1).trim();
          return `<div class="struct-kv"${indentation}><span class="struct-key">${escapeHtml(key)}</span><span class="struct-sep">${sep}</span><span class="struct-value">${escapeHtml(value)}</span></div>`;
        }
        return `<div class="struct-line"${indentation}>${escapeHtml(format === 'yaml' ? trimmed : line)}</div>`;
      }).join('');
      parts.push(`<div class="struct-block">${body}</div>`);
      buffer = [];
    };

    const allowSections = format === 'ini' || format === 'toml';
    for (const line of lines.slice(0, STRUCTURED_LINE_CAP)) {
      const section = allowSections && line.match(/^\s*(?:\[\[([^\]]+)\]\]|\[([^\]]+)\])\s*$/);
      if (section) {
        flushBuffer();
        parts.push(`<h3 class="struct-section">${escapeHtml(section[1] || section[2])}</h3>`);
        continue;
      }
      buffer.push(line);
    }
    flushBuffer();

    return {
      html: wrapRich(parts.join(''), { format, warning }),
      warning,
      mode: 'rich',
      truncated,
    };
  } catch {
    const warning = 'Could not structure this file — showing plain text.';
    return {
      html: plainPre(text, { warning }),
      warning,
      mode: 'plain',
    };
  }
}

/**
 * Build Read HTML for a companion format from source (frontend enhancement).
 * Markdown and image are handled elsewhere.
 */
export function buildCompanionReadHtml(source, format, options = {}) {
  switch (format) {
    case 'json':
      return renderJsonRead(source, options);
    case 'csv':
      return renderCsvRead(source, options);
    case 'yaml':
    case 'toml':
    case 'ini':
    case 'env':
      return renderStructuredTextRead(source, { format });
    default:
      return {
        html: plainPre(source, {
          language: options.highlightLanguage || null,
        }),
        warning: null,
        mode: 'plain',
      };
  }
}
