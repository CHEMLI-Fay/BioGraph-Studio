import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Router } from '@angular/router';
import {
  catchError,
  debounceTime,
  distinctUntilChanged,
  map,
  of,
  startWith,
  switchMap,
} from 'rxjs';

import { GraphApi } from '../../core/graph-api';
import { SearchHit } from '../../core/models';
import { LabelBadge } from '../../shared/label-badge';

type SearchState = { hits: SearchHit[]; failed: boolean };

/** Entity search with suggestions as the user types. Choosing one opens its page. */
@Component({
  selector: 'app-search-box',
  imports: [
    LabelBadge,
    MatAutocompleteModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    ReactiveFormsModule,
  ],
  templateUrl: './search-box.html',
  styleUrl: './search-box.scss',
})
export class SearchBox {
  private readonly api = inject(GraphApi);
  private readonly router = inject(Router);

  protected readonly query = new FormControl<string | SearchHit>('', { nonNullable: true });

  protected readonly state = toSignal(
    this.query.valueChanges.pipe(
      map((value) => (typeof value === 'string' ? value.trim() : '')),
      debounceTime(250),
      distinctUntilChanged(),
      // switchMap cancels the request in flight when a new query arrives.
      switchMap((q) =>
        q.length < 2
          ? of({ hits: [], failed: false })
          : this.api.search(q).pipe(
              map((hits) => ({ hits, failed: false })),
              catchError(() => of({ hits: [], failed: true })),
            ),
      ),
      startWith({ hits: [], failed: false }),
    ),
    { initialValue: { hits: [], failed: false } as SearchState },
  );

  protected display(hit: SearchHit | string | null): string {
    return typeof hit === 'string' ? hit : (hit?.name ?? '');
  }

  protected open(event: MatAutocompleteSelectedEvent): void {
    const hit = event.option.value as SearchHit;
    this.query.setValue('');
    void this.router.navigate(['/entities', hit.label, hit.id]);
  }
}
