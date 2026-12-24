import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { provideTestTranslations } from '../../../testing';
import { Entity, Path } from '../../core/models';
import { Facts } from './insight';
import { InsightCard } from './insight-card';

const ENTITY = {
  label: 'Compound',
  id: 'DB00331',
  name: 'Metformin',
  labels: ['Compound'],
  properties: { name: 'Metformin' },
  degree: 140,
  relationships: [{ type: 'BINDS', direction: 'out', neighbor_label: 'Gene', count: 12 }],
} satisfies Entity;

const PATH = {
  length: 1,
  nodes: [
    { label: 'Compound', id: 'DB00331', name: 'Metformin' },
    { label: 'Gene', id: '5563', name: 'PRKAA2' },
  ],
  relationships: [{ type: 'BINDS', direction: 'out' }],
} satisfies Path;

const READING = {
  headline: 'A compound with many recorded side effects',
  points: ['It binds twelve genes.', 'It treats three diseases.'],
  caution: 'Counts reflect what was reported.',
};

const ASK = 'Have the assistant read this';

/** A page showing the card, so that changing the facts goes through the input. */
@Component({
  imports: [InsightCard],
  template: `<app-insight-card [facts]="facts()" />`,
})
class Host {
  readonly facts = signal<Facts>({ task: 'briefing', entity: ENTITY });
}

describe('InsightCard', () => {
  async function open() {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTestTranslations()],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    /**
     * Clicks a button and lets the effects run. Stability is not awaited here: the request
     * the click starts is still pending, and waiting for it would never return.
     */
    function press(label: string) {
      const buttons = [...element.querySelectorAll('button')];
      buttons.find((button) => button.textContent?.includes(label))!.click();
      fixture.detectChanges();
    }

    return { fixture, http, element, press, text: () => element.textContent ?? '' };
  }

  it('sends nothing until the reading is asked for', async () => {
    const { http, text } = await open();
    http.expectNone('/agent/insight');
    expect(text()).toContain(ASK);
    // The invitation says what the reading would cover on this kind of view.
    expect(text()).toContain('What this entity is connected to');
  });

  it('sends the facts of the view and shows what comes back', async () => {
    const { fixture, http, press, text } = await open();
    press(ASK);

    const request = http.expectOne('/agent/insight');
    expect(request.request.body.facts).toEqual({ task: 'briefing', entity: ENTITY });
    expect(request.request.body.language).toBe('en');

    request.flush(READING);
    await fixture.whenStable();
    expect(text()).toContain(READING.headline);
    expect(text()).toContain(READING.points[1]);
    expect(text()).toContain(READING.caution);
    http.verify();
  });

  it('puts the card back to its button when the view changes', async () => {
    const { fixture, http, press, text } = await open();
    press(ASK);
    http.expectOne('/agent/insight').flush(READING);
    await fixture.whenStable();

    fixture.componentInstance.facts.set({ task: 'path', path: PATH });
    await fixture.whenStable();

    // A reading belongs to the figures it was given: no stale text, and no new request.
    expect(text()).not.toContain(READING.headline);
    expect(text()).toContain('What this chain of relationships says');
    http.expectNone('/agent/insight');
  });

  it('reports a reading the service could not write', async () => {
    const { fixture, http, press, text } = await open();
    press(ASK);
    http
      .expectOne('/agent/insight')
      .flush({ detail: { reason: 'unavailable' } }, { status: 503, statusText: 'Unavailable' });
    await fixture.whenStable();
    expect(text()).toContain('The reading could not be written');
  });
});
