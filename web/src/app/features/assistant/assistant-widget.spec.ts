import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { provideTestSession, provideTestTranslations, serverEvent } from '../../../testing';
import { AssistantDock } from './assistant-dock';
import { AssistantWidget } from './assistant-widget';

const METFORMIN = { label: 'Compound', id: 'DB00331', name: 'Metformin' };

// The graph under an answer needs a real browser: these answers cite no related entities.
describe('AssistantWidget', () => {
  let fixture: ComponentFixture<AssistantWidget>;
  let http: HttpTestingController;
  let dock: AssistantDock;

  function panel(): HTMLElement | null {
    return fixture.nativeElement.querySelector('.panel');
  }

  /** Opens the panel, which is when the widget asks for the questions answered earlier. */
  async function open(saved: unknown[] = []) {
    dock.show();
    await fixture.whenStable();
    http.expectOne(`/agent/conversations/${dock.conversationId()}`).flush(saved);
    await fixture.whenStable();
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTestSession(),
        provideTestTranslations(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    dock = TestBed.inject(AssistantDock);
    fixture = TestBed.createComponent(AssistantWidget);
    await fixture.whenStable();
  });

  afterEach(() => http.verify());

  it('stays closed and asks the service for nothing until it is opened', async () => {
    expect(panel()).toBeNull();
    http.expectNone(() => true);

    await open();
    expect(panel()).not.toBeNull();
    expect(fixture.nativeElement.querySelectorAll('.suggestions button')).toHaveLength(4);
  });

  it('asks a suggested question and shows the lookups, the answer and its entities', async () => {
    await open();
    fixture.nativeElement.querySelector('.suggestions button').click();

    const request = http.expectOne(`/agent/conversations/${dock.conversationId()}/messages`);
    const question = 'What does metformin treat, and which genes does it bind?';
    expect(request.request.body).toEqual({ text: question });

    // While the first lookup runs there is no text yet: the dots stand for the work.
    await fixture.whenStable();
    expect(panel()!.querySelector('.dots')).not.toBeNull();

    const answer = 'Metformin [[Compound:DB00331]] treats type 2 diabetes.';
    request.flush(
      serverEvent('tool', {
        id: 'c1',
        name: 'search_entities',
        args: { query: 'metformin', label: 'Compound' },
      }) +
        serverEvent('result', {
          id: 'c1',
          status: 'success',
          graph: { nodes: [METFORMIN], edges: [] },
        }) +
        serverEvent('done', { answer, model: 'gemini', model_calls: 2 }),
    );
    await fixture.whenStable();

    expect(panel()!.querySelector('.question')?.textContent).toBe(question);
    expect(panel()!.querySelector('.steps summary')?.textContent).toContain(
      'Looked up the graph once',
    );
    expect(panel()!.querySelector('.steps li')?.textContent).toContain(
      'Search compounds for "metformin"',
    );
    expect(panel()!.querySelector('app-answer-text button.entity')?.textContent?.trim()).toBe(
      'Metformin',
    );
    expect(panel()!.querySelector('.dots')).toBeNull();
  });

  it('shows the questions answered earlier, and empties the thread for a new conversation', async () => {
    await open([
      {
        question: 'Which diseases does metformin treat?',
        answer: 'Type 2 diabetes.',
        graph: { nodes: [METFORMIN], edges: [] },
      },
    ]);
    expect(panel()!.querySelector('.question')?.textContent).toBe(
      'Which diseases does metformin treat?',
    );

    const before = dock.conversationId();
    panel()!.querySelector<HTMLButtonElement>('.panel-actions button')!.click();
    await fixture.whenStable();

    expect(dock.conversationId()).not.toBe(before);
    expect(panel()!.querySelector('.question')).toBeNull();
    // The new conversation is empty, so the widget asks the service about it too.
    http.expectOne(`/agent/conversations/${dock.conversationId()}`).flush([]);
  });

  it('offers to ask again when the assistant is unavailable', async () => {
    await open();
    fixture.nativeElement.querySelector('.suggestions button').click();
    http
      .expectOne(`/agent/conversations/${dock.conversationId()}/messages`)
      .flush(serverEvent('error', { code: 'unavailable' }));
    await fixture.whenStable();

    const notice = panel()!.querySelector('.notice.error');
    expect(notice?.textContent).toContain('not available right now');
    expect(notice?.querySelector('button')).not.toBeNull();
  });
});
