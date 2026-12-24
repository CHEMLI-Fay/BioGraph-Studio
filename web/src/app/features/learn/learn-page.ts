import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';
import { forkJoin } from 'rxjs';

import { GraphApi } from '../../core/graph-api';
import { CypherResult } from '../../core/models';
import { Session } from '../../core/session';
import { CypherEditor } from '../../shared/cypher-editor';
import { Grade, grade } from './grading';
import { LESSONS, Lesson } from './lessons';

/** Where the lessons already passed are kept, under the subject of the person signed in. */
const STORAGE = 'learn.passed';
/** Rows of the attempt shown under the verdict. */
const PREVIEW = 8;

/** Why the attempt did not run, as opposed to running and being wrong. */
export type Failure = 'refused' | 'timeout' | 'failed';

export function failureOf(error: unknown): Failure {
  if (!(error instanceof HttpErrorResponse)) {
    return 'failed';
  }
  if (error.status === 504) {
    return 'timeout';
  }
  return error.status === 400 ? 'refused' : 'failed';
}

interface Outcome {
  grade: Grade | null;
  result: CypherResult | null;
  failure: Failure | null;
}

const UNANSWERED: Outcome = { grade: null, result: null, failure: null };

/**
 * Learning mode: short Cypher lessons answered on the real graph.
 *
 * An attempt is checked by running the lesson's reference query beside it and comparing
 * the rows, so the lessons stay correct whatever the import holds, and a learner who
 * reaches the same rows by another query passes. Hints are revealed one at a time, and
 * the lessons already passed are kept per person.
 */
@Component({
  selector: 'app-learn-page',
  imports: [CypherEditor, NgIcon, TranslocoDirective],
  templateUrl: './learn-page.html',
  styleUrl: './learn-page.scss',
})
export class LearnPage {
  private readonly api = inject(GraphApi);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  /** Bound from the query parameter: the lesson open in this tab. */
  readonly lesson = input<string>();

  protected readonly lessons = LESSONS;
  protected readonly current = computed(
    () => LESSONS.find((lesson) => lesson.key === this.lesson()) ?? LESSONS[0],
  );

  /** The lessons passed so far; read once, then kept in step with the storage. */
  protected readonly passed = signal<string[]>(this.session.read<string[]>(STORAGE) ?? []);
  protected readonly progress = computed(
    () => LESSONS.filter((lesson) => this.passed().includes(lesson.key)).length,
  );

  /** The editor's text, the verdict and the hints all start again on a new lesson. */
  protected readonly attempt = linkedSignal(() => this.current().start);
  protected readonly outcome = linkedSignal<Lesson, Outcome>({
    source: this.current,
    computation: () => UNANSWERED,
  });
  protected readonly hints = linkedSignal<Lesson, number>({
    source: this.current,
    computation: () => 0,
  });
  protected readonly checking = signal(false);

  protected readonly rows = computed(() => this.outcome().result?.rows.slice(0, PREVIEW) ?? []);
  /** The indices of the hints revealed so far, for the template to loop over. */
  protected readonly shown = computed(() => Array.from({ length: this.hints() }, (_, at) => at));
  protected readonly next = computed(() => {
    const index = LESSONS.indexOf(this.current());
    return index >= 0 && index + 1 < LESSONS.length ? LESSONS[index + 1] : null;
  });

  /** The lesson lives in the URL, so a tab comes back on the one it was showing. */
  protected open(lesson: Lesson): void {
    void this.router.navigate([], { queryParams: { lesson: lesson.key } });
  }

  protected reveal(): void {
    this.hints.update((shown) => Math.min(shown + 1, this.current().hints));
  }

  protected restart(): void {
    this.attempt.set(this.current().start);
    this.outcome.set(UNANSWERED);
  }

  /** Runs the attempt and the reference answer, and compares what came back. */
  protected check(): void {
    const query = this.attempt().trim();
    if (!query || this.checking()) {
      return;
    }
    const lesson = this.current();
    this.checking.set(true);
    forkJoin({
      mine: this.api.runCypher(query),
      reference: this.api.runCypher(lesson.reference),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ mine, reference }) => {
          const verdict = grade(mine, reference);
          this.outcome.set({ grade: verdict, result: mine, failure: null });
          this.checking.set(false);
          if (verdict.verdict === 'correct') {
            this.remember(lesson.key);
          }
        },
        error: (error: unknown) => {
          this.outcome.set({ grade: null, result: null, failure: failureOf(error) });
          this.checking.set(false);
        },
      });
  }

  /** A cell of the attempt's table; entities come back as objects and are shown as text. */
  protected text(value: unknown): string {
    if (value === null || value === undefined) {
      return '-';
    }
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  private remember(key: string): void {
    if (this.passed().includes(key)) {
      return;
    }
    const passed = [...this.passed(), key];
    this.passed.set(passed);
    this.session.write(STORAGE, passed);
  }
}
