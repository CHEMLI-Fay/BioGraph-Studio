import { Report, fileName, printable, sheetNames } from './report';

const ON = new Date('2026-12-29T17:00:00Z');

function report(title: string, subject: string): Report {
  return { title, subject, sections: [] };
}

describe('fileName', () => {
  it('writes a name an operating system will take, whatever the subject holds', () => {
    expect(fileName(report('Repurposing hypotheses', "Alzheimer's disease"), 'pdf', ON)).toBe(
      'biograph-repurposing-hypotheses-alzheimer-s-disease-2026-12-29.pdf',
    );
  });

  it('drops accents rather than leaving them in the name', () => {
    expect(fileName(report('Fiche', 'Maladie d’Alzheimer, précoce'), 'excel', ON)).toBe(
      'biograph-fiche-maladie-d-alzheimer-precoce-2026-12-29.xlsx',
    );
  });

  it('cuts a long subject without ending on a hyphen', () => {
    const name = fileName(report('Record', 'a'.repeat(40) + ' ' + 'b'.repeat(60)), 'pdf', ON);

    expect(name.endsWith('-2026-12-29.pdf')).toBe(true);
    expect(name).not.toContain('--');
  });

  it('still names a file when nothing survives the cleaning', () => {
    expect(fileName(report('...', '???'), 'pdf', ON)).toBe('biograph-report-2026-12-29.pdf');
  });
});

describe('sheetNames', () => {
  it('keeps short titles as they are', () => {
    expect(sheetNames(['Report', 'Ranking', 'Evidence'])).toEqual([
      'Report',
      'Ranking',
      'Evidence',
    ]);
  });

  it('removes the characters Excel refuses and cuts at 31', () => {
    const [name] = sheetNames(['Links: source/target [all]*?']);

    expect(name).toBe('Links  source target  all');
  });

  it('numbers a title that repeats once truncated, which Excel would refuse', () => {
    const titles = ['Entities by number of relationships', 'Entities by number of relations'];

    const [first, second] = sheetNames(titles);

    expect(first).toBe('Entities by number of relations');
    expect(second).not.toBe(first);
    expect(second.endsWith(' 2')).toBe(true);
  });
});

describe('printable', () => {
  it('spells out the arrows the font cannot write', () => {
    expect(printable('Gene \u2192 Biological process')).toBe('Gene -> Biological process');
  });

  it('keeps accents and the typographic characters the font does carry', () => {
    expect(printable('Maladie d\u2019Alzheimer \u2014 pr\u00e9coce')).toBe(
      'Maladie d\u2019Alzheimer \u2014 pr\u00e9coce',
    );
  });

  it('writes the spaces French groups thousands with as plain spaces', () => {
    expect(printable('45\u202f158 entit\u00e9s, 96\u00a0%')).toBe('45 158 entit\u00e9s, 96 %');
  });

  it('marks what it cannot write rather than printing noise', () => {
    expect(printable('TGF\u03b2')).toBe('TGF?');
  });
});
