import { Component, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';

import { describeError } from '../../core/errors';
import { GraphApi } from '../../core/graph-api';
import { labelStyle } from '../../core/labels';
import { LabelBadge } from '../../shared/label-badge';

/** Labels offered as starting points, each with its most central entities. */
const START_LABELS = ['Compound', 'Disease', 'Gene'];

/** Landing page of the explorer: pick the entity the exploration starts from. */
@Component({
  selector: 'app-explorer-start',
  imports: [LabelBadge, MatCardModule, MatIconModule, MatProgressBarModule, RouterLink],
  template: `
    <header class="page-header">
      <h1>Graph explorer</h1>
      <p class="muted">
        Start from an entity and grow the graph around it. Search any entity with
        <kbd>Ctrl</kbd> <kbd>K</kbd>, or pick one of the most central entities below.
      </p>
    </header>

    @if (starts.isLoading()) {
      <mat-progress-bar mode="indeterminate" aria-label="Loading starting points" />
    } @else if (starts.error()) {
      <p class="error" role="alert">{{ describeError(starts.error()) }}</p>
    } @else {
      <div class="columns">
        @for (group of starts.value(); track $index) {
          <mat-card appearance="outlined">
            <mat-card-header>
              <mat-card-title>{{ title(labels[$index]) }}</mat-card-title>
            </mat-card-header>
            <mat-card-content>
              <ul>
                @for (entity of group; track entity.id) {
                  <li>
                    <a [routerLink]="['/explore', entity.label, entity.id]">
                      <mat-icon aria-hidden="true">hub</mat-icon>
                      {{ entity.name }}
                    </a>
                    <app-label-badge [label]="entity.label" />
                  </li>
                }
              </ul>
            </mat-card-content>
          </mat-card>
        }
      </div>
    }
  `,
  styles: `
    .columns {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 16px;
      margin-top: 16px;
    }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 0;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    li:last-child {
      border-bottom: 0;
    }
    a {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      text-decoration: none;
    }
    a mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
    }
    kbd {
      padding: 1px 5px;
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 4px;
      font: var(--mat-sys-label-small);
    }
  `,
})
export class ExplorerStart {
  private readonly api = inject(GraphApi);
  protected readonly describeError = describeError;
  protected readonly labels = START_LABELS;

  protected readonly starts = rxResource({
    stream: () => forkJoin(START_LABELS.map((label) => this.api.rankings(label, 5))),
  });

  protected title(label: string): string {
    return labelStyle(label).title;
  }
}
