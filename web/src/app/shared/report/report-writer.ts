import { Injectable, inject } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';

import { formatDate, numberFormat } from '../numbers';
import { Report, ReportFormat, ReportTable, fileName, printable, sheetNames } from './report';

/**
 * Writes a report as a PDF or as a workbook, in the browser.
 *
 * Neither library is in the application bundle: each one is fetched the first time a
 * report is asked for, which is rare and deliberate. Together they weigh more than every
 * view of the application put together, and most sessions never download anything.
 *
 * The work happens in the page rather than on the server. The figures are already here,
 * and asking the API for them again would mean running the repurposing search a second
 * time, which takes a minute, and adding a document library to an image that serves JSON.
 */
@Injectable({ providedIn: 'root' })
export class ReportWriter {
  private readonly transloco = inject(TranslocoService);

  async write(report: Report, format: ReportFormat): Promise<void> {
    const on = new Date();
    const name = fileName(report, format, on);
    if (format === 'pdf') {
      await this.pdf(report, name, on);
    } else {
      await this.excel(report, name, on);
    }
  }

  /**
   * A printable document: a header band, then each section as a heading, its sentence and
   * its table, with the report's name and the page number at the foot of every page and
   * the caveat at the end.
   *
   * The colours are the application's light theme, fixed. A document is printed on white
   * paper whatever the theme of the screen it was asked from.
   */
  private async pdf(report: Report, name: string, on: Date): Promise<void> {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]);

    const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
    const page = { width: doc.internal.pageSize.getWidth(), height: 842 };
    const margin = 48;
    const width = page.width - margin * 2;
    let y = margin;

    /** Moves to the next page when what comes next would not fit on this one. */
    const room = (needed: number) => {
      if (y + needed > page.height - margin - FOOTER) {
        doc.addPage();
        y = margin;
      }
    };

    const paragraph = (text: string, size: number, color: number[], weight = 'normal') => {
      doc.setFont('helvetica', weight).setFontSize(size).setTextColor(color[0], color[1], color[2]);
      const lines = doc.splitTextToSize(printable(text), width) as string[];
      room(lines.length * size * LINE);
      doc.text(lines, margin, y + size * 0.85);
      y += lines.length * size * LINE;
    };

    // Header: the accent rule, who wrote it, the title, what it is about.
    doc.setFillColor(...ACCENT).rect(margin, y, width, 3, 'F');
    y += 18;
    paragraph(this.text('report.by').toUpperCase(), 8, MUTED, 'bold');
    y += 4;
    paragraph(report.title, 20, INK, 'bold');
    y += 2;
    paragraph(report.subject, 13, ACCENT_TEXT);
    if (report.summary) {
      y += 6;
      paragraph(report.summary, 10, MUTED);
    }
    y += 2;
    paragraph(this.text('report.generated', { date: formatDate(on) }), 9, MUTED);
    y += 14;

    for (const section of report.sections) {
      // Room for the heading, its sentence and the first rows of its table before any of
      // it is drawn: a heading alone at the foot of a page reads as a mistake.
      room(OPENING);
      y += 10;
      paragraph(section.title, 12.5, ACCENT_TEXT, 'bold');
      y += 3;
      if (section.lead) {
        paragraph(section.lead, 10.5, INK);
      }
      if (section.note) {
        y += 2;
        paragraph(section.note, 9, MUTED);
      }
      if (section.table?.rows.length) {
        y += 8;
        autoTable(doc, {
          head: [section.table.columns.map((column) => printable(column.title))],
          body: section.table.rows.map((row) => row.map((cell) => printable(this.cell(cell)))),
          startY: y,
          margin: { left: margin, right: margin, bottom: margin + FOOTER },
          styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 5, textColor: INK },
          headStyles: { fillColor: ACCENT_SOFT, textColor: ACCENT_TEXT, fontStyle: 'bold' },
          alternateRowStyles: { fillColor: STRIPE },
          columnStyles: Object.fromEntries(
            section.table.columns.map((column, index) => [
              index,
              // A column of figures takes the width of its figures and no more; the text
              // columns share what is left.
              column.numeric
                ? { halign: 'right' as const, cellWidth: 'wrap' as const }
                : { halign: 'left' as const },
            ]),
          ),
        });
        const table = (doc as { lastAutoTable?: { finalY: number } }).lastAutoTable;
        y = (table?.finalY ?? y) + 6;
      }
    }

    if (report.caveat) {
      y += 12;
      room(50);
      doc.setFillColor(...ACCENT_SOFT).rect(margin, y, width, 1, 'F');
      y += 10;
      paragraph(report.caveat, 9, MUTED, 'italic');
    }

    // Page numbers last: the total is only known once every page exists.
    const pages = doc.getNumberOfPages();
    for (let index = 1; index <= pages; index++) {
      doc.setPage(index);
      doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(MUTED[0], MUTED[1], MUTED[2]);
      doc.text(printable(report.title), margin, page.height - margin + 14);
      doc.text(
        this.text('report.page', { page: index, total: pages }),
        page.width - margin,
        page.height - margin + 14,
        { align: 'right' },
      );
    }

    doc.save(name);
  }

  /**
   * A workbook: a cover sheet with the title and the sentences, then one sheet per table.
   *
   * Numbers are written as numbers, not as the formatted strings the screen shows, so a
   * column can be summed or sorted on arrival. That is the reason to offer this format at
   * all; a reader who only wants to look at the figures already has the PDF.
   */
  private async excel(report: Report, name: string, on: Date): Promise<void> {
    // The browser entry: the package also ships a Node one, which would pull in the
    // file-system zipper rather than the one that hands back a download.
    const { default: writeXlsxFile } = await import('write-excel-file/browser');

    const tables = report.sections.filter((section) => section.table?.rows.length);
    const names = sheetNames([this.text('report.sheet'), ...tables.map((table) => table.title)]);

    const cover: Row[] = [
      [{ value: report.title, fontWeight: 'bold', fontSize: 16, textColor: INK_HEX }],
      [{ value: report.subject, fontSize: 12, textColor: ACCENT_HEX }],
      ...(report.summary ? [[{ value: report.summary, wrap: true }]] : []),
      [{ value: this.text('report.generated', { date: formatDate(on) }), textColor: MUTED_HEX }],
      [],
      ...report.sections.flatMap<Row>((section) => [
        [{ value: section.title, fontWeight: 'bold' }],
        ...(section.lead ? [[{ value: section.lead, wrap: true } as const]] : []),
        ...(section.note ? [[{ value: section.note, wrap: true, textColor: MUTED_HEX }]] : []),
        [],
      ]),
      ...(report.caveat
        ? [[{ value: report.caveat, wrap: true, fontStyle: 'italic', textColor: MUTED_HEX }]]
        : []),
    ];

    await writeXlsxFile(
      [
        { sheet: names[0], data: cover, columns: [{ width: 100 }] },
        ...tables.map((section, index) => ({
          sheet: names[index + 1],
          ...this.sheet(section.table as ReportTable),
        })),
      ],
      // No worker: the application's content security policy allows scripts from its own
      // origin only, and the worker these files would be zipped in comes from a blob URL.
      { worker: false },
    ).toFile(name);
  }

  /** One table as a sheet: a bold heading row, then the values with their own types. */
  private sheet(table: ReportTable): { data: Row[]; columns: { width: number }[] } {
    const head: Row = table.columns.map((column) => ({
      value: column.title,
      fontWeight: 'bold' as const,
      backgroundColor: ACCENT_SOFT_HEX,
      textColor: ACCENT_HEX,
      align: column.numeric ? ('right' as const) : ('left' as const),
    }));
    const body = table.rows.map<Row>((row) =>
      row.map((cell) =>
        typeof cell === 'number'
          ? { value: cell, type: Number, format: Number.isInteger(cell) ? '#,##0' : '#,##0.00' }
          : { value: String(cell), type: String },
      ),
    );
    const columns = table.columns.map((column, index) => ({
      width: Math.min(
        60,
        Math.max(
          12,
          column.title.length + 4,
          ...table.rows.map((row) => String(row[index] ?? '').length + 2),
        ),
      ),
    }));
    return { data: [head, ...body], columns };
  }

  /** A figure as the screen writes it, so a PDF and the view never disagree. */
  private cell(value: string | number): string {
    return typeof value === 'number'
      ? numberFormat({ maximumFractionDigits: 2 }).format(value)
      : value;
  }

  private text(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate(key, params);
  }
}

/** A row of the workbook, loosely typed: the library's own types are only on its import. */
type Row = Record<string, unknown>[];

/** The light theme of the application, fixed: a document is printed on white paper. */
const ACCENT: [number, number, number] = [79, 70, 229];
const ACCENT_TEXT: [number, number, number] = [67, 56, 202];
const ACCENT_SOFT: [number, number, number] = [238, 240, 255];
const STRIPE: [number, number, number] = [249, 250, 252];
const INK: [number, number, number] = [16, 24, 40];
const MUTED: [number, number, number] = [71, 84, 103];

const ACCENT_HEX = '#4338CA';
const ACCENT_SOFT_HEX = '#EEF0FF';
const INK_HEX = '#101828';
const MUTED_HEX = '#475467';

/** Points between the baselines of two lines, as a multiple of the font size. */
const LINE = 1.35;
/** Space kept at the foot of every page for the report name and the page number. */
const FOOTER = 20;
/** What a section needs before it may start a page: its heading, a sentence, a few rows. */
const OPENING = 150;
