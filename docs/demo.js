import { DEFAULT_LIMITS, lintSubtitles } from './lib.js';

const byId = (id) => document.getElementById(id);
const form = byId('qc-form');
const status = byId('status');
const results = byId('results');
const rowLimit = 100;
const samples = {
  srt: `1
00:00:01,000 --> 00:00:02,545
We need to reach the station before the last train leaves.

2
00:00:02,510 --> 00:00:04,600
<i>Which platform?</i>

3
00:00:05,200 --> 00:00:06,800
Platform three.`,
  vtt: `WEBVTT

NOTE Cut sheet times are 2500 and 5200 ms.

station
00:01.000 --> 00:02.545 align:start
<c.radio>We need to reach the station before the last train leaves.</c>

question
00:02.510 --> 00:04.600
<v Sam>Which platform?

answer
00:05.200 --> 00:06.800
Platform three.`,
};
const units = {
  CPS: ' CPS', LINE_LENGTH: ' chars', SHORT_DURATION: ' ms', LONG_DURATION: ' ms',
  CUE_DURATION: ' ms', CUE_GAP: ' ms', SHOT_GAP: ' ms', OVERLAP: ' ms',
};

function node(tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function issueRow(issue) {
  const { severity, code, line, cueIndex, relatedCueIndex, textLine, shotMs, actual, limit, message } = issue;
  const row = node('li', '', severity);
  row.append(node('strong', code + ' · ' + severity));
  const location = 'Line ' + line + (cueIndex === undefined ? '' : ' · Cue ' + cueIndex)
    + (textLine === undefined ? '' : ' · Text row ' + textLine);
  row.append(node('span', location, 'location'));
  const evidence = [];
  if (actual !== undefined) evidence.push('Measured ' + (code === 'CPS' ? actual.toFixed(2) : actual) + units[code]);
  if (limit !== undefined) evidence.push('limit ' + limit + units[code]);
  if (relatedCueIndex !== undefined) evidence.push('related cue ' + relatedCueIndex);
  if (shotMs !== undefined) evidence.push('cut at ' + shotMs + ' ms');
  row.append(node('p', message + (evidence.length ? ' ' + evidence.join(', ') + '.' : '')));
  return row;
}

function cueRow(cue) {
  const row = document.createElement('tr');
  const label = node('th', String(cue.index));
  label.scope = 'row';
  row.append(
    label,
    node('td', cue.visibleLines.join('\n'), 'cue-text'),
    node('td', cue.cps === null ? '—' : cue.cps.toFixed(2)),
    node('td', cue.lineLengths.join(' / ') || '—'),
  );
  return row;
}

function updateLimit(id, count, label) {
  const note = byId(id);
  note.hidden = count <= rowLimit;
  note.textContent = 'Showing the first ' + rowLimit + ' of ' + count + ' ' + label + '.';
}

function run(event) {
  event?.preventDefault();
  const data = new FormData(form);
  try {
    const cutTokens = data.get('cuts').trim().split(/[\s,]+/).filter(Boolean);
    if (cutTokens.some((token) => !/^\d+$/.test(token))) throw new Error('Enter shot cuts as whole milliseconds.');
    const options = { format: data.get('format'), shotCutsMs: cutTokens.map(Number) };
    for (const name of Object.keys(DEFAULT_LIMITS)) options[name] = Number(data.get(name));
    const report = lintSubtitles(data.get('subtitle'), options);
    const { cues, errors, warnings } = report.summary;
    status.classList.remove('error');
    status.textContent = report.format.toUpperCase() + ' · ' + cues + ' cues · ' + errors + ' errors · ' + warnings + ' warnings';
    byId('issues').replaceChildren(...report.issues.slice(0, rowLimit).map(issueRow));
    byId('cue-rows').replaceChildren(...report.cues.slice(0, rowLimit).map(cueRow));
    updateLimit('issue-limit', report.issues.length, 'diagnostics');
    updateLimit('cue-limit', cues, 'cues');
    results.hidden = false;
  } catch (error) {
    status.textContent = error.message;
    status.classList.add('error');
    results.hidden = true;
  }
}

function loadSample(format) {
  form.elements.subtitle.value = samples[format];
  form.elements.format.value = 'auto';
  form.elements.cuts.value = '2500, 5200';
  if (form.reportValidity()) run();
}

for (const [name, limit] of Object.entries(DEFAULT_LIMITS)) form.elements[name].value = limit;
byId('sample-srt').addEventListener('click', () => loadSample('srt'));
byId('sample-vtt').addEventListener('click', () => loadSample('vtt'));
form.addEventListener('submit', run);
loadSample('srt');
