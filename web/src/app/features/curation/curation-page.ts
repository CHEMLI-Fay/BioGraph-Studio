import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, linkedSignal, signal } from '@angular/core';
import { rxResource, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { GraphApi } from '../../core/graph-api';
import {
  ChangeProposal,
  EntityRef,
  MetaedgeCount,
  ProposalKind,
  ProposalStatus,
} from '../../core/models';
import { Session } from '../../core/session';
import { EntityPicker } from '../../shared/entity-picker';

const KINDS: ProposalKind[] = ['add', 'remove'];
const FILTERS: (ProposalStatus | 'all')[] = ['pending', 'approved', 'rejected', 'all'];
const MIN_REASON = 3;

/** Why a proposal was refused, in a sentence the page can show. */
export function failureOf(error: unknown): string {
  if (!(error instanceof HttpErrorResponse)) {
    return 'failed';
  }
  return (
    { 403: 'forbidden', 404: 'unknownEntity', 409: 'nothingToDo', 422: 'unknownPattern' }[
      error.status
    ] ?? 'failed'
  );
}

/**
 * Curation: a curator proposes a relationship to add or to remove, an administrator
 * applies or refuses it, and every proposal stays as the record of what was asked.
 *
 * The form offers the patterns the graph already has, and the two entity fields only
 * suggest entities of the kinds the chosen pattern joins, so a proposal cannot invent a
 * kind of link the model knows nothing about.
 */
@Component({
  selector: 'app-curation-page',
  imports: [DatePipe, EntityPicker, NgIcon, RouterLink, TranslocoDirective],
  templateUrl: './curation-page.html',
  styleUrl: './curation-page.scss',
})
export class CurationPage {
  private readonly api = inject(GraphApi);
  private readonly session = inject(Session);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly kinds = KINDS;
  protected readonly filters = FILTERS;
  /** Curators and administrators may propose; only administrators may apply. */
  protected readonly canPropose = computed(() => this.session.role() !== 'viewer');
  protected readonly canReview = computed(() => this.session.role() === 'admin');

  protected readonly filter = signal<ProposalStatus | 'all'>('pending');
  protected readonly proposals = rxResource({
    params: () => this.filter(),
    stream: ({ params }) => this.api.proposals(params === 'all' ? undefined : params),
  });

  /** The patterns of the graph, as the schema reports them, most common first. */
  private readonly schema = rxResource({ stream: () => this.api.schema() });
  protected readonly patterns = computed(() => this.schema.value()?.metaedges ?? []);

  protected readonly kind = signal<ProposalKind>('add');
  protected readonly pattern = signal<MetaedgeCount | null>(null);
  /** Both ends start again whenever the pattern changes: their kinds have changed. */
  protected readonly source = linkedSignal<MetaedgeCount | null, EntityRef | null>({
    source: this.pattern,
    computation: () => null,
  });
  protected readonly target = linkedSignal<MetaedgeCount | null, EntityRef | null>({
    source: this.pattern,
    computation: () => null,
  });
  protected readonly reason = signal('');
  protected readonly sending = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly notes = signal<Record<string, string>>({});

  protected readonly ready = computed(
    () =>
      !!this.pattern() &&
      !!this.source() &&
      !!this.target() &&
      this.reason().trim().length >= MIN_REASON,
  );

  /** The chosen pattern as the select's value. */
  protected readonly patternKey = computed(() => {
    const chosen = this.pattern();
    return chosen ? key(chosen) : '';
  });

  protected choosePattern(value: string): void {
    this.pattern.set(this.patterns().find((pattern) => key(pattern) === value) ?? null);
    this.failure.set(null);
  }

  protected key = key;

  protected note(id: string): string {
    return this.notes()[id] ?? '';
  }

  protected setNote(id: string, note: string): void {
    this.notes.update((notes) => ({ ...notes, [id]: note }));
  }

  protected propose(): void {
    const pattern = this.pattern();
    const source = this.source();
    const target = this.target();
    if (!pattern || !source || !target || !this.ready() || this.sending()) {
      return;
    }
    this.sending.set(true);
    this.failure.set(null);
    this.api
      .propose({
        kind: this.kind(),
        type: pattern.type,
        source: { label: source.label, id: source.id },
        target: { label: target.label, id: target.id },
        reason: this.reason().trim(),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.sending.set(false);
          this.reason.set('');
          this.source.set(null);
          this.target.set(null);
          this.filter.set('pending');
          this.proposals.reload();
        },
        error: (error: unknown) => {
          this.sending.set(false);
          this.failure.set(failureOf(error));
        },
      });
  }

  protected review(proposal: ChangeProposal, approve: boolean): void {
    if (this.sending()) {
      return;
    }
    this.sending.set(true);
    this.failure.set(null);
    this.api
      .reviewProposal(proposal.id, approve, this.note(proposal.id))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.sending.set(false);
          this.proposals.reload();
        },
        error: (error: unknown) => {
          this.sending.set(false);
          this.failure.set(failureOf(error));
        },
      });
  }
}

/** A pattern as one value, for the select that offers them. */
function key(pattern: MetaedgeCount): string {
  return `${pattern.source}|${pattern.type}|${pattern.target}`;
}
