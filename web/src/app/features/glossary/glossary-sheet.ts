import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, ElementRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { LABELS } from '../../core/labels';
import { EntityAvatar } from '../../shared/entity-avatar';
import { dismiss } from '../../shared/overlay';

export interface GlossaryData {
  /** The term to show first, when the sheet opens from a word of the interface. */
  term?: string;
}

/** Terms under glossary.terms, in reading order. Entity types come from their own texts. */
const GROUPS = [
  { key: 'graph', terms: ['entity', 'relationship', 'kindOfLink', 'directed', 'path', 'hop'] },
  {
    key: 'analysis',
    terms: ['degree', 'component', 'community', 'louvain', 'pagerank', 'embedding', 'family'],
  },
  { key: 'sources', terms: ['hetionet', 'geneOntology'] },
];

interface Entry {
  key: string;
  term: string;
  definition: string;
  /** Set on entity types, which show their photograph. */
  label?: string;
}

/** Lower case without accents, so "modularite" finds "modularité". */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** The words of the graph and of its analysis, defined in the interface language. */
@Component({
  selector: 'app-glossary-sheet',
  imports: [EntityAvatar, NgIcon, TranslocoDirective],
  template: `
    <div class="sheet" *transloco="let t">
      <header class="head">
        <span class="head-icon"><ng-icon name="lucideBookOpen" size="18" /></span>
        <h1>{{ t('glossary.title') }}</h1>
        <button
          class="icon-btn"
          type="button"
          [attr.aria-label]="t('common.close')"
          (click)="close()"
        >
          <ng-icon name="lucideX" />
        </button>
      </header>
      <label class="search">
        <ng-icon name="lucideSearch" />
        <input
          class="field"
          type="search"
          [placeholder]="t('glossary.search')"
          [attr.aria-label]="t('glossary.search')"
          [value]="query()"
          (input)="query.set($any($event.target).value)"
        />
      </label>
      <div class="body">
        @for (group of groups(); track group.key) {
          <section>
            <h2 class="eyebrow">{{ t('glossary.groups.' + group.key) }}</h2>
            <dl>
              @for (entry of group.entries; track entry.key) {
                <div class="entry" [class.current]="entry.key === current">
                  <dt>
                    @if (entry.label) {
                      <app-entity-avatar [label]="entry.label" [size]="22" [decorative]="true" />
                    }
                    {{ entry.term }}
                  </dt>
                  <dd>{{ entry.definition }}</dd>
                </div>
              }
            </dl>
          </section>
        } @empty {
          <p class="muted">{{ t('glossary.none', { query: query() }) }}</p>
        }
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
      height: 100%;
    }

    .sheet {
      display: grid;
      grid-template-rows: auto auto minmax(0, 1fr);
      height: 100%;
    }

    .head {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 18px 20px 12px;

      h1 {
        flex: 1;
        font-size: var(--text-lg);
        font-weight: 650;
      }
    }

    .head-icon {
      display: grid;
      place-items: center;
      width: 34px;
      height: 34px;
      border-radius: var(--radius);
      background: var(--accent-soft);
      color: var(--accent-text);
    }

    .search {
      position: relative;
      margin: 0 20px 8px;

      ng-icon {
        position: absolute;
        top: 50%;
        left: 11px;
        color: var(--text-3);
        transform: translateY(-50%);
      }

      .field {
        width: 100%;
        padding-left: 34px;
      }
    }

    .body {
      overflow-y: auto;
      padding: 6px 20px 24px;
    }

    section + section {
      margin-top: 18px;
    }

    dl {
      display: grid;
      gap: 2px;
      margin: 6px 0 0;
    }

    .entry {
      padding: 10px 12px;
      border-radius: var(--radius);
      transition: background var(--duration);

      &.current {
        background: var(--accent-soft);
      }
    }

    dt {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: var(--text-md);
      font-weight: 600;
    }

    dd {
      margin: 4px 0 0;
      color: var(--text-2);
      font-size: var(--text-base);
      line-height: 1.5;
    }
  `,
})
export class GlossarySheet {
  private readonly ref = inject(DialogRef);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);

  protected readonly current = inject<GlossaryData | null>(DIALOG_DATA, { optional: true })?.term;
  protected readonly query = signal('');

  private readonly all = computed(() => {
    const lang = this.lang();
    const t = (key: string) => this.transloco.translate(key);
    return [
      ...GROUPS.map((group) => ({
        key: group.key,
        entries: group.terms.map<Entry>((key) => ({
          key,
          term: t(`glossary.terms.${key}.term`),
          definition: t(`glossary.terms.${key}.definition`),
        })),
      })),
      {
        key: 'types',
        entries: LABELS.map<Entry>((label) => ({
          key: label,
          label,
          term: t(`types.${label}.title`),
          definition: t(`types.${label}.description`),
        })).sort((a, b) => a.term.localeCompare(b.term, lang)),
      },
    ];
  });

  protected readonly groups = computed(() => {
    const needle = fold(this.query().trim());
    return this.all()
      .map((group) => ({
        ...group,
        entries: group.entries.filter((entry) =>
          fold(`${entry.term} ${entry.definition}`).includes(needle),
        ),
      }))
      .filter((group) => group.entries.length);
  });

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() =>
      host.querySelector<HTMLElement>('.current')?.scrollIntoView?.({ block: 'center' }),
    );
  }

  protected close(): void {
    dismiss(this.ref);
  }
}
