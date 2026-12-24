import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { GraphApi } from '../../core/graph-api';
import { CypherRefusal, CypherResult } from '../../core/models';
import { Workspace } from '../../core/workspace';
import { GraphCard } from '../../shared/graph/graph-card';
import { EdgeData, GraphElements, toNode } from '../../shared/graph/graph-elements';
import { CountPipe } from '../../shared/numbers';
import { CypherCell } from './cypher-cell';
import { CypherEditor } from './cypher-editor';
import { CypherExample, EXAMPLES } from './examples';

const REFUSALS: CypherRefusal[] = ['load', 'procedure', 'admin', 'write', 'rejected'];

export interface Refusal {
  /** Translation key under cypher.refused. */
  reason: CypherRefusal | 'timeout' | 'failed';
  /** Neo4j's own explanation, for a query it could not plan or run. */
  detail: string | null;
}

/** Why a query did not run, in words the page can show. */
export function refusalOf(error: unknown): Refusal {
  if (!(error instanceof HttpErrorResponse)) {
    return { reason: 'failed', detail: null };
  }
  if (error.status === 504) {
    return { reason: 'timeout', detail: null };
  }
  const detail = error.error?.detail;
  if (error.status === 400 && REFUSALS.includes(detail?.reason)) {
    return {
      reason: detail.reason,
      detail: detail.reason === 'rejected' ? String(detail.message ?? '') || null : null,
    };
  }
  return { reason: 'failed', detail: null };
}

/** The entities of a result and the relationships between them, or null without entities. */
export function resultGraph(result: CypherResult): GraphElements | null {
  if (!result.graph.nodes.length) {
    return null;
  }
  const edges: EdgeData[] = result.graph.edges.map((edge) => ({
    id: `${edge.source}|${edge.type}|${edge.target}`,
    ...edge,
  }));
  return { nodes: result.graph.nodes.map(toNode), edges };
}

interface ConsoleState {
  query: string;
}

/**
 * A Cypher console over the real graph: an editor with examples to start from, results as a
 * table, and the entities they hold as a graph. The API runs only queries that read.
 */
@Component({
  selector: 'app-cypher-page',
  imports: [
    CountPipe,
    CypherCell,
    CypherEditor,
    GraphCard,
    MatMenuModule,
    NgIcon,
    TranslocoDirective,
  ],
  templateUrl: './cypher-page.html',
  styleUrl: './cypher-page.scss',
})
export class CypherPage {
  private readonly api = inject(GraphApi);
  private readonly workspace = inject(Workspace);
  private readonly tabId = this.workspace.activeId();

  protected readonly examples = EXAMPLES;
  protected readonly query = signal(this.workspace.stateOf<ConsoleState>(this.tabId)?.query ?? '');
  protected readonly running = signal(false);
  protected readonly result = signal<CypherResult | null>(null);
  protected readonly refusal = signal<Refusal | null>(null);
  protected readonly view = signal<'table' | 'graph'>('table');
  protected readonly elements = computed(() => {
    const result = this.result();
    return result ? resultGraph(result) : null;
  });

  protected useExample(example: CypherExample): void {
    this.query.set(example.query);
    this.run();
  }

  protected run(): void {
    const query = this.query().trim();
    if (!query || this.running()) {
      return;
    }
    this.running.set(true);
    this.refusal.set(null);
    this.workspace.saveState(this.tabId, { query } satisfies ConsoleState);
    this.api.runCypher(query).subscribe({
      next: (result) => {
        this.running.set(false);
        this.result.set(result);
        // Relationships between the entities read best as a graph, anything else as a table.
        this.view.set(result.graph.edges.length ? 'graph' : 'table');
      },
      error: (error) => {
        this.running.set(false);
        this.result.set(null);
        this.refusal.set(refusalOf(error));
      },
    });
  }
}
