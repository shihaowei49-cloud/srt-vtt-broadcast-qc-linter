# SRT and WebVTT broadcast QC linter

Check subtitle timing, characters per second, line length, overlaps, cue gaps, and shot-cut clearance in Node.js or a browser. The pure ESM module has zero dependencies and an MIT license. [Interactive GitHub Pages demo](https://shihaowei49-cloud.github.io/srt-vtt-broadcast-qc-linter/)

## Quick start

```js
import { lintSubtitles } from './src/index.js';

const text = 'WEBVTT\n\n00:01.000 --> 00:02.000\n<v Ann>Mind the gap.\n';
const report = lintSubtitles(text, { maxCps: 20, minShotGapMs: 80, shotCutsMs: [1040] });

console.log(report.cues[0].cps); // 13
console.log(report.issues[0].code); // SHOT_GAP
console.log(report.issues[0].actual); // 40 milliseconds
```

## API

`parseSubtitles(text, { format = 'auto' } = {})` returns `{ format, cues, issues }`. Choose `srt` or `vtt` to force a parser. Auto-detection uses the `WEBVTT` signature after an optional BOM, and otherwise assumes SRT. The parser handles LF, CRLF, and CR line endings, optional cue IDs, WebVTT NOTE, STYLE and REGION blocks, and timing settings stored as raw strings. Syntax errors carry a 1-based file line. Parsing recovers at later blank-line-delimited blocks and flags recognizable cue timings that lack a blank separator.

`lintSubtitles(text, options)` returns the same fields plus `summary: { cues, errors, warnings }`. Linted cues also contain `visibleLines`, `lineLengths`, `characters`, `durationMs`, and `cps` (`null` for nonpositive durations). Issues have a machine-readable `code`, `severity`, file `line`, and message. Cue issues add a 1-based `cueIndex` and measured values where applicable. `textLine` is a 1-based rendered line inside the cue. Cue timing stays in integer milliseconds. Invalid option values throw.

| Option | Default | Rule |
| --- | ---: | --- |
| `maxCps` | 20 | Visible graphemes divided by cue seconds |
| `maxLineLength` | 42 | Visible graphemes in each rendered line |
| `minDurationMs` | 500 | Positive durations below this value are flagged |
| `maxDurationMs` | 7000 | Durations above this value are flagged |
| `minCueGapMs` | 0 | Minimum free interval between cues, with 0 disabling this check |
| `minShotGapMs` | 80 | Minimum clearance from an unaligned cue edge to its closest cut, with 0 disabling this check |
| `shotCutsMs` | `[]` | Array of whole millisecond edit points on the same timeline |

`DEFAULT_LIMITS` exposes the six numeric defaults. Use the limits in your delivery brief. Equal threshold values pass. Exact cue-to-cut alignment passes. Unaligned starts and ends are checked in both directions, and ties use the earlier cut. Cuts between the two edges are allowed when both edges clear the minimum. Overlaps reference the previous interval that ends latest on the sorted timeline, so a long cue can overlap several shorter cues.

Visible counts include spaces within a line, exclude line breaks and common direction controls, collapse repeated whitespace, and count Unicode grapheme clusters through `Intl.Segmenter`. The count strips known subtitle formatting tags and decodes common and numeric entities. SRT HTML-style `<br>` starts a counted line. The parser preserves raw settings and skips WebVTT styling and region definitions. Styling, on-screen widths, frame conversion, and platform-specific delivery certification are outside these QC rules.

## Develop and demo

Run `node --test` on Node.js 20+. Serve the `docs` directory over HTTP or point a GitHub Pages branch deployment at `/docs`. After editing the library, run `cp src/index.js docs/lib.js`. The demo keeps subtitle text in the tab and renders it as plain text.

- [SubPackQC](https://subpackqc.rowanapps.com/?utm_source=github_oss&utm_medium=repo_pages&utm_campaign=quality_wave_2)
- [SameFontPack](https://samefont.rowanapps.com/?utm_source=github_oss&utm_medium=repo_pages&utm_campaign=quality_wave_2)
