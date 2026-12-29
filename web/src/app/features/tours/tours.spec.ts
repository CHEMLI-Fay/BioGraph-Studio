import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';

import { provideTestSession, provideTestTranslations } from '../../../testing';
import { AssistantDock } from '../assistant/assistant-dock';
import { TOURS, Tours } from './tours';

@Component({ template: '' })
class Blank {}

/** The destinations the tours open, so a step's URL is a navigation the router accepts. */
const ROUTES = [
  { path: 'start', component: Blank },
  { path: 'explore/:label/:id', component: Blank },
  { path: 'entities/:label/:id', component: Blank },
  { path: 'paths', component: Blank },
  { path: 'insights', component: Blank },
  { path: 'hypotheses', component: Blank },
  { path: 'atlas', component: Blank },
];

describe('Tours', () => {
  function setUp(saved: Record<string, unknown> = {}) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(ROUTES),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTestSession(saved),
        provideTestTranslations(),
      ],
    });
    return {
      tours: TestBed.inject(Tours),
      router: TestBed.inject(Router),
      http: TestBed.inject(HttpTestingController),
      // Lets a navigation started without awaiting it run to its end.
      settle: () => new Promise((resolve) => setTimeout(resolve, 10)),
    };
  }

  it('walks a tour step by step, each one opening its view already filled in', async () => {
    const { tours, router, settle } = setUp();
    const tour = TOURS.find((candidate) => candidate.key === 'metformin')!;

    tours.start(tour);
    await settle();
    expect(router.url).toBe('/explore/Compound/DB00331?with=Disease');
    expect(tours.index()).toBe(0);
    expect(tours.onLastStep()).toBe(false);

    tours.next();
    await settle();
    expect(router.url).toBe('/entities/Compound/DB00331');

    tours.next();
    await settle();
    expect(router.url).toBe('/explore/Disease/DOID:9352?with=Compound');
    expect(tours.onLastStep()).toBe(true);

    tours.back();
    await settle();
    expect(router.url).toBe('/entities/Compound/DB00331');
    expect(tours.index()).toBe(1);
  });

  it('stays on its last step and stops without navigating', async () => {
    const { tours, router, settle } = setUp();
    tours.startByKey('centralGene');
    await settle();
    tours.go(2);
    await settle();
    expect(router.url).toBe('/insights?label=Gene');

    // Past the end and before the start, a step that does not exist changes nothing.
    tours.next();
    tours.go(-1);
    await settle();
    expect(tours.index()).toBe(2);
    expect(router.url).toBe('/insights?label=Gene');

    tours.stop();
    await settle();
    expect(tours.tour()).toBeNull();
    expect(router.url).toBe('/insights?label=Gene');
  });

  it('puts the question of a step that has no view to the assistant', async () => {
    const { tours, http, settle } = setUp();
    const dock = TestBed.inject(AssistantDock);
    tours.startByKey('literature');
    await settle();

    tours.next();
    await settle();

    expect(dock.open()).toBe(true);
    const request = http.expectOne(`/agent/conversations/${dock.conversationId()}/messages`);
    expect(request.request.body).toEqual({
      text: "Which compounds treat Alzheimer's disease, and which genes do they act on?",
    });
    request.flush('');
    http.verify();
  });

  it('comes back to the step it was left on, without opening it again', async () => {
    const { tours, router, settle } = setUp({ tour: { key: 'organ', index: 1 } });
    await settle();

    expect(tours.tour()?.key).toBe('organ');
    expect(tours.index()).toBe(1);
    // The workspace restores the tab it had saved; the tour does not navigate on its own.
    expect(router.url).toBe('/');
  });

  it('names texts that exist for every step of every tour', () => {
    const { tours } = setUp();
    const transloco = TestBed.inject(TranslocoService);
    const missing: string[] = [];
    for (const tour of TOURS) {
      for (const key of [`tours.${tour.key}.title`, `tours.${tour.key}.text`]) {
        if (transloco.translate(key) === key) {
          missing.push(key);
        }
      }
      for (const step of tour.steps) {
        const parts: ('title' | 'look' | 'limit' | 'question')[] = step.url
          ? ['title', 'look', 'limit']
          : ['title', 'look', 'limit', 'question'];
        for (const part of parts) {
          if (tours.text(tour, step, part) === `tours.${tour.key}.steps.${step.key}.${part}`) {
            missing.push(`tours.${tour.key}.steps.${step.key}.${part}`);
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
