import { HttpEventType, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { serverEvent } from '../../../testing';
import { Conversations, mergeGraphs, readEvents } from './conversations';

const ID = '5b0e6a4e-3f0c-4f8e-9a51-7f4c2d8e1a10';
const MESSAGES = `/agent/conversations/${ID}/messages`;
const METFORMIN = { label: 'Compound', id: 'DB00331', name: 'Metformin' };
const DIABETES = { label: 'Disease', id: 'DOID:9352', name: 'type 2 diabetes mellitus' };
const TREATS = {
  source: 'Compound:DB00331',
  target: 'Disease:DOID:9352',
  type: 'TREATS',
  directed: true,
};

describe('readEvents', () => {
  it('reads the complete events and leaves the rest for later', () => {
    const text = serverEvent('token', { text: 'Met' }) + 'event: token\ndata: {"te';
    const first = readEvents(text, 0);
    expect(first.events).toEqual([{ kind: 'token', data: { text: 'Met' } }]);

    const second = readEvents(`${text}xt":"formin"}\n\n`, first.offset);
    expect(second.events).toEqual([{ kind: 'token', data: { text: 'formin' } }]);
  });
});

describe('mergeGraphs', () => {
  it('keeps each entity once, with the name another call gave it', () => {
    const merged = mergeGraphs(
      { nodes: [METFORMIN], edges: [TREATS] },
      { nodes: [{ ...METFORMIN, name: null }, DIABETES], edges: [TREATS] },
    );
    expect(merged).toEqual({ nodes: [METFORMIN, DIABETES], edges: [TREATS] });
  });
});

describe('Conversation', () => {
  function setUp() {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    return { conversation: TestBed.inject(Conversations).get(ID), http };
  }

  it('streams the lookups, then the text, then the whole answer', () => {
    const { conversation, http } = setUp();
    conversation.ask('What does metformin treat?');
    const request = http.expectOne(MESSAGES);
    expect(request.request.body).toEqual({ text: 'What does metformin treat?' });

    const call = { id: 'c1', name: 'get_neighbors', args: { entity: 'Compound:DB00331' } };
    let text = serverEvent('token', { text: 'Let me look.' }) + serverEvent('tool', call);
    request.event({ type: HttpEventType.DownloadProgress, loaded: text.length, partialText: text });
    // The text written before the call announced it: it is gone.
    expect(conversation.turns()[0]).toMatchObject({
      answer: '',
      status: 'answering',
      steps: [{ id: 'c1', tool: 'get_neighbors', status: 'running' }],
    });

    const graph = { nodes: [{ ...METFORMIN, name: null }, DIABETES], edges: [TREATS] };
    text += serverEvent('result', { id: 'c1', status: 'success', graph });
    text += serverEvent('token', { text: 'It treats ' });
    request.event({ type: HttpEventType.DownloadProgress, loaded: text.length, partialText: text });
    expect(conversation.turns()[0]).toMatchObject({ answer: 'It treats ', graph });

    const answer = 'It treats type 2 diabetes mellitus [[Disease:DOID:9352]].';
    request.flush(text + serverEvent('done', { answer, model: 'gemini', model_calls: 2 }));
    expect(conversation.turns()).toEqual([
      {
        question: 'What does metformin treat?',
        answer,
        steps: [{ id: 'c1', tool: 'get_neighbors', args: call.args, status: 'success' }],
        graph,
        status: 'answered',
      },
    ]);
    expect(conversation.answering()).toBe(false);
  });

  it('ends a turn without an answer, and asks it again on retry', () => {
    const { conversation, http } = setUp();
    conversation.ask('Loop?');
    http.expectOne(MESSAGES).flush(serverEvent('error', { code: 'limit' }));
    expect(conversation.turns()[0].status).toBe('limit');

    conversation.retry();
    http
      .expectOne(MESSAGES)
      .flush('Unavailable', { status: 503, statusText: 'Service Unavailable' });
    expect(conversation.turns()).toEqual([
      expect.objectContaining({ question: 'Loop?', status: 'unavailable' }),
    ]);
  });

  it('restores the answered questions once, before those asked meanwhile', () => {
    const { conversation, http } = setUp();
    conversation.restore();
    conversation.restore();
    conversation.ask('Second?');

    const saved = { question: 'First?', answer: 'First answer.', graph: { nodes: [], edges: [] } };
    http.expectOne({ method: 'GET', url: `/agent/conversations/${ID}` }).flush([saved]);
    http.expectOne(MESSAGES);
    expect(conversation.turns().map((turn) => [turn.question, turn.status])).toEqual([
      ['First?', 'answered'],
      ['Second?', 'answering'],
    ]);
  });
});
