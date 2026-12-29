import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { provideTestTranslations } from '../../../testing';
import { GlossaryData, GlossarySheet } from './glossary-sheet';

describe('GlossarySheet', () => {
  let fixture: ComponentFixture<GlossarySheet>;

  async function open(data: GlossaryData = {}) {
    TestBed.configureTestingModule({
      providers: [
        provideTestTranslations(),
        { provide: DialogRef, useValue: { close: () => undefined } },
        { provide: DIALOG_DATA, useValue: data },
      ],
    });
    fixture = TestBed.createComponent(GlossarySheet);
    await fixture.whenStable();
  }

  async function search(text: string) {
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  }

  const terms = () =>
    [...fixture.nativeElement.querySelectorAll('dt')].map((term) => term.textContent.trim());

  it('defines the words of the graph, of its analysis and every type of entity', async () => {
    await open();
    expect(fixture.nativeElement.querySelectorAll('h2')).toHaveLength(4);
    expect(terms()).toContain('PageRank');
    expect(terms()).toContain('Biological process');
    expect(terms()).toContain('Structural embedding');
    expect(terms()).toHaveLength(15 + 11);
  });

  it('filters on terms and definitions, whatever the case', async () => {
    await open();
    await search('LOUVAIN');
    expect(terms()).toEqual(['Community', 'Louvain method']);

    await search('nothing like this');
    expect(fixture.nativeElement.textContent).toContain('No term matches "nothing like this".');
  });

  it('highlights the term it was opened for', async () => {
    await open({ term: 'pagerank' });
    const current = fixture.nativeElement.querySelector('.current');
    expect(current.querySelector('dt').textContent.trim()).toBe('PageRank');
  });
});
