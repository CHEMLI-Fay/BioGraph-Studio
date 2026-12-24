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
 * late response never replaces the hits of a newer query. With `label`, only entities of that
 * label are suggested.
 */
export function entitySearch(
  text: Signal<string>,
  limit = 8,
  label?: Signal<string | undefined>,
): EntitySearch {
  const api = inject(GraphApi);
  const query = computed(() => ({ text: text().trim(), label: label?.() }));
  const state = toSignal(
    toObservable(query).pipe(
      debounceTime(200),
      distinctUntilChanged(
        (before, after) => before.text === after.text && before.label === after.label,
      ),
      switchMap(({ text: q, label: only }) =>
        q.length < MIN_QUERY
          ? of({ query: q, hits: [] as SearchHit[], failed: false })
          : api.search(q, only, limit).pipe(
              map((hits) => ({ query: q, hits, failed: false })),
              catchError(() => of({ query: q, hits: [] as SearchHit[], failed: true })),
            ),
      ),
    ),
    { initialValue: { query: '', hits: [] as SearchHit[], failed: false } },
  );
  return {
    hits: computed(() => state().hits),
    searching: computed(() => query().text.length >= MIN_QUERY && state().query !== query().text),
    failed: computed(() => state().failed),
  };
}
