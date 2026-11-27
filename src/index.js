const vttHeader = /^WEBVTT(?:[ \t].*)?$/;
const timingLine = /^[ \t]*(\S+)[ \t]+-->[ \t]+(\S+)(?:[ \t]+(.*?))?[ \t]*$/;
const srtTimestamp = /^(\d{2,}):([0-5]\d):([0-5]\d),(\d{3})$/;
const vttTimestamp = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const entities = new Map([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"],
  ['AMP', '&'], ['LT', '<'], ['GT', '>'], ['QUOT', '"'],
  ['nbsp', '\u00a0'], ['lrm', '\u200e'], ['rlm', '\u200f'],
  ['copy', '©'], ['COPY', '©'], ['reg', '®'], ['REG', '®'], ['trade', '™'],
  ['cent', '¢'], ['pound', '£'], ['yen', '¥'], ['euro', '€'],
  ['deg', '°'], ['plusmn', '±'], ['times', '×'], ['divide', '÷'],
  ['middot', '·'], ['bull', '•'], ['hellip', '…'], ['ndash', '–'], ['mdash', '—'],
  ['lsquo', '‘'], ['rsquo', '’'], ['ldquo', '“'], ['rdquo', '”'], ['laquo', '«'], ['raquo', '»'],
  ['aacute', 'á'], ['Aacute', 'Á'], ['eacute', 'é'], ['Eacute', 'É'],
  ['ntilde', 'ñ'], ['Ntilde', 'Ñ'], ['ouml', 'ö'], ['Ouml', 'Ö'],
]);

export const DEFAULT_LIMITS = Object.freeze({
  maxCps: 20,
  maxLineLength: 42,
  minDurationMs: 500,
  maxDurationMs: 7000,
  minCueGapMs: 0,
  minShotGapMs: 80,
});

function timestamp(value, format) {
  const match = (format === 'srt' ? srtTimestamp : vttTimestamp).exec(value);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const ms = hours * 3_600_000 + Number(match[2]) * 60_000 + Number(match[3]) * 1000 + Number(match[4]);
  return Number.isSafeInteger(ms) ? ms : null;
}

function readTiming(line, format) {
  const match = timingLine.exec(line);
  if (!match) return null;
  const startMs = timestamp(match[1], format);
  const endMs = timestamp(match[2], format);
  if (startMs === null || endMs === null) return null;
  return { startMs, endMs, settings: match[3] ?? '' };
}

/** Parse subtitle text into recoverable cues and line-numbered diagnostics. */
export function parseSubtitles(text, { format = 'auto' } = {}) {
  if (typeof text !== 'string') throw new TypeError('Subtitle input must be a string.');
  if (!['auto', 'srt', 'vtt'].includes(format)) throw new RangeError('format must be auto, srt or vtt.');
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  if (format === 'auto') format = vttHeader.test(lines[0]) ? 'vtt' : 'srt';
  const isBlank = format === 'vtt' ? (line) => line === '' : (line) => /^[ \t]*$/.test(line);
  const cues = [];
  const issues = [];
  let cursor = 0;
  let blockEnd = 0;

  if (format === 'vtt') {
    if (!vttHeader.test(lines[0]) || lines[0].includes('-->')) {
      issues.push({ code: 'VTT_HEADER', severity: 'error', line: 1, message: 'Expected a WEBVTT header.' });
    }
    if (vttHeader.test(lines[0])) {
      cursor = 1;
      while (cursor < lines.length && !isBlank(lines[cursor]) && !lines[cursor].includes('-->')) cursor += 1;
      if (cursor < lines.length && !isBlank(lines[cursor])) {
        issues.push({ code: 'VTT_HEADER_SEPARATOR', severity: 'error', line: cursor + 1, message: 'Add a blank line after the WebVTT header.' });
      }
    }
  }

  while (cursor < lines.length) {
    if (isBlank(lines[cursor])) {
      cursor += 1;
      continue;
    }
    const start = cursor;
    if (blockEnd <= start) {
      blockEnd = start + 1;
      while (blockEnd < lines.length && !isBlank(lines[blockEnd])) blockEnd += 1;
    }
    cursor = blockEnd;
    const first = lines[start];
    if (format === 'vtt' && /^NOTE(?:[ \t]|$)/.test(first)) continue;

    const hasId = !first.includes('-->') && (format === 'vtt' || /^[ \t]*\d+[ \t]*$/.test(first));
    const timing = start + Number(hasId);
    const times = timing < cursor ? readTiming(lines[timing], format) : null;
    if (!times) {
      if (format === 'vtt' && /^(?:STYLE|REGION)[ \t]*$/.test(first)) continue;
      issues.push({
        code: 'CUE_TIMING', severity: 'error', line: Math.min(timing + 1, cursor),
        message: 'Expected valid ' + format.toUpperCase() + ' cue timestamps.',
      });
      continue;
    }
    for (let next = timing + 1; next < cursor; next += 1) {
      if (!lines[next].includes('-->') || !readTiming(lines[next], format)) continue;
      const hasSubRipId = format === 'srt' && next > timing + 1 && /^[ \t]*\d+[ \t]*$/.test(lines[next - 1]);
      cursor = next - Number(hasSubRipId);
      issues.push({
        code: 'CUE_SEPARATOR', severity: 'error', line: cursor + 1,
        message: 'Separate cues with a blank line.',
      });
      break;
    }
    cues.push({
      index: cues.length + 1,
      id: hasId ? first.trim() : null,
      line: timing + 1,
      ...times,
      textLines: lines.slice(timing + 1, cursor),
    });
  }
  return { format, cues, issues };
}

function decodeEntities(text) {
  return text.replace(/&(#(?:[xX][\da-fA-F]+|\d+)|[A-Za-z]+);/g, (entity, name) => {
    if (name[0] !== '#') return entities.get(name) ?? entity;
    const hex = /^#[xX]/.test(name);
    const value = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    if (value < 1 || value > 0x10FFFF || (value >= 0xD800 && value <= 0xDFFF)) return entity;
    return String.fromCodePoint(value);
  });
}

function displayLines(textLines, format) {
  return textLines.flatMap((line) => {
    const withoutTags = format === 'vtt'
      ? line.replace(/<\/?(?:b|i|u|c|ruby|rt|v|lang)(?:\.[^\s<>.]+)*(?:[ \t]+[^<>]+)?>|<(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}>/g, '')
      : line.replace(/<br[ \t]*\/?[ \t]*>/gi, '\n').replace(/<\/?(?:b|i|u|s|font)(?:[ \t]+[^<>]+)?>/gi, '');
    return withoutTags.split('\n').map((part) => decodeEntities(part)
      .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/\s+/gu, ' ').trim());
  });
}

function characterCount(text) {
  if (/^[\x20-\x7e]*$/.test(text)) return text.length;
  let count = 0;
  for (const segment of segmenter.segment(text)) count += 1;
  return count;
}

function integerLimit(value, name, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(name + ' must be a safe integer of at least ' + min + '.');
  }
}

function nearestCut(sortedCuts, time) {
  let low = 0;
  let high = sortedCuts.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (sortedCuts[middle] < time) low = middle + 1;
    else high = middle;
  }
  const before = sortedCuts[low - 1];
  const after = sortedCuts[low];
  if (before === undefined) return after;
  if (after === undefined) return before;
  return time - before <= after - time ? before : after;
}

/** Check cue timing, readability, overlaps, and proximity to supplied shot cuts. */
export function lintSubtitles(text, {
  format = 'auto',
  maxCps = DEFAULT_LIMITS.maxCps,
  maxLineLength = DEFAULT_LIMITS.maxLineLength,
  minDurationMs = DEFAULT_LIMITS.minDurationMs,
  maxDurationMs = DEFAULT_LIMITS.maxDurationMs,
  minCueGapMs = DEFAULT_LIMITS.minCueGapMs,
  minShotGapMs = DEFAULT_LIMITS.minShotGapMs,
  shotCutsMs = [],
} = {}) {
  if (!Number.isFinite(maxCps) || maxCps <= 0) throw new RangeError('maxCps must be a positive finite number.');
  integerLimit(maxLineLength, 'maxLineLength', 1);
  integerLimit(minDurationMs, 'minDurationMs');
  integerLimit(maxDurationMs, 'maxDurationMs', Math.max(1, minDurationMs));
  integerLimit(minCueGapMs, 'minCueGapMs');
  integerLimit(minShotGapMs, 'minShotGapMs');
  if (!Array.isArray(shotCutsMs)) throw new TypeError('shotCutsMs must be an array.');
  for (const cut of shotCutsMs) integerLimit(cut, 'shot cut');
  const cuts = [...new Set(shotCutsMs)].sort((a, b) => a - b);

  const parsed = parseSubtitles(text, { format });
  const { issues } = parsed;
  const report = (cue, code, severity, message, details = {}) => {
    issues.push({ code, severity, line: cue.line, cueIndex: cue.index, message, ...details });
  };

  if (parsed.cues.length === 0 && issues.length === 0) {
    issues.push({ code: 'NO_CUES', severity: 'error', line: 1, message: 'No subtitle cues found.' });
  }

  let previous = null;
  const cues = parsed.cues.map((cue) => {
    const visibleLines = displayLines(cue.textLines, parsed.format);
    const lineLengths = visibleLines.map(characterCount);
    const characters = lineLengths.reduce((sum, count) => sum + count, 0);
    const durationMs = cue.endMs - cue.startMs;
    const cps = durationMs > 0 ? characters * 1000 / durationMs : null;

    if (characters === 0) report(cue, 'EMPTY_TEXT', 'warning', 'Cue has no visible text.');
    lineLengths.forEach((count, index) => {
      if (count > maxLineLength) {
        report(cue, 'LINE_LENGTH', 'warning', 'Visible line exceeds the character limit.', {
          textLine: index + 1, actual: count, limit: maxLineLength,
        });
      }
    });
    if (durationMs <= 0) {
      report(cue, 'CUE_DURATION', 'error', 'Cue end must be later than its start.', { actual: durationMs });
      return { ...cue, visibleLines, lineLengths, characters, durationMs, cps };
    }

    if (previous && cue.startMs < previous.startMs) {
      report(cue, 'OUT_OF_ORDER', 'error', 'Cue starts before the previous cue in file order.', {
        relatedCueIndex: previous.index,
      });
    }
    previous = cue;
    if (durationMs < minDurationMs) {
      report(cue, 'SHORT_DURATION', 'warning', 'Cue is shorter than the minimum duration.', { actual: durationMs, limit: minDurationMs });
    }
    if (durationMs > maxDurationMs) {
      report(cue, 'LONG_DURATION', 'warning', 'Cue exceeds the maximum duration.', { actual: durationMs, limit: maxDurationMs });
    }
    if (characters * 1000 > maxCps * durationMs) {
      report(cue, 'CPS', 'warning', 'Cue exceeds the reading-speed limit.', { actual: cps, limit: maxCps });
    }
    if (cuts.length > 0 && minShotGapMs > 0) {
      for (const [boundary, timeMs] of [['start', cue.startMs], ['end', cue.endMs]]) {
        const shotMs = nearestCut(cuts, timeMs);
        const gap = Math.abs(shotMs - timeMs);
        if (gap > 0 && gap < minShotGapMs) {
          report(cue, 'SHOT_GAP', 'warning', 'Cue ' + boundary + ' is too close to a shot cut.', {
            boundary, shotMs, actual: gap, limit: minShotGapMs,
          });
        }
      }
    }
    return { ...cue, visibleLines, lineLengths, characters, durationMs, cps };
  });

  const timeline = cues.filter((cue) => cue.durationMs > 0).sort((a, b) => a.startMs - b.startMs || a.index - b.index);
  let frontier = null;
  for (const cue of timeline) {
    if (frontier) {
      const gap = cue.startMs - frontier.endMs;
      if (gap < 0) {
        report(cue, 'OVERLAP', 'error', 'Cue overlaps an earlier cue.', {
          relatedCueIndex: frontier.index,
          actual: Math.min(cue.endMs, frontier.endMs) - cue.startMs,
        });
      } else if (gap < minCueGapMs) {
        report(cue, 'CUE_GAP', 'warning', 'Gap from the previous cue is too short.', {
          relatedCueIndex: frontier.index, actual: gap, limit: minCueGapMs,
        });
      }
    }
    if (!frontier || cue.endMs > frontier.endMs) frontier = cue;
  }

  issues.sort((a, b) => a.line - b.line);
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  return {
    format: parsed.format, cues, issues,
    summary: { cues: cues.length, errors, warnings: issues.length - errors },
  };
}
