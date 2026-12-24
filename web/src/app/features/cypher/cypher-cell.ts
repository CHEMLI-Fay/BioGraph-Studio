import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';

import { CypherNode, CypherPath, CypherRelationship } from '../../core/models';
import { Workspace } from '../../core/workspace';
import { EntityAvatar } from '../../shared/entity-avatar';
import { numberFormat } from '../../shared/numbers';

type Cell =
  | { kind: 'entity'; node: CypherNode & { label: string; id: string } }
  | { kind: 'node'; text: string }
  | { kind: 'relationship'; type: string }
  | { kind: 'path'; nodes: CypherNode[]; relationships: CypherRelationship[] }
  | { kind: 'empty' }
  | { kind: 'text'; text: string; numeric: boolean };

function isNode(value: unknown): value is CypherNode {
  return (value as CypherNode)?.kind === 'node';
}

/** How one value of a result reads: an entity as a chip, a path as a chain, the rest as text. */
export function describe(value: unknown): Cell {
  if (value === null || value === undefined) {
    return { kind: 'empty' };
  }
  if (isNode(value)) {
    return value.label && value.id !== null
      ? { kind: 'entity', node: value as CypherNode & { label: string; id: string } }
      : { kind: 'node', text: value.name ?? value.id ?? '' };
  }
  if ((value as CypherRelationship).kind === 'relationship') {
    return { kind: 'relationship', type: (value as CypherRelationship).type };
  }
  if ((value as CypherPath).kind === 'path') {
    const path = value as CypherPath;
    return { kind: 'path', nodes: path.nodes, relationships: path.relationships };
  }
  if (typeof value === 'number') {
    const digits = Number.isInteger(value) ? 0 : 4;
    return {
      kind: 'text',
      text: numberFormat({ maximumFractionDigits: digits }).format(value),
      numeric: true,
    };
  }
  if (Array.isArray(value) && value.every((item) => typeof item !== 'object' || item === null)) {
    return {
      kind: 'text',
      text: value.map((item) => String(item ?? '')).join(', '),
      numeric: false,
    };
  }
  if (typeof value === 'object') {
    return { kind: 'text', text: JSON.stringify(value), numeric: false };
  }
  return { kind: 'text', text: String(value), numeric: false };
}

/** One value of a Cypher result. Selecting an entity opens its page in a new tab. */
@Component({
  selector: 'app-cypher-cell',
  imports: [EntityAvatar],
  template: `
    @switch (cell().kind) {
      @case ('entity') {
        @let entity = $any(cell()).node;
        <button class="entity" type="button" (click)="open(entity)">
          <app-entity-avatar [label]="entity.label" [size]="20" />{{ entity.name ?? entity.id }}
        </button>
      }
      @case ('node') {
        {{ $any(cell()).text }}
      }
      @case ('relationship') {
        <span class="rel">{{ $any(cell()).type }}</span>
      }
      @case ('path') {
        <span class="path">
          @for (node of $any(cell()).nodes; track $index; let i = $index) {
            @if (node.label && node.id !== null) {
              <button class="entity" type="button" (click)="open(node)">
                <app-entity-avatar [label]="node.label" [size]="20" />{{ node.name ?? node.id }}
              </button>
            } @else {
              <span>{{ node.name ?? node.id }}</span>
            }
            @if ($any(cell()).relationships[i]; as rel) {
              <span class="rel">{{ rel.type }}</span>
            }
          }
        </span>
      }
      @case ('empty') {
        <span class="null">null</span>
      }
      @default {
        <span [class.numeric]="$any(cell()).numeric">{{ $any(cell()).text }}</span>
      }
    }
  `,
  styles: `
    .entity {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 280px;
      padding: 2px 9px 2px 2px;
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: 999px;
      background: var(--surface-raised);
      color: var(--text);
      font: inherit;
      font-size: 13px;
      white-space: nowrap;
      text-overflow: ellipsis;
      cursor: pointer;

      &:hover {
        border-color: var(--accent);
      }
    }

    .rel {
      padding: 1px 6px;
      border-radius: var(--radius-sm);
      background: var(--surface-sunken);
      color: var(--text-2);
      font-family: var(--font-mono);
      font-size: 11.5px;
    }

    .path {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }

    .null {
      color: var(--text-3);
      font-style: italic;
    }

    .numeric {
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class CypherCell {
  private readonly workspace = inject(Workspace);
  private readonly router = inject(Router);

  readonly value = input<unknown>();
  protected readonly cell = computed(() => describe(this.value()));

  protected open(entity: { label: string; id: string }): void {
    const url = this.router.serializeUrl(
      this.router.createUrlTree(['/entities', entity.label, entity.id]),
    );
    this.workspace.open(url, { newTab: true });
  }
}
