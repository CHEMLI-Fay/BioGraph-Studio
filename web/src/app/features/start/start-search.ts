import {
  Component,
  ElementRef,
  effect,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { SearchHit } from '../../core/models';
import { EntityAvatar } from '../../shared/entity-avatar';
import { MIN_QUERY, entitySearch } from '../../shared/entity-search';
import { LABEL_STYLES } from '../../core/labels';

export interface PickedHit {
  hit: SearchHit;
  /** Ctrl or Cmd held: open beside the current tab. */
  newTab: boolean;
}

/** The start page's search: results appear as you type, and the keyboard drives the list. */
@Component({
  selector: 'app-start-search',
  imports: [EntityAvatar, NgIcon, TranslocoDirective],
  template: `
    <div class="search" *transloco="let t; prefix: 'start.search'" [class.open]="showResults()">
      <ng-icon name="lucideSearch" size="18" class="lead" />
      <input
        #field
        class="input"
        type="search"
        role="combobox"
        autocomplete="off"
        spellcheck="false"
        aria-autocomplete="list"
        aria-controls="start-results"
        [attr.aria-expanded]="showResults()"
        [attr.aria-activedescendant]="hits().length ? 'start-hit-' + active() : null"
        [placeholder]="placeholder()"
        [value]="query()"
        (input)="query.set(field.value); opened.set(true)"
        (focus)="opened.set(true)"
        (blur)="opened.set(false)"
        (keydown)="onKeydown($event)"
      />
      @if (searching()) {
        <ng-icon name="lucideLoaderCircle" class="spin trail" />
      } @else {
        <kbd class="trail">Enter</kbd>
      }

      @if (showResults()) {
        <ul id="start-results" class="results" role="listbox" animate.enter="results-enter">
          @for (hit of hits(); track hit.label + hit.id; let index = $index) {
            <li
              role="option"
              [id]="'start-hit-' + index"
              [attr.aria-selected]="index === active()"
              [class.active]="index === active()"
              (mousedown)="$event.preventDefault()"
              (mouseenter)="active.set(index)"
              (click)="pick(hit, $event.ctrlKey || $event.metaKey)"
            >
              <app-entity-avatar [label]="hit.label" [size]="30" [decorative]="true" />
              <span class="hit">
                <span class="hit-name">{{ hit.name }}</span>
                <span class="hit-type">{{ typeTitle(hit.label) }} · {{ hit.id }}</span>
              </span>
              <span class="go"
                >{{ t('explore') }}<ng-icon name="lucideCornerDownLeft" size="12"
              /></span>
            </li>
          } @empty {
            <li class="empty" role="presentation">
              {{
                failed()
                  ? t('failed')
                  : searching()
                    ? t('searching')
                    : t('none', { query: query() })
              }}
            </li>
          }
        </ul>
      }
    </div>
  `,
  styleUrl: './start-search.scss',
})
export class StartSearch {
  readonly placeholder = input('');
  readonly picked = output<PickedHit>();

  protected readonly query = signal('');
  protected readonly opened = signal(false);
  private readonly search = entitySearch(this.query, 7);
  protected readonly hits = this.search.hits;
  protected readonly searching = this.search.searching;
  protected readonly failed = this.search.failed;
  protected readonly active = linkedSignal({ source: this.hits, computation: () => 0 });
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  protected readonly showResults = () => this.opened() && this.query().trim().length >= MIN_QUERY;

  constructor() {
    effect(() => {
      document.getElementById(`start-hit-${this.active()}`)?.scrollIntoView({ block: 'nearest' });
    });
  }

  focus(): void {
    this.field().nativeElement.focus();
  }

  protected typeTitle(label: string): string {
    return LABEL_STYLES[label]?.title ?? label;
  }

  protected onKeydown(event: KeyboardEvent): void {
    const count = this.hits().length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (count) {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        this.active.update((index) => (index + step + count) % count);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const hit = this.hits()[this.active()];
      if (hit) {
        this.pick(hit, event.ctrlKey || event.metaKey);
      }
    } else if (event.key === 'Escape') {
      this.opened.set(false);
    }
  }

  protected pick(hit: SearchHit, newTab: boolean): void {
    this.opened.set(false);
    this.picked.emit({ hit, newTab });
  }
}
