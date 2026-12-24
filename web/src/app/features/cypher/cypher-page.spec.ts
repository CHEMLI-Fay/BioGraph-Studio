import { HttpErrorResponse } from '@angular/common/http';
import { Component, input, model, output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { provideTestSession, provideTestTranslations } from '../../../testing';
import { GraphApi } from '../../core/graph-api';
import { CypherResult } from '../../core/models';
import { GraphCard } from '../../shared/graph/graph-card';
import { GraphElements } from '../../shared/graph/graph-elements';
import { describe as describeCell } from './cypher-cell';
import { CypherEditor } from '../../shared/cypher-editor';
import { CypherPage } from './cypher-page';
import { CypherWriter } from './cypher-writer';

/** Stand-ins for CodeMirror and Cytoscape, which need a real browser. */
@Component({ selector: 'app-cypher-editor', template: '' })
class FakeEditor {
  readonly value = model('');
  readonly label = input('');
  readonly hint = input('');
  readonly run = output<void>();
}

@Component({ selector: 'app-graph-card', template: '<p class="fake-graph"></p>' })
class FakeGraph {
  readonly elements = input.required<GraphElements>();
  readonly caption = input('');
  readonly height = input(240);
}

const RESULT: CypherResult = {
  columns: ['c', 'name'],
  rows: [[{ kind: 'node', label: 'Compound', id: 'DB00331', name: 'Metformin' }, 'Metformin']],
  truncated: false,
  elapsed_ms: 42,
  warnings: [],
  graph: { nodes: [{ label: 'Compound', id: 'DB00331', name: 'Metformin' }], edges: [] },
};

describe('CypherPage', () => {
  let fixture: ComponentFixture<CypherPage>;
  const runCypher = vi.fn(() => of(RESULT));
  const write = vi.fn();
  const text = () => fixture.nativeElement.textContent as string;

  beforeEach(() => {
    runCypher.mockClear();
    write.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTestTranslations(),
        provideTestSession(),
        { provide: GraphApi, useValue: { runCypher } },
        { provide: CypherWriter, useValue: { write } },
      ],
    });
    TestBed.overrideComponent(CypherPage, {
      remove: { imports: [CypherEditor, GraphCard] },
      add: { imports: [FakeEditor, FakeGraph] },
    });
    fixture = TestBed.createComponent(CypherPage);
  });

  it('runs an example and shows its rows, entities as chips', async () => {
    await fixture.whenStable();
    const starters = fixture.nativeElement.querySelectorAll('.starter') as NodeListOf<HTMLElement>;
    expect(starters).toHaveLength(5);
    starters[0].click();
    await fixture.whenStable();
    expect(runCypher).toHaveBeenCalledWith(expect.stringContaining(':TREATS]->'));
    expect(fixture.nativeElement.querySelector('app-cypher-cell .entity').textContent).toContain(
      'Metformin',
    );
    expect(text()).toContain('1 row in 42 ms');
  });

  it('explains why a query was refused', async () => {
    runCypher.mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 400,
            error: { detail: { reason: 'write', message: 'This query would change the graph' } },
          }),
      ),
    );
    await fixture.whenStable();
    fixture.nativeElement.querySelector('.starter').click();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain(
      'The console only runs queries that read.',
    );
  });

  it("shows Neo4j's own explanation of a query it rejected", async () => {
    runCypher.mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 400,
            error: { detail: { reason: 'rejected', message: "Invalid input 'RETURN'" } },
          }),
      ),
    );
    await fixture.whenStable();
    fixture.nativeElement.querySelector('.starter').click();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.detail').textContent).toContain(
      "Invalid input 'RETURN'",
    );
  });

  it('opens on the graph when the result holds relationships', async () => {
    runCypher.mockReturnValueOnce(
      of({
        ...RESULT,
        graph: {
          nodes: [
            { label: 'Compound', id: 'DB00331', name: 'Metformin' },
            { label: 'Disease', id: 'DOID:9352', name: 'type 2 diabetes mellitus' },
          ],
          edges: [
            {
              source: 'Compound:DB00331',
              target: 'Disease:DOID:9352',
              type: 'TREATS',
              directed: true,
            },
          ],
        },
      }),
    );
    await fixture.whenStable();
    fixture.nativeElement.querySelector('.starter').click();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.fake-graph')).not.toBeNull();
  });
});

describe('CypherPage asked in words', () => {
  it('runs the query the assistant wrote and explains it', async () => {
    const runCypher = vi.fn(() => of(RESULT));
    const write = vi.fn(() =>
      of({
        question: 'Which drugs bind EGFR?',
        cypher: 'MATCH (c:Compound) RETURN c LIMIT 50',
        explanation: 'Finds the compounds.',
        warnings: [],
        attempts: [{ cypher: 'MATCH (c:Drug) RETURN c', problem: 'unknown label' }],
      }),
    );
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTestTranslations(),
        provideTestSession(),
        { provide: GraphApi, useValue: { runCypher } },
        { provide: CypherWriter, useValue: { write } },
      ],
    });
    TestBed.overrideComponent(CypherPage, {
      remove: { imports: [CypherEditor, GraphCard] },
      add: { imports: [FakeEditor, FakeGraph] },
    });
    const fixture = TestBed.createComponent(CypherPage);
    await fixture.whenStable();
    const field = fixture.nativeElement.querySelector('.ask-field') as HTMLInputElement;
    field.value = 'Which drugs bind EGFR?';
    field.dispatchEvent(new Event('input'));
    fixture.nativeElement.querySelector('form.ask').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    expect(write).toHaveBeenCalledWith('Which drugs bind EGFR?', 'en');
    expect(runCypher).toHaveBeenCalledWith('MATCH (c:Compound) RETURN c LIMIT 50');
    const note = fixture.nativeElement.querySelector('.written').textContent;
    expect(note).toContain('Finds the compounds.');
    expect(note).toContain('Corrected once after a check by Neo4j.');
  });
});

describe('describe a Cypher value', () => {
  it('reads numbers, lists, maps and nulls', () => {
    expect(describeCell(0.123456)).toEqual({ kind: 'text', text: '0.1235', numeric: true });
    expect(describeCell(['a', 'b'])).toEqual({ kind: 'text', text: 'a, b', numeric: false });
    expect(describeCell({ a: 1 })).toEqual({ kind: 'text', text: '{"a":1}', numeric: false });
    expect(describeCell(null)).toEqual({ kind: 'empty' });
  });
});
