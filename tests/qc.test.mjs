import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lintSubtitles, parseSubtitles } from '../src/index.js';

const srt = (...blocks) => blocks.map(([start, end, ...lines], i) =>
  [i + 1, '00:00:' + start + ' --> 00:00:' + end, ...lines].join('\n')).join('\n\n');

test('SRT parser accepts a BOM, CRLF, numeric IDs, optional IDs and legacy coordinates', () => {
  const result = parseSubtitles('\uFEFF01\r\n00:00:01,000 --> 00:00:03,240 X1:10 X2:40\r\nCut.\r\n\r\n00:00:04,000 --> 00:00:05,000\r\nNext.');
  assert.equal(result.format, 'srt');
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.cues, [
    { index: 1, id: '01', line: 2, startMs: 1000, endMs: 3240, settings: 'X1:10 X2:40', textLines: ['Cut.'] },
    { index: 2, id: null, line: 5, startMs: 4000, endMs: 5000, settings: '', textLines: ['Next.'] },
  ]);
});

test('WebVTT handles header metadata, NOTE, STYLE, REGION, IDs and cue settings', () => {
  const text = '\uFEFFWEBVTT clip\rKind: captions\r\rSTYLE\r::cue { color: lime; }\r\rREGION\rid:top\r\rNOTE ignore --> this\rhello\r\rscene-a\r00:02.001 --> 00:00:03.400 align:start\r<v Ada>One &amp; two.\r\r';
  const parsed = parseSubtitles(text);
  assert.equal(parsed.format, 'vtt');
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.cues[0], {
    index: 1, id: 'scene-a', line: 14, startMs: 2001, endMs: 3400,
    settings: 'align:start', textLines: ['<v Ada>One &amp; two.'],
  });
});

test('WebVTT retains spaces-only and tabs-only cue lines until an empty separator', () => {
  const input = 'WEBVTT\n\n00:01.000 --> 00:02.000\nOne\n  \n\t\nTwo\n\n00:02.000 --> 00:03.000\nNext';
  const result = lintSubtitles(input);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.cues.map(({ textLines, cps }) => [textLines, cps]), [
    [['One', '  ', '\t', 'Two'], 6],
    [['Next'], 4],
  ]);
});

test('WebVTT reads STYLE cue IDs before treating a block as a stylesheet', () => {
  const input = 'WEBVTT\n\nSTYLE\n::cue { color: lime; }\n\nSTYLE  \n00:01.000 --> 00:02.000\nOne\n\nSTYLE chapter\n00:02.000 --> 00:03.000\nTwo';
  const result = parseSubtitles(input);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.cues.map(({ id, textLines }) => [id, textLines]), [
    ['STYLE', ['One']],
    ['STYLE chapter', ['Two']],
  ]);
});

test('malformed timestamp blocks report source lines and preserve subsequent cues', () => {
  const input = 'WEBVTT\n\nbad\n00:61.000 --> 00:02.000\nWrong.\n\ngood\n00:03.000 --> 00:04.500\nRight.';
  const result = lintSubtitles(input);
  assert.equal(result.cues[0].id, 'good');
  assert.deepEqual(result.issues.map(({ code, line }) => [code, line]), [['CUE_TIMING', 4]]);
  assert.equal(parseSubtitles('00:00:00.000 --> 00:00:01.000\nWrong.').issues[0].code, 'CUE_TIMING');
  assert.equal(parseSubtitles('999999999999:00:00,000 --> 999999999999:00:01,000\nOverflow').issues[0].code, 'CUE_TIMING');
});

test('missing VTT header or blank header separator yields a format error', () => {
  const unheaded = parseSubtitles('00:01.000 --> 00:02.000\nHi', { format: 'vtt' });
  assert.equal(unheaded.issues[0].code, 'VTT_HEADER');
  assert.equal(unheaded.cues.length, 1);
  const missingBlank = parseSubtitles('WEBVTT\n00:01.000 --> 00:02.000\nHi');
  assert.equal(missingBlank.issues[0].code, 'VTT_HEADER_SEPARATOR');
  assert.equal(missingBlank.cues.length, 1);
});

test('recognizable cue timings recover when blank separators are missing', () => {
  const input = srt(
    ['01,000', '02,000', 'Left --> right'],
    ['02,000', '03,000', 'Second'],
    ['03,000', '04,000', 'Third'],
  ).replaceAll('\n\n', '\n');
  const report = lintSubtitles(input);
  assert.deepEqual(report.cues.map(({ id, textLines }) => [id, textLines]), [
    ['1', ['Left --> right']], ['2', ['Second']], ['3', ['Third']],
  ]);
  assert.deepEqual(report.issues.map(({ code, line }) => [code, line]), [
    ['CUE_SEPARATOR', 4], ['CUE_SEPARATOR', 7],
  ]);
});

test('CPS counts grapheme clusters and spaces after removing known markup and decoding entities', () => {
  const input = 'WEBVTT\n\n00:01.000 --> 00:02.000\n<v Ada><c.red>A&amp;B</c>  e\u0301 \u{1f469}\u200d\u{1f4bb}<00:01.200>\n\n';
  const report = lintSubtitles(input, { maxCps: 6, maxLineLength: 6 });
  const [cue] = report.cues;
  assert.deepEqual(cue.lineLengths, [7]);
  assert.equal(cue.cps, 7);
  assert.deepEqual(report.issues.map(({ code }) => code), ['LINE_LENGTH', 'CPS']);
  assert.equal(lintSubtitles(input, { maxCps: 7, maxLineLength: 7 }).issues.length, 0);
});

test('common named HTML entities count as rendered characters in WebVTT', () => {
  const input = 'WEBVTT\n\n00:01.000 --> 00:02.000\n&copy; &eacute; &mdash; &trade; &Aacute;';
  const report = lintSubtitles(input, { maxCps: 9, maxLineLength: 9 });
  assert.deepEqual(report.cues[0].visibleLines, ['© é — ™ Á']);
  assert.equal(report.cues[0].cps, 9);
  assert.deepEqual(report.issues, []);
});

test('SRT line breaks count per rendered line and decoded markup remains literal', () => {
  const result = lintSubtitles(srt(['00,000', '02,000', '<i>One</i><BR />&#x1f469;', '&lt;b&gt;']), { maxLineLength: 2 });
  assert.deepEqual(result.cues[0].visibleLines, ['One', '\u{1f469}', '<b>']);
  assert.deepEqual(result.cues[0].lineLengths, [3, 1, 3]);
  assert.deepEqual(result.issues.map(({ textLine }) => textLine), [1, 3]);
});

test('CPS thresholds use the unrounded reading speed', () => {
  const input = srt(['00,000', '01,500', 'abcdefghij']);
  assert.equal(lintSubtitles(input, { maxCps: 6.66 }).issues[0].code, 'CPS');
  assert.deepEqual(lintSubtitles(input, { maxCps: 6.67 }).issues, []);
});

test('duration, empty text and timeline failures have distinct diagnostics', () => {
  const report = lintSubtitles(srt(
    ['04,000', '04,000', '<i></i>'],
    ['02,000', '02,200', 'Hi'],
    ['01,000', '09,000', 'Long cue'],
  ));
  assert.deepEqual(report.issues.map(({ code }) => code), [
    'EMPTY_TEXT', 'CUE_DURATION', 'SHORT_DURATION', 'OVERLAP', 'OUT_OF_ORDER', 'LONG_DURATION',
  ]);
  assert.equal(report.cues[0].cps, null);
  assert.deepEqual(report.summary, { cues: 3, errors: 3, warnings: 3 });
});

test('the timeline frontier detects nested overlaps and uses the actual free gap', () => {
  const report = lintSubtitles(srt(
    ['00,000', '05,000', 'A'],
    ['01,000', '02,000', 'B'],
    ['03,000', '04,000', 'C'],
    ['05,000', '06,000', 'D'],
    ['06,080', '07,000', 'E'],
  ), { minCueGapMs: 80 });
  assert.deepEqual(report.issues.map(({ code, cueIndex, relatedCueIndex, actual }) =>
    [code, cueIndex, relatedCueIndex, actual]), [
    ['OVERLAP', 2, 1, 1000], ['OVERLAP', 3, 1, 1000], ['CUE_GAP', 4, 1, 0],
  ]);
});

test('shot-gap lookup handles cuts before and after edges, duplicates, ties, and exact thresholds', () => {
  const input = srt(
    ['00,900', '01,500', 'A'], ['02,000', '02,600', 'B'],
    ['03,000', '03,600', 'C'], ['04,000', '04,600', 'D'],
  );
  const result = lintSubtitles(input, { shotCutsMs: [3060, 1940, 980, 1480, 4000, 3060, 2940, 4040] });
  assert.deepEqual(result.issues.map(({ code, cueIndex, boundary, shotMs, actual }) =>
    [code, cueIndex, boundary, shotMs, actual]), [
    ['SHOT_GAP', 1, 'end', 1480, 20], ['SHOT_GAP', 2, 'start', 1940, 60], ['SHOT_GAP', 3, 'start', 2940, 60],
  ]);
  assert.deepEqual(lintSubtitles(input, { shotCutsMs: [1100, 2200] }).issues, []);
  assert.deepEqual(lintSubtitles(input, { shotCutsMs: [3060], minShotGapMs: 0 }).issues, []);
});

test('empty tracks are visible and bad option values fail as caller errors', () => {
  assert.equal(lintSubtitles('WEBVTT\n\nNOTE empty').issues[0].code, 'NO_CUES');
  assert.throws(() => lintSubtitles(null), TypeError);
  assert.throws(() => lintSubtitles('', { format: 'ass' }), RangeError);
  for (const options of [
    { maxCps: Infinity }, { maxLineLength: 0 }, { minDurationMs: 7001 },
    { minShotGapMs: -1 }, { minCueGapMs: 0.5 }, { shotCutsMs: [null] },
  ]) assert.throws(() => lintSubtitles('', options), RangeError);
});
