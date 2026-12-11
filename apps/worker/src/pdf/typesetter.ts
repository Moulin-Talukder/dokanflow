import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export type Weight = 'regular' | 'semibold' | 'bold';
type Script = 'latin' | 'latinExt' | 'bengali';

const WEIGHTS: Readonly<Record<Weight, string>> = { regular: '400', semibold: '600', bold: '700' };

/** Inter for Latin text, Noto Sans Bengali for Bangla and the taka sign, as on the web. */
function fontFile(script: Script, weight: Weight): string {
  const w = WEIGHTS[weight];
  switch (script) {
    case 'latin':
      return require.resolve(`@fontsource/inter/files/inter-latin-${w}-normal.woff`);
    case 'latinExt':
      return require.resolve(`@fontsource/inter/files/inter-latin-ext-${w}-normal.woff`);
    case 'bengali':
      return require.resolve(
        `@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-${w}-normal.woff`,
      );
  }
}

function scriptOf(codePoint: number): Script | null {
  const within = (from: number, to: number) => codePoint >= from && codePoint <= to;
  if (within(0x0980, 0x09fe) || within(0x0964, 0x0965) || within(0x200c, 0x200d)) return 'bengali';
  if (within(0x20, 0x7e) || within(0xa0, 0xff) || within(0x2013, 0x2026)) return 'latin';
  if (within(0x0100, 0x024f) || within(0x1e00, 0x1eff)) return 'latinExt';
  return null;
}

export interface TextRun {
  script: Script;
  text: string;
}

/**
 * Splits text into runs that one font can draw. PDF has no automatic font fallback, so
 * without this "চাল 5 kg" would lose half its letters. Characters no bundled font has
 * (emoji, for example) become "?" instead of silently disappearing.
 */
export function splitRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  for (const char of text.normalize('NFC').replace(/\s+/g, ' ')) {
    const script = scriptOf(char.codePointAt(0) ?? 0);
    const last = runs.at(-1);
    const run = { script: script ?? 'latin', text: script ? char : '?' };
    if (last?.script === run.script) last.text += run.text;
    else runs.push(run);
  }
  return runs;
}

export interface TextStyle {
  size: number;
  weight?: Weight;
  color?: string;
  align?: 'left' | 'center' | 'right';
}

const LINE_HEIGHT = 1.4;

/** Measures, wraps and draws mixed-script text on a PDFKit document. */
export class Typesetter {
  constructor(readonly doc: PDFKit.PDFDocument) {}

  width(text: string, { size, weight = 'regular' }: TextStyle): number {
    return splitRuns(text).reduce(
      (sum, run) =>
        sum + this.doc.font(fontFile(run.script, weight)).fontSize(size).widthOfString(run.text),
      0,
    );
  }

  lineHeight({ size }: TextStyle): number {
    return size * LINE_HEIGHT;
  }

  /** Breaks at spaces; a single word wider than the column is broken by characters. */
  wrap(text: string, width: number, style: TextStyle): string[] {
    const lines: string[] = [];
    let line = '';
    for (const word of text.trim().split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (this.width(candidate, style) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const { segment } of new Intl.Segmenter('bn', { granularity: 'grapheme' }).segment(
        word,
      )) {
        if (line && this.width(line + segment, style) > width) {
          lines.push(line);
          line = '';
        }
        line += segment;
      }
    }
    lines.push(line);
    return lines;
  }

  /** Draws wrapped text in a box whose top-left corner is (x, y); returns its height. */
  text(text: string, x: number, y: number, width: number, style: TextStyle): number {
    const lineHeight = this.lineHeight(style);
    const lines = this.wrap(text, width, style);
    lines.forEach((line, i) => {
      const space = width - this.width(line, style);
      const offset = style.align === 'right' ? space : style.align === 'center' ? space / 2 : 0;
      // All fonts share one baseline, so ৳ sits level with the digits after it.
      const baseline = y + i * lineHeight + lineHeight / 2 + style.size * 0.36;
      let at = x + offset;
      for (const run of splitRuns(line)) {
        this.doc
          .font(fontFile(run.script, style.weight ?? 'regular'))
          .fontSize(style.size)
          .fillColor(style.color ?? '#000000')
          .text(run.text, at, baseline, { lineBreak: false, baseline: 'alphabetic' });
        at += this.doc.widthOfString(run.text);
      }
    });
    return lines.length * lineHeight;
  }

  rule(
    x: number,
    y: number,
    width: number,
    options: { color: string; thickness?: number; dashed?: boolean },
  ): void {
    this.doc
      .save()
      .lineWidth(options.thickness ?? 0.6)
      .strokeColor(options.color);
    if (options.dashed) this.doc.dash(2.5, { space: 2 });
    this.doc
      .moveTo(x, y)
      .lineTo(x + width, y)
      .stroke()
      .restore();
  }
}
