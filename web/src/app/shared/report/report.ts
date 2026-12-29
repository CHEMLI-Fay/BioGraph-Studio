/**
 * What a view hands over when someone asks for its report.
 *
 * Every view that can be downloaded describes itself in this shape, and the two writers
 * turn it into a PDF or a workbook. The shape is deliberately the one the charts already
 * publish: a sentence and a table of the same figures. A view therefore adds a report by
 * naming what it already computes, not by formatting anything a second time.
 *
 * The text arrives translated. The writers never call Transloco, so a report always reads
 * in the language the view was read in.
 */
export interface ReportTable {
  columns: { title: string; numeric?: boolean }[];
  rows: (string | number)[][];
}

export interface ReportSection {
  title: string;
  /** The finding, as a sentence. */
  lead?: string;
  /** A second line, smaller: what the figures do not cover. */
  note?: string;
  table?: ReportTable;
}

export interface Report {
  /** What the document is: "Repurposing hypotheses". */
  title: string;
  /** What it is about: a disease, an entity, a type of entity. */
  subject: string;
  /** One line placing the figures, under the title. */
  summary?: string;
  sections: ReportSection[];
  /** What the report does not prove. Printed last, and never left out. */
  caveat?: string;
}

/** The report's two formats, as the menu offers them. */
export type ReportFormat = 'pdf' | 'excel';

const EXTENSION: Record<ReportFormat, string> = { pdf: 'pdf', excel: 'xlsx' };

/**
 * A file name that survives every operating system: ASCII, lower case, hyphens, dated.
 *
 * Subjects carry apostrophes, accents and commas ("Alzheimer's disease", "maladie
 * d'Alzheimer"), none of which belong in a file name. Accents are decomposed and their
 * marks dropped rather than replaced one by one, so the rule holds for text this
 * application has never seen.
 */
export function fileName(report: Report, format: ReportFormat, on: Date): string {
  const words = [report.title, report.subject]
    .map(slug)
    .filter(Boolean)
    .join('-')
    .slice(0, 80)
    .replace(/-+$/, '');
  return `biograph-${words || 'report'}-${on.toISOString().slice(0, 10)}.${EXTENSION[format]}`;
}

function slug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * A sheet name Excel will accept: at most 31 characters, none of `[]:*?/\`, and never
 * empty. Two sections of one report can be named the same once truncated, which Excel
 * refuses outright, so a repeat is numbered.
 */
export function sheetNames(titles: string[]): string[] {
  const taken = new Set<string>();
  return titles.map((title, index) => {
    const base =
      title
        .replace(/[[\]:*?/\\]/g, ' ')
        .trim()
        .slice(0, 31) || `Sheet ${index + 1}`;
    let name = base;
    for (let suffix = 2; taken.has(name.toLowerCase()); suffix++) {
      name = `${base.slice(0, 28)} ${suffix}`;
    }
    taken.add(name.toLowerCase());
    return name;
  });
}

/**
 * Text a standard PDF font can write.
 *
 * jsPDF encodes the fonts it carries as Windows-1252, and anything outside it comes out
 * as noise rather than as a missing glyph: the arrow between the two ends of a kind of
 * link printed as `!'`. Embedding a Unicode font would add a few hundred kilobytes to
 * carry a handful of characters, so those are spelled out instead and the rest, which
 * this application does not produce, is marked as lost rather than printed as rubbish.
 */
export function printable(text: string): string {
  return (
    text
      // French groups thousands with a narrow no-break space, so every figure in a French
      // report went through here: 45 158 printed as 45?158.
      .replace(/[\u00a0\u2009\u202f]/g, ' ')
      .replace(/\u2192/g, '->')
      .replace(/\u2190/g, '<-')
      .replace(/\u2194/g, '<->')
      .replace(/[^\u0000-\u00ff]/g, (character) =>
        WINDOWS_1252_EXTRAS.includes(character) ? character : '?',
      )
  );
}

/** The characters Windows-1252 adds above Latin-1, which the fonts do carry. */
const WINDOWS_1252_EXTRAS =
  '\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178';
