import { Component, input, linkedSignal, model } from '@angular/core';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslocoPipe } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { EntityRef, SearchHit } from '../core/models';
import { MIN_QUERY, entitySearch } from './entity-search';
import { LabelBadge } from './label-badge';

/**
 * A text field that resolves to one entity, chosen among search suggestions.
 *
 * `value` holds an entity only after a suggestion is chosen; editing the text clears it, so the
 * value never disagrees with what the field shows.
 */
@Component({
  selector: 'app-entity-picker',
  imports: [
    LabelBadge,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    NgIcon,
    TranslocoPipe,
  ],
  template: `
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>{{ label() }}</mat-label>
      <input
        matInput
        [value]="text()"
        (input)="edit($any($event.target).value)"
        [matAutocomplete]="suggestions"
        [placeholder]="'picker.placeholder' | transloco"
        spellcheck="false"
      />
      @if (value(); as entity) {
        <app-label-badge matTextSuffix [label]="entity.label" />
      }
      @if (text()) {
        <button
          mat-icon-button
          matSuffix
          type="button"
          [attr.aria-label]="'picker.clear' | transloco"
          (click)="clear()"
        >
          <ng-icon name="lucideX" size="18" />
        </button>
      }
      <mat-autocomplete
        #suggestions="matAutocomplete"
        [displayWith]="display"
        autoActiveFirstOption
        (optionSelected)="choose($event.option.value)"
      >
        @for (hit of search.hits(); track hit.label + hit.id) {
          <mat-option [value]="hit">
            <span class="option">
              <span class="name">{{ hit.name }}</span>
              <app-label-badge [label]="hit.label" />
            </span>
          </mat-option>
        } @empty {
          @if (text().trim().length >= minQuery && !search.searching()) {
            <mat-option disabled>
              {{ (search.failed() ? 'picker.failed' : 'picker.none') | transloco }}
            </mat-option>
          }
        }
      </mat-autocomplete>
    </mat-form-field>
  `,
  styles: `
    :host {
      display: block;
    }
    mat-form-field {
      width: 100%;
    }
    .option {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .name {
      overflow: hidden;
      text-overflow: ellipsis;
    }
  `,
})
export class EntityPicker {
  readonly label = input.required<string>();
  /** Suggest only entities of this label; every label when unset. */
  readonly onlyLabel = input<string | undefined>(undefined);
  readonly value = model<EntityRef | null>(null);

  protected readonly minQuery = MIN_QUERY;
  protected readonly text = linkedSignal(() => this.value()?.name ?? '');
  protected readonly search = entitySearch(this.text, 8, this.onlyLabel);

  /** Shows a chosen suggestion by name. */
  protected readonly display = (entity: EntityRef | string | null): string =>
    typeof entity === 'string' ? entity : (entity?.name ?? '');

  protected edit(text: string): void {
    // Clear the value first: `text` follows it, and setting the text last keeps what was typed.
    if (this.value()) {
      this.value.set(null);
    }
    this.text.set(text);
  }

  protected choose(hit: SearchHit): void {
    this.value.set({ label: hit.label, id: hit.id, name: hit.name });
  }

  protected clear(): void {
    this.value.set(null);
    this.text.set('');
  }
}
