import {
  Component,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Router } from '@angular/router';
import { catchError, debounceTime, distinctUntilChanged, map, of, switchMap } from 'rxjs';

import { GraphApi } from '../../core/graph-api';
import { SearchHit } from '../../core/models';
import { NAV_ITEMS } from '../../core/navigation';
import { Theme } from '../../core/theme';
import { LabelBadge } from '../../shared/label-badge';

export interface PaletteItem {
  group: 'Pages' | 'Actions' | 'Entities';
  icon: string;
  title: string;
  /** Node label, shown as a badge for entities. */
  label?: string;
  run: () => void;
}

interface SearchState {
  query: string;
  hits: SearchHit[];
  failed: boolean;
}

const MIN_QUERY = 2;

/** Ctrl+K palette: jump to a page, run an action or open an entity, from the keyboard. */
@Component({
  selector: 'app-command-palette',
  imports: [LabelBadge, MatIconModule, MatProgressBarModule],
  templateUrl: './command-palette.html',
  styleUrl: './command-palette.scss',
})
export class CommandPalette {
  private readonly api = inject(GraphApi);
  private readonly router = inject(Router);
  private readonly theme = inject(Theme);
  private readonly dialog = inject(MatDialogRef<CommandPalette>);

  protected readonly query = signal('');
  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('input');
  private readonly text = computed(() => this.query().trim());

  private readonly search = toSignal(
    toObservable(this.text).pipe(
      debounceTime(200),
      distinctUntilChanged(),
      // switchMap cancels the request in flight when the query changes.
      switchMap((query) =>
        query.length < MIN_QUERY
          ? of({ query, hits: [], failed: false })
          : this.api.search(query, undefined, 8).pipe(
              map((hits) => ({ query, hits, failed: false })),
              catchError(() => of({ query, hits: [], failed: true })),
            ),
      ),
    ),
    { initialValue: { query: '', hits: [], failed: false } as SearchState },
  );

  protected readonly searching = computed(
    () => this.text().length >= MIN_QUERY && this.search().query !== this.text(),
  );
  protected readonly searchFailed = computed(() => this.search().failed);

  protected readonly items = computed<PaletteItem[]>(() => {
    const needle = this.text().toLowerCase();
    const commands: PaletteItem[] = [
      ...NAV_ITEMS.map((page) => ({
        group: 'Pages' as const,
        icon: page.icon,
        title: page.title,
        run: () => void this.router.navigateByUrl(page.path),
      })),
      {
        group: 'Actions',
        icon: this.theme.mode() === 'dark' ? 'light_mode' : 'dark_mode',
        title: this.theme.mode() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        run: () => this.theme.toggle(),
      },
    ];
    const entities: PaletteItem[] = this.search().hits.map((hit) => ({
      group: 'Entities',
      icon: 'description',
      title: hit.name,
      label: hit.label,
      run: () => void this.router.navigate(['/entities', hit.label, hit.id]),
    }));
    return [...commands.filter((item) => item.title.toLowerCase().includes(needle)), ...entities];
  });

  /** Highlighted row, back on the first one whenever the list changes. */
  protected readonly active = linkedSignal({ source: this.items, computation: () => 0 });

  constructor() {
    // Focus at once, not after the opening animation, so the first keystrokes are kept.
    afterNextRender(() => this.input().nativeElement.focus());

    effect(() => {
      document.getElementById(this.optionId(this.active()))?.scrollIntoView({ block: 'nearest' });
    });
  }

  protected optionId(index: number): string {
    return `palette-option-${index}`;
  }

  protected onKeydown(event: KeyboardEvent): void {
    const count = this.items().length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (count) {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        this.active.update((index) => (index + step + count) % count);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const item = this.items()[this.active()];
      if (item) {
        this.choose(item);
      }
    }
  }

  protected choose(item: PaletteItem): void {
    this.dialog.close();
    item.run();
  }
}
