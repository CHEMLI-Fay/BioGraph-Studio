import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { provideTestSession } from '../../../testing';
import { Workspace } from '../../core/workspace';
import { AnswerText, absorbNames } from './answer-text';
import { GraphNode } from './conversations';

const ENTITIES = new Map<string, GraphNode>([
  ['Compound:DB00331', { label: 'Compound', id: 'DB00331', name: 'Metformin' }],
  ['Disease:DOID:9352', { label: 'Disease', id: 'DOID:9352', name: 'type 2 diabetes mellitus' }],
  ['Passage:PMID:111', { label: 'Passage', id: 'PMID:111', name: 'Metformin in diabetes' }],
  ['Passage:DOID:9352', { label: 'Passage', id: 'DOID:9352', name: 'type 2 diabetes mellitus' }],
]);

describe('absorbNames', () => {
  it('moves the name written before a citation into it', () => {
    expect(absorbNames('Metformin [[Compound:DB00331]] treats it.', ENTITIES)).toBe(
      '[[Compound:DB00331|Metformin]] treats it.',
    );
    expect(absorbNames('the drug metformin [[Compound:DB00331]]', ENTITIES)).toBe(
      'the drug [[Compound:DB00331|metformin]]',
    );
  });

  it('leaves the citation alone when the words before it are not the name', () => {
    for (const text of [
      'Normetformin [[Compound:DB00331]]',
      '**Metformin** [[Compound:DB00331]]',
    ]) {
      expect(absorbNames(text, ENTITIES)).toBe(text);
    }
  });
});

describe('AnswerText', () => {
  function render(text: string, streaming = false): HTMLElement {
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideTestSession()] });
    const fixture = TestBed.createComponent(AnswerText);
    fixture.componentRef.setInput('text', text);
    fixture.componentRef.setInput('entities', ENTITIES);
    fixture.componentRef.setInput('streaming', streaming);
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  it('renders Markdown, with the cited entities the tools returned as chips', () => {
    const element = render(
      '**Metformin** [[Compound:DB00331]] treats:\n\n' +
        '- type 2 diabetes mellitus [[Disease:DOID:9352]]\n' +
        '- a disease no tool returned [[Disease:DOID:0]]',
    );
    expect(element.querySelector('strong')?.textContent).toBe('Metformin');
    const chips = [...element.querySelectorAll('button.entity')].map((chip) => [
      chip.textContent?.trim(),
      chip.getAttribute('aria-label'),
    ]);
    // A name in bold stays in the text: its citation shows the photograph alone.
    expect(chips).toEqual([
      ['', 'Metformin'],
      ['type 2 diabetes mellitus', null],
    ]);
    expect(element.querySelector('li:last-child')?.textContent?.trim()).toBe(
      'a disease no tool returned',
    );
  });

  it('links the cited passages to where they can be read', () => {
    const element = render('It lowers glucose [[Passage:PMID:111]] [[Passage:DOID:9352]].');
    const links = [...element.querySelectorAll('a.source')].map((link) => [
      link.textContent,
      link.getAttribute('href'),
      link.getAttribute('title'),
    ]);
    expect(links).toEqual([
      ['PMID 111', 'https://pubmed.ncbi.nlm.nih.gov/111/', 'Metformin in diabetes'],
      ['DO', 'https://disease-ontology.org/?id=DOID%3A9352', 'type 2 diabetes mellitus'],
    ]);
  });

  it('adds no space around the chips', () => {
    const element = render('Metformin [[Compound:DB00331]], a biguanide, treats it.');
    expect(element.querySelector('p')?.textContent).toBe('Metformin, a biguanide, treats it.');
  });

  it('opens the page of a cited entity in a new tab', () => {
    const element = render('Metformin [[Compound:DB00331]]');
    const open = vi.spyOn(TestBed.inject(Workspace), 'open').mockImplementation(() => undefined);
    element.querySelector<HTMLButtonElement>('button.entity')!.click();
    expect(open).toHaveBeenCalledWith('/entities/Compound/DB00331', { newTab: true });
  });

  it('hides a citation still being written', () => {
    expect(render('Metformin [[Compound:DB0', true).textContent?.trim()).toBe('Metformin');
  });
});
