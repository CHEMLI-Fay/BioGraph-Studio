import { Signal, computed, inject } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, distinctUntilChanged, map, of, switchMap } from 'rxjs';

import { GraphApi } from '../core/graph-api';
import { SearchHit } from '../core/models';

/** Shorter queries match too much to be useful. */
export const MIN_QUERY = 2;

export interface EntitySearch {
  hits: Signal<SearchHit[]>;
  /** A query is waiting for its debounce or its response. */
  searching: Signal<boolean>;
  failed: Signal<boolean>;
}

/**
 * Entity search as you type, for a field's text. Call it in an injection context.
 *
 * Requests wait for a pause in typing, and a new query cancels the request in flight, so a
 * late response never replaces the hits of a newer query.
 */
export function entitySearch(text: Signal<string>, limit = 8): EntitySearch {
  const api = inject(GraphApi);
  const query = computed(() => text().trim());
  const state = toSignal(
    toObservable(query).pipe(
      debounceTime(200),
      distinctUntilChanged(),
      switchMap((q) =>
        q.length < MIN_QUERY
          ? of({ query: q, hits: [] as SearchHit[], failed: false })
          : api.search(q, undefined, limit).pipe(
              map((hits) => ({ query: q, hits, failed: false })),
              catchError(() => of({ query: q, hits: [] as SearchHit[], failed: true })),
            ),
      ),
    ),
    { initialValue: { query: '', hits: [] as SearchHit[], failed: false } },
  );
  return {
    hits: computed(() => state().hits),
    searching: computed(() => query().length >= MIN_QUERY && state().query !== query()),
    failed: computed(() => state().failed),
  };
}
