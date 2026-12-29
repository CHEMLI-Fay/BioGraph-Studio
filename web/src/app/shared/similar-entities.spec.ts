import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { provideTestTranslations } from '../../testing';
import { GraphApi } from '../core/graph-api';
import { EntityKey, EntityRef, SimilarEntities as Page } from '../core/models';
import { SimilarEntities } from './similar-entities';

function row(name: string, score: number, connections: string[] = []) {
  return { entity: { label: 'Gene', id: name, name }, score, importance: 1, connections };
}

/** Three genes well apart from one another, one of them a direct neighbour. */
const SPREAD: Page = {
  comparable: true,
  items: [row('EP300', 0.865, ['INTERACTS']), row('DAXX', 0.74), row('MYC', 0.62)],
};

/** The failure the caution line exists for: all three within a thousandth. */
const CROWDED: Page = {
  comparable: true,
  items: [row('heart', 0.998), row('adrenal gland', 0.9978), row('lung', 0.9975)],
};

@Component({
  imports: [SimilarEntities],
  template: `<app-similar-entities [entity]="entity()" (picked)="chosen.set($event)" />`,
})
class Host {
  readonly entity = signal<EntityKey>({ label: 'Gene', id: '672' });
  readonly chosen = signal<EntityRef | null>(null);
}

describe('SimilarEntities', () => {
  const similar = vi.fn(() => of(SPREAD));

  async function open() {
    TestBed.configureTestingModule({
      providers: [{ provide: GraphApi, useValue: { similar } }, provideTestTranslations()],
    });
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return { fixture, page: fixture.nativeElement as HTMLElement };
  }

  const rows = (page: HTMLElement) =>
    [...page.querySelectorAll('.similar li button')].map((button) => ({
      name: button.querySelector('.similar-name')!.textContent!.trim(),
      detail: button.querySelector('.faint')!.textContent!.trim(),
      width: (button.querySelector('.bar > span') as HTMLElement).style.width,
      percent: button.querySelector('.count')!.textContent!.trim(),
    }));

  beforeEach(() => similar.mockClear());

  it('asks for the entity it was given and ranks what comes back', async () => {
    const { page } = await open();

    expect(similar).toHaveBeenCalledWith('Gene', '672', 8);
    // The bar runs over the half of the scale that means anything: 0.5 is unrelated, so
    // a score of 0.74 fills it not three quarters but just under half.
    expect(rows(page)).toEqual([
      { name: 'EP300', detail: 'Connected by INTERACTS', width: '73%', percent: '87%' },
      { name: 'DAXX', detail: 'Not connected to it', width: '48%', percent: '74%' },
      { name: 'MYC', detail: 'Not connected to it', width: '24%', percent: '62%' },
    ]);
  });

  it('hands the chosen entity to whoever is showing the card', async () => {
    const { fixture, page } = await open();

    page.querySelector<HTMLButtonElement>('.similar li button')!.click();
    expect(fixture.componentInstance.chosen()).toEqual({
      label: 'Gene',
      id: 'EP300',
      name: 'EP300',
    });
  });

  it('warns when the entities are not told apart, however high their scores', async () => {
    similar.mockReturnValueOnce(of(CROWDED));
    const { page } = await open();

    expect(page.textContent).toContain('these ten are barely told apart');
  });

  it('says a page well spread out is ordered, rather than warning about it', async () => {
    const { page } = await open();

    expect(page.textContent).not.toContain('barely told apart');
  });

  it('explains an entity with no neighbourhood instead of showing an empty list', async () => {
    similar.mockReturnValueOnce(of({ comparable: false, items: [] }));
    const { page } = await open();

    expect(page.textContent).toContain('no neighbourhood to compare');
    expect(page.querySelectorAll('.similar li')).toHaveLength(0);
  });
});
