import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { provideTestSession, provideTestTranslations, serverEvent } from '../../../testing';
import { Workspace } from '../../core/workspace';
import { AssistantPage } from './assistant-page';

const ID = '5b0e6a4e-3f0c-4f8e-9a51-7f4c2d8e1a10';
const MESSAGES = `/agent/conversations/${ID}/messages`;
const METFORMIN = { label: 'Compound', id: 'DB00331', name: 'Metformin' };

// The graph under an answer needs a real browser: these answers cite no related entities.
describe('AssistantPage', () => {
  async function open() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [{ path: 'assistant/:conversation', component: AssistantPage }],
          withComponentInputBinding(),
        ),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTestSession(),
        provideTestTranslations(),
      ],
    });
    // Created before the first navigation, as in the application.
    const workspace = TestBed.inject(Workspace);
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/assistant/${ID}`);
    // A new conversation: the service has nothing saved for it.
    http.expectOne(`/agent/conversations/${ID}`).flush([]);
    await harness.fixture.whenStable();
    return { harness, http, workspace, page: harness.routeNativeElement! };
  }

  it('asks a suggested question and shows the lookups, the answer and its entities', async () => {
    const { harness, http, workspace, page } = await open();
    expect(page.querySelectorAll('.suggestions button')).toHaveLength(4);

    page.querySelector<HTMLButtonElement>('.suggestions button')!.click();
    const request = http.expectOne(MESSAGES);
    const question = 'What does metformin treat, and which genes does it bind?';
    expect(request.request.body).toEqual({ text: question });

    const search = {
      id: 'c1',
      name: 'search_entities',
      args: { query: 'metformin', label: 'Compound' },
    };
    const answer = 'Metformin [[Compound:DB00331]] treats type 2 diabetes.';
    request.flush(
      serverEvent('tool', search) +
        serverEvent('result', {
          id: 'c1',
          status: 'success',
          graph: { nodes: [METFORMIN], edges: [] },
        }) +
        serverEvent('done', { answer, model: 'gemini', model_calls: 2 }),
    );
    await harness.fixture.whenStable();

    expect(page.querySelector('.question')?.textContent).toBe(question);
    expect(page.querySelector('.steps summary')?.textContent).toContain('Looked up the graph once');
    expect(page.querySelector('.steps li')?.textContent).toContain(
      'Search compounds for "metformin"',
    );
    expect(page.querySelector('app-answer-text button.entity')?.textContent?.trim()).toBe(
      'Metformin',
    );
    // The tab is named after the first question.
    expect(workspace.active()?.title).toBe(question);
  });

  it('sends with Enter and offers to ask again when the assistant is unavailable', async () => {
    const { harness, http, page } = await open();
    const field = page.querySelector('textarea')!;
    field.value = 'Anything?';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    http.expectOne(MESSAGES).flush(serverEvent('error', { code: 'unavailable' }));
    await harness.fixture.whenStable();

    expect(page.querySelector('.notice')?.textContent).toContain('not available right now');
    page.querySelector<HTMLButtonElement>('.notice button')!.click();
    expect(http.expectOne(MESSAGES).request.body).toEqual({ text: 'Anything?' });
  });
});
