/**
 * Pure rich-text utilities for inline formatting spans (`runs`) and lists.
 *
 * Keeps `el.text` as plain text so existing saved projects, thumbnails, copy/paste,
 * and legacy blocks remain 100% backward-compatible.
 *
 * Each run has the shape:
 *   { start: number, end: number, bold?: boolean, italic?: boolean, color?: string, highlight?: string | null }
 *
 * Indices are UTF-16 code unit offsets matching HTMLTextAreaElement selectionStart / selectionEnd.
 */

export const HIGHLIGHT_COLORS = [
  { id: 'yellow', value: 'rgba(255, 235, 59, 0.48)', swatch: '#FDE047', label: 'Yellow highlight' },
  { id: 'green', value: 'rgba(110, 231, 183, 0.46)', swatch: '#6EE7B7', label: 'Green highlight' },
  { id: 'pink', value: 'rgba(249, 168, 212, 0.48)', swatch: '#F9A8D4', label: 'Pink highlight' },
  { id: 'cyan', value: 'rgba(103, 232, 249, 0.46)', swatch: '#67E8F9', label: 'Cyan highlight' },
];

const BULLET_PREFIX = '• ';
const BULLET_RE = /^(\s*)•(?:\s(.*)|$)/;
const NUMBER_RE = /^(\s*)(\d+)\.(?:\s(.*)|$)/;

export function getBaseTextStyle(el) {
  return {
    bold: Boolean(el?.bold),
    italic: Boolean(el?.italic),
    color: el?.color || '#111111',
    highlight: null,
  };
}

export function hasInlineRuns(runs) {
  return Array.isArray(runs) && runs.length > 0;
}

function cleanStyleObj(style) {
  const out = {};
  if (typeof style.bold === 'boolean') out.bold = style.bold;
  if (typeof style.italic === 'boolean') out.italic = style.italic;
  if (typeof style.color === 'string' && style.color) out.color = style.color;
  if (typeof style.highlight === 'string' && style.highlight) out.highlight = style.highlight;
  return out;
}

function isEmptyStyle(style) {
  return (
    typeof style.bold !== 'boolean' &&
    typeof style.italic !== 'boolean' &&
    !style.color &&
    !style.highlight
  );
}

function sameStyle(a, b) {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    (a.color || undefined) === (b.color || undefined) &&
    (a.highlight || undefined) === (b.highlight || undefined)
  );
}

function styleDiffFromBase(eff, base) {
  const diff = {};
  if (Boolean(eff.bold) !== Boolean(base.bold)) diff.bold = Boolean(eff.bold);
  if (Boolean(eff.italic) !== Boolean(base.italic)) diff.italic = Boolean(eff.italic);
  const effColor = (eff.color || base.color || '#111111').toLowerCase();
  const baseColor = (base.color || '#111111').toLowerCase();
  if (effColor !== baseColor) diff.color = eff.color || base.color;
  if (eff.highlight) diff.highlight = eff.highlight;
  return diff;
}

/**
 * Normalizes a runs array into sorted, non-overlapping, merged spans clamped to [0, textLength].
 */
export function normalizeRuns(runs, textLength) {
  if (!Array.isArray(runs) || runs.length === 0 || textLength <= 0) return [];

  const valid = [];
  for (const r of runs) {
    if (!r) continue;
    const start = Math.max(0, Math.min(textLength, Math.floor(r.start || 0)));
    const end = Math.max(0, Math.min(textLength, Math.floor(r.end || 0)));
    if (end <= start) continue;
    const style = cleanStyleObj(r);
    if (isEmptyStyle(style)) continue;
    valid.push({ start, end, ...style });
  }
  if (valid.length === 0) return [];

  // Build sweep boundaries so overlaps resolve deterministically (later runs win)
  const pointSet = new Set();
  for (const r of valid) {
    pointSet.add(r.start);
    pointSet.add(r.end);
  }
  const points = Array.from(pointSet).sort((a, b) => a - b);

  const merged = [];
  for (let i = 0; i < points.length - 1; i++) {
    const segStart = points[i];
    const segEnd = points[i + 1];
    if (segEnd <= segStart) continue;
    const style = {};
    for (const r of valid) {
      if (r.start <= segStart && r.end >= segEnd) {
        if (typeof r.bold === 'boolean') style.bold = r.bold;
        if (typeof r.italic === 'boolean') style.italic = r.italic;
        if (r.color) style.color = r.color;
        if (r.highlight) style.highlight = r.highlight;
      }
    }
    if (isEmptyStyle(style)) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.end === segStart && sameStyle(prev, style)) {
      prev.end = segEnd;
    } else {
      merged.push({ start: segStart, end: segEnd, ...style });
    }
  }
  return merged;
}

/**
 * Strips any redundant overrides equal to baseStyle so stored runs stay compact.
 */
function compactRunsAgainstBase(runs, baseStyle, textLength) {
  const segments = buildStyledSegments('x'.repeat(textLength), baseStyle, runs);
  const out = [];
  for (const seg of segments) {
    const diff = styleDiffFromBase(seg, baseStyle);
    if (isEmptyStyle(diff)) continue;
    const prev = out[out.length - 1];
    if (prev && prev.end === seg.start && sameStyle(prev, diff)) {
      prev.end = seg.end;
    } else {
      out.push({ start: seg.start, end: seg.end, ...diff });
    }
  }
  return out;
}

/**
 * Builds contiguous styled segments covering [0, text.length].
 */
export function buildStyledSegments(text, baseStyle, runs) {
  const str = typeof text === 'string' ? text : '';
  const base = {
    bold: Boolean(baseStyle?.bold),
    italic: Boolean(baseStyle?.italic),
    color: baseStyle?.color || '#111111',
    highlight: baseStyle?.highlight || null,
  };
  if (str.length === 0) return [];
  const norm = normalizeRuns(runs, str.length);
  if (norm.length === 0) {
    return [{ start: 0, end: str.length, text: str, ...base }];
  }

  const segments = [];
  let cursor = 0;
  for (const r of norm) {
    if (r.start > cursor) {
      segments.push({
        start: cursor,
        end: r.start,
        text: str.slice(cursor, r.start),
        ...base,
      });
    }
    segments.push({
      start: r.start,
      end: r.end,
      text: str.slice(r.start, r.end),
      bold: typeof r.bold === 'boolean' ? r.bold : base.bold,
      italic: typeof r.italic === 'boolean' ? r.italic : base.italic,
      color: r.color || base.color,
      highlight: r.highlight || null,
    });
    cursor = r.end;
  }
  if (cursor < str.length) {
    segments.push({
      start: cursor,
      end: str.length,
      text: str.slice(cursor),
      ...base,
    });
  }
  return segments;
}

/**
 * Returns the effective style at a single character index.
 */
export function getStyleAtIndex(baseStyle, runs, idx) {
  const base = {
    bold: Boolean(baseStyle?.bold),
    italic: Boolean(baseStyle?.italic),
    color: baseStyle?.color || '#111111',
    highlight: null,
  };
  if (!Array.isArray(runs) || runs.length === 0) return base;
  const eff = { ...base };
  for (const r of runs) {
    if (!r) continue;
    if (r.start <= idx && r.end > idx) {
      if (typeof r.bold === 'boolean') eff.bold = r.bold;
      if (typeof r.italic === 'boolean') eff.italic = r.italic;
      if (r.color) eff.color = r.color;
      if (r.highlight) eff.highlight = r.highlight;
    }
  }
  return eff;
}

/**
 * Resolves the effective toolbar state for the current selection range.
 */
export function getSelectionStyleState(text, baseStyle, runs, start, end) {
  const str = typeof text === 'string' ? text : '';
  const base = getBaseTextStyle(baseStyle);
  const s = Math.max(0, Math.min(str.length, start ?? 0));
  const e = Math.max(s, Math.min(str.length, end ?? s));

  if (e === s) {
    const probe = s > 0 ? s - 1 : 0;
    const eff = str.length > 0 ? getStyleAtIndex(base, runs, probe) : base;
    return { ...eff, hasSelection: false };
  }

  const segments = buildStyledSegments(str, base, runs).filter(
    (seg) => seg.end > s && seg.start < e
  );
  if (segments.length === 0) {
    return { ...base, hasSelection: true };
  }

  const first = segments[0];
  return {
    bold: segments.every((seg) => seg.bold),
    italic: segments.every((seg) => seg.italic),
    color: segments.every((seg) => seg.color?.toLowerCase() === first.color?.toLowerCase())
      ? first.color
      : first.color,
    highlight: segments.every((seg) => seg.highlight === first.highlight)
      ? first.highlight
      : null,
    hasSelection: true,
  };
}

/**
 * Applies a style patch strictly to [start, end) without modifying surrounding characters.
 * Passing `{ highlight: null }` clears highlight only within [start, end).
 */
export function applyStyleToRange(text, baseStyle, runs, start, end, patch) {
  const str = typeof text === 'string' ? text : '';
  const base = getBaseTextStyle(baseStyle);
  const s = Math.max(0, Math.min(str.length, Math.floor(start || 0)));
  const e = Math.max(s, Math.min(str.length, Math.floor(end || 0)));
  if (e <= s || !patch) return normalizeRuns(runs, str.length);

  const existing = buildStyledSegments(str, base, runs);
  const nextRaw = [];

  for (const seg of existing) {
    if (seg.end <= s || seg.start >= e) {
      // Untouched segment outside selection
      nextRaw.push({
        start: seg.start,
        end: seg.end,
        bold: seg.bold,
        italic: seg.italic,
        color: seg.color,
        highlight: seg.highlight || null,
      });
      continue;
    }

    if (seg.start < s) {
      nextRaw.push({
        start: seg.start,
        end: s,
        bold: seg.bold,
        italic: seg.italic,
        color: seg.color,
        highlight: seg.highlight || null,
      });
    }

    const midStart = Math.max(seg.start, s);
    const midEnd = Math.min(seg.end, e);
    if (midEnd > midStart) {
      nextRaw.push({
        start: midStart,
        end: midEnd,
        bold: typeof patch.bold === 'boolean' ? patch.bold : seg.bold,
        italic: typeof patch.italic === 'boolean' ? patch.italic : seg.italic,
        color: typeof patch.color === 'string' && patch.color ? patch.color : seg.color,
        highlight: Object.prototype.hasOwnProperty.call(patch, 'highlight')
          ? patch.highlight || null
          : seg.highlight || null,
      });
    }

    if (seg.end > e) {
      nextRaw.push({
        start: e,
        end: seg.end,
        bold: seg.bold,
        italic: seg.italic,
        color: seg.color,
        highlight: seg.highlight || null,
      });
    }
  }

  return compactRunsAgainstBase(nextRaw, base, str.length);
}

/**
 * Toggles bold or italic strictly on [start, end).
 */
export function toggleInlineStyleOnRange(text, baseStyle, runs, start, end, key) {
  const state = getSelectionStyleState(text, baseStyle, runs, start, end);
  const nextVal = !state[key];
  return {
    runs: applyStyleToRange(text, baseStyle, runs, start, end, { [key]: nextVal }),
    value: nextVal,
  };
}

/**
 * Clears highlight across the entire block (used when no range is selected and user clicks Clear).
 */
export function clearAllHighlights(runs, textLength) {
  const norm = normalizeRuns(runs, textLength);
  const out = [];
  for (const r of norm) {
    const next = { ...r };
    delete next.highlight;
    const style = cleanStyleObj(next);
    if (!isEmptyStyle(style)) {
      out.push({ start: r.start, end: r.end, ...style });
    }
  }
  return normalizeRuns(out, textLength);
}

/**
 * Computes prefix/suffix diff between prevText and nextText and adjusts inline run offsets
 * so formatting stays pinned to the exact characters it was applied to.
 */
export function adjustRunsForTextChange(prevText, nextText, runs, typingStyle = null) {
  const prev = typeof prevText === 'string' ? prevText : '';
  const next = typeof nextText === 'string' ? nextText : '';
  const hasPrevRuns = Array.isArray(runs) && runs.length > 0;
  if (!hasPrevRuns && !typingStyle) return [];
  if (prev === next) return normalizeRuns(runs, next.length);

  // Common prefix
  let p = 0;
  const minLen = Math.min(prev.length, next.length);
  while (p < minLen && prev.charCodeAt(p) === next.charCodeAt(p)) p++;

  // Common suffix (non-overlapping with prefix)
  let s = 0;
  while (
    s < minLen - p &&
    prev.charCodeAt(prev.length - 1 - s) === next.charCodeAt(next.length - 1 - s)
  ) {
    s++;
  }

  const prevEnd = prev.length - s;
  const nextEnd = next.length - s;
  const insertedLen = nextEnd - p;
  const delta = next.length - prev.length;

  const adjusted = [];
  const srcRuns = normalizeRuns(runs, prev.length);

  for (const r of srcRuns) {
    const style = cleanStyleObj(r);
    if (r.end <= p) {
      // Strictly before edit
      adjusted.push({ start: r.start, end: r.end, ...style });
    } else if (r.start >= prevEnd) {
      // Strictly after edit
      adjusted.push({ start: r.start + delta, end: r.end + delta, ...style });
    } else {
      // Overlaps the edited region: keep untouched head and tail
      if (r.start < p) {
        adjusted.push({ start: r.start, end: p, ...style });
      }
      if (r.end > prevEnd) {
        adjusted.push({ start: nextEnd, end: r.end + delta, ...style });
      }
    }
  }

  // Style newly inserted text
  if (insertedLen > 0) {
    if (typingStyle && !isEmptyStyle(cleanStyleObj(typingStyle))) {
      adjusted.push({ start: p, end: nextEnd, ...cleanStyleObj(typingStyle) });
    } else if (p > 0 && srcRuns.length > 0) {
      // Inherit style from character immediately preceding the insertion point
      const prevCharStyle = {};
      for (const r of srcRuns) {
        if (r.start < p && r.end >= p) {
          Object.assign(prevCharStyle, cleanStyleObj(r));
        }
      }
      if (!isEmptyStyle(prevCharStyle)) {
        adjusted.push({ start: p, end: nextEnd, ...prevCharStyle });
      }
    }
  }

  return normalizeRuns(adjusted, next.length);
}

/**
 * Helper: shifts runs when replacing a single contiguous substring [repStart, repEnd) with replacement text.
 */
function shiftRunsForSingleEdit(runs, repStart, repEnd, replacementLen, nextTextLen) {
  if (!Array.isArray(runs) || runs.length === 0) return [];
  const delta = replacementLen - (repEnd - repStart);
  const out = [];
  for (const r of runs) {
    if (!r) continue;
    const style = cleanStyleObj(r);
    if (isEmptyStyle(style)) continue;
    if (r.end <= repStart) {
      out.push({ start: r.start, end: r.end, ...style });
    } else if (r.start >= repEnd) {
      out.push({ start: r.start + delta, end: r.end + delta, ...style });
    } else {
      if (r.start < repStart) {
        out.push({ start: r.start, end: repStart, ...style });
      }
      if (r.end > repEnd) {
        out.push({ start: repStart + replacementLen, end: r.end + delta, ...style });
      }
    }
  }
  return normalizeRuns(out, nextTextLen);
}

function getLineRanges(text) {
  const lines = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      lines.push({ start, end: i, text: text.slice(start, i) });
      start = i + 1;
    }
  }
  lines.push({ start, end: text.length, text: text.slice(start) });
  return lines;
}

function detectLineListKind(lineText) {
  if (BULLET_RE.test(lineText)) return 'bullet';
  if (NUMBER_RE.test(lineText)) return 'number';
  return null;
}

function stripListPrefix(lineText) {
  const bm = lineText.match(BULLET_RE);
  if (bm) {
    const indent = bm[1] || '';
    const prefixLen = indent.length + (lineText.slice(indent.length).startsWith('• ') ? 2 : 1);
    return { indent, prefixLen, body: lineText.slice(prefixLen), kind: 'bullet' };
  }
  const nm = lineText.match(NUMBER_RE);
  if (nm) {
    const indent = nm[1] || '';
    const numStr = nm[2];
    const hasSpace = lineText[indent.length + numStr.length + 1] === ' ';
    const prefixLen = indent.length + numStr.length + 1 + (hasSpace ? 1 : 0);
    return {
      indent,
      prefixLen,
      num: parseInt(numStr, 10),
      body: lineText.slice(prefixLen),
      kind: 'number',
    };
  }
  return { indent: '', prefixLen: 0, body: lineText, kind: null };
}

/**
 * Returns 'bullet', 'number', or null if all non-empty lines in [selStart, selEnd] share that list type.
 */
export function getActiveListType(text, selStart, selEnd) {
  const str = typeof text === 'string' ? text : '';
  const lines = getLineRanges(str);
  const s = Math.max(0, Math.min(str.length, selStart ?? 0));
  const e = Math.max(s, Math.min(str.length, selEnd ?? s));
  const covered = lines.filter((ln) => {
    if (s === e) return s >= ln.start && s <= ln.end;
    return ln.end >= s && ln.start < e;
  });
  const nonEmpty = covered.filter((ln) => ln.text.trim().length > 0);
  if (nonEmpty.length === 0) {
    const fallback = covered[0];
    return fallback ? detectLineListKind(fallback.text) : null;
  }
  const firstKind = detectLineListKind(nonEmpty[0].text);
  if (!firstKind) return null;
  return nonEmpty.every((ln) => detectLineListKind(ln.text) === firstKind) ? firstKind : null;
}

/**
 * Toggles bullet ('• ') or numbered ('1. 2. 3. ') prefixes on the selected lines
 * while accurately shifting inline `runs` offsets so word formatting stays intact.
 */
export function toggleListOnSelection(text, runs, selStart, selEnd, listType) {
  const str = typeof text === 'string' ? text : '';
  const lines = getLineRanges(str);
  const s = Math.max(0, Math.min(str.length, selStart ?? 0));
  const e = Math.max(s, Math.min(str.length, selEnd ?? s));

  const targetIndices = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (s === e ? s >= ln.start && s <= ln.end : ln.end >= s && ln.start < e) {
      targetIndices.push(i);
    }
  }
  if (targetIndices.length === 0) {
    return { text: str, runs: normalizeRuns(runs, str.length), selectionStart: s, selectionEnd: e };
  }

  const nonEmptyTargets = targetIndices.filter((idx) => lines[idx].text.trim().length > 0);
  const checkIndices = nonEmptyTargets.length > 0 ? nonEmptyTargets : targetIndices;
  const shouldRemove = checkIndices.every(
    (idx) => detectLineListKind(lines[idx].text) === listType
  );

  // Build new text while tracking per-line prefix shifts to remap runs accurately
  const lineEdits = []; // { oldStart, oldEnd, oldPrefixEnd, newPrefixLen, newLineStart }
  const outLines = [];
  let newCursor = 0;
  let counter = 1;

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const isTarget = targetIndices.includes(i);
    let newLine = ln.text;
    let oldPrefixEnd = ln.start;
    let newPrefixLen = 0;

    if (isTarget) {
      const parsed = stripListPrefix(ln.text);
      const bodyIsEmpty = parsed.body.trim().length === 0;
      const shouldFormatLine = !bodyIsEmpty || targetIndices.length === 1;

      if (shouldRemove) {
        if (parsed.kind === listType) {
          newLine = `${parsed.indent}${parsed.body}`;
          oldPrefixEnd = ln.start + parsed.prefixLen;
          newPrefixLen = parsed.indent.length;
        }
      } else if (shouldFormatLine) {
        const leadingSpaces = parsed.kind ? parsed.indent : (ln.text.match(/^(\s*)/)?.[1] || '');
        const cleanBody = parsed.kind ? parsed.body : ln.text.slice(leadingSpaces.length);
        const marker = listType === 'bullet' ? BULLET_PREFIX : `${counter++}. `;
        newLine = `${leadingSpaces}${marker}${cleanBody}`;
        oldPrefixEnd = ln.start + (parsed.kind ? parsed.prefixLen : leadingSpaces.length);
        newPrefixLen = leadingSpaces.length + marker.length;
      }
    }

    lineEdits.push({
      oldStart: ln.start,
      oldEnd: ln.end,
      oldPrefixEnd,
      newLineStart: newCursor,
      newPrefixLen,
    });
    outLines.push(newLine);
    newCursor += newLine.length + 1;
  }

  const nextText = outLines.join('\n');

  // Remap every run across each line's body accurately
  let nextRuns = [];
  if (Array.isArray(runs) && runs.length > 0) {
    const mapped = [];
    for (const r of normalizeRuns(runs, str.length)) {
      const style = cleanStyleObj(r);
      for (const ed of lineEdits) {
        const lineBodyStart = ed.oldPrefixEnd;
        const lineBodyEnd = ed.oldEnd;
        const ovStart = Math.max(r.start, lineBodyStart);
        const ovEnd = Math.min(r.end, lineBodyEnd);
        if (ovEnd > ovStart) {
          const shift = ed.newLineStart + ed.newPrefixLen - lineBodyStart;
          mapped.push({
            start: ovStart + shift,
            end: ovEnd + shift,
            ...style,
          });
        }
        // Preserve newline spans cleanly if needed
        const nlPos = ed.oldEnd;
        if (r.start <= nlPos && r.end > nlPos && nlPos < str.length) {
          const newNlPos = ed.newLineStart + (ed.newPrefixLen + (ed.oldEnd - ed.oldPrefixEnd));
          mapped.push({ start: newNlPos, end: newNlPos + 1, ...style });
        }
      }
    }
    nextRuns = normalizeRuns(mapped, nextText.length);
  }

  // Remap selection start & end neatly
  const mapOffset = (pos, isEnd) => {
    for (const ed of lineEdits) {
      if (pos >= ed.oldStart && pos <= ed.oldEnd) {
        if (pos < ed.oldPrefixEnd) {
          return ed.newLineStart + (isEnd ? ed.newPrefixLen : Math.min(pos - ed.oldStart, ed.newPrefixLen));
        }
        return ed.newLineStart + ed.newPrefixLen + (pos - ed.oldPrefixEnd);
      }
    }
    return Math.min(nextText.length, pos);
  };

  return {
    text: nextText,
    runs: nextRuns,
    selectionStart: mapOffset(s, false),
    selectionEnd: mapOffset(e, true),
  };
}

/**
 * Auto-continues (or exits when empty) bullet and numbered lists on Enter.
 * Returns null if the active line is not a list item.
 */
export function handleListEnter(text, runs, caretStart, caretEnd) {
  const str = typeof text === 'string' ? text : '';
  const s = Math.max(0, Math.min(str.length, caretStart ?? 0));
  const e = Math.max(s, Math.min(str.length, caretEnd ?? s));
  const lines = getLineRanges(str);
  const lineIdx = lines.findIndex((ln) => s >= ln.start && s <= ln.end);
  if (lineIdx === -1) return null;

  const ln = lines[lineIdx];
  const parsed = stripListPrefix(ln.text);
  if (!parsed.kind) return null;

  // Don't interfere if user pressed Enter before the end of the prefix itself
  if (s < ln.start + parsed.prefixLen) return null;

  // Empty list item -> exit the list cleanly
  if (parsed.body.trim().length === 0 && s === e) {
    const repStart = ln.start + parsed.indent.length;
    const repEnd = ln.end;
    const nextText = str.slice(0, repStart) + str.slice(repEnd);
    const nextRuns = shiftRunsForSingleEdit(runs, repStart, repEnd, 0, nextText.length);
    return { text: nextText, runs: nextRuns, caret: repStart };
  }

  // Continue list with next bullet or incremented number
  const nextMarker =
    parsed.kind === 'bullet' ? `${parsed.indent}${BULLET_PREFIX}` : `${parsed.indent}${parsed.num + 1}. `;
  const insert = `\n${nextMarker}`;
  let nextText = str.slice(0, s) + insert + str.slice(e);
  let nextRuns = shiftRunsForSingleEdit(runs, s, e, insert.length, nextText.length);
  const nextCaret = s + insert.length;

  // If numbered list, renumber any immediately following numbered lines with the same indent
  if (parsed.kind === 'number') {
    const afterLines = getLineRanges(nextText);
    let expectedNum = parsed.num + 2;
    let totalShift = 0;
    const baseText = nextText;
    let workingText = nextText;
    let workingRuns = nextRuns;

    for (let i = lineIdx + 2; i < afterLines.length; i++) {
      const aLn = afterLines[i];
      const nm = aLn.text.match(NUMBER_RE);
      if (!nm || (nm[1] || '') !== parsed.indent) break;
      const oldNumStr = nm[2];
      const newNumStr = String(expectedNum++);
      if (oldNumStr !== newNumStr) {
        const repStart = aLn.start + parsed.indent.length + totalShift;
        const repEnd = repStart + oldNumStr.length;
        workingText = workingText.slice(0, repStart) + newNumStr + workingText.slice(repEnd);
        workingRuns = shiftRunsForSingleEdit(
          workingRuns,
          repStart,
          repEnd,
          newNumStr.length,
          workingText.length
        );
        totalShift += newNumStr.length - oldNumStr.length;
      }
    }
    if (workingText !== baseText) {
      nextText = workingText;
      nextRuns = workingRuns;
    }
  }

  return { text: nextText, runs: nextRuns, caret: nextCaret };
}
