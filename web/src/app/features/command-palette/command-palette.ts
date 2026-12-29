import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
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
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { KIND_ICONS, navFor } from '../../core/navigation';
import { Preferences } from '../../core/preferences';
import { Session } from '../../core/session';
import { Workspace } from '../../core/workspace';
import { EntityAvatar } from '../../shared/entity-avatar';
import { MIN_QUERY, entitySearch } from '../../shared/entity-search';
import { dismiss } from '../../shared/overlay';
import { AssistantDock } from '../assistant/assistant-dock';
import { Tours } from '../tours/tours';

export interface PaletteData {
  /** `explore` lists entities only, to pick where an exploration starts. */
  mode: 'all' | 'explore';
}

/** What the shell should open once the palette has closed. */
export type PaletteResult = 'settings' | 'shortcuts' | 'glossary' | undefined;

export interface PaletteItem {
  group: 'recent' | 'views' | 'tours' | 'actions' | 'entities';
  title: string;
  icon?: string;
  /** Node label, shown as its photograph. */
  label?: string;
  /** Kind of item or keyboard shortcut, on the right. */
  hint?: string;
  run: (newTab: boolean) => PaletteResult | void;
}

/** Ctrl+K palette: reopen recent work, switch view, run an action or explore an entity. */
@Component({
  selector: 'app-command-palette',
  imports: [EntityAvatar, NgIcon, TranslocoDirective],
  templateUrl: './command-palette.html',
  styleUrl: './command-palette.scss',
})
export class CommandPalette {
  private readonly ref = inject<DialogRef<PaletteResult>>(DialogRef);
  private readonly workspace = inject(Workspace);
  private readonly preferences = inject(Preferences);
  private readonly session = inject(Session);
  private readonly transloco = inject(TranslocoService);
  private readonly assistant = inject(AssistantDock);
  private readonly tours = inject(Tours);

  protected readonly mode =
    inject<PaletteData | null>(DIALOG_DATA, { optional: true })?.mode ?? 'all';
  protected readonly query = signal('');
  protected readonly text = computed(() => this.query().trim());
  protected readonly minQuery = MIN_QUERY;
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  private readonly search = entitySearch(this.query);
  protected readonly searching = this.search.searching;
  protected readonly searchFailed = this.search.failed;

  protected readonly items = computed<PaletteItem[]>(() => {
    const t = (key: string) => this.transloco.translate(key);
    const entities: PaletteItem[] = this.search.hits().map((hit) => ({
      group: 'entities',
      title: hit.name,
      label: hit.label,
      hint: t(`types.${hit.label}.title`),
      run: (newTab) =>
        this.workspace.open(`/explore/${hit.label}/${encodeURIComponent(hit.id)}`, { newTab }),
    }));
    if (this.mode === 'explore') {
      return entities;
    }

    const needle = this.text().toLowerCase();
    const recent: PaletteItem[] = needle
      ? []
      : this.workspace
          .recent()
          .slice(0, 5)
          .map((item) => ({
            group: 'recent',
            title: item.title,
            label: item.label,
            icon: KIND_ICONS[item.kind],
            hint: t(`start.kinds.${item.kind}`),
            run: (newTab) => this.workspace.open(item.url, { newTab }),
          }));
    const dark = this.preferences.mode() === 'dark';
    const commands: PaletteItem[] = [
      ...navFor(this.session.role())
        .filter((item) => item.kind !== 'explore')
        .map((item): PaletteItem => ({
          group: 'views',
          title: t(item.title),
          icon: item.icon,
          run: () =>
            item.kind === 'start'
              ? this.workspace.newTab()
              : this.workspace.focusKind(item.kind, item.url),
        })),
      // A tour reaches every space; starting one from the keyboard costs a single line.
      ...this.tours.catalogue.map((tour): PaletteItem => ({
        group: 'tours',
        title: t(`tours.${tour.key}.title`),
        icon: tour.steps[0].kind ? KIND_ICONS[tour.steps[0].kind] : 'lucideSparkles',
        hint: this.transloco.translate('tours.stepCount', { count: tour.steps.length }),
        run: () => this.tours.start(tour),
      })),
      {
        group: 'actions',
        title: t('palette.newTab'),
        icon: 'lucidePlus',
        hint: 'Alt T',
        run: () => this.workspace.newTab(),
      },
      {
        group: 'actions',
        title: t('palette.assistant'),
        icon: 'lucideSparkles',
        hint: 'Alt A',
        // The widget belongs to the frame, so it opens over whatever view is showing.
        run: () => this.assistant.show(),
      },
      {
        group: 'actions',
        title: t(dark ? 'palette.lightTheme' : 'palette.darkTheme'),
        icon: dark ? 'lucideSun' : 'lucideMoon',
        run: () => this.preferences.toggleTheme(),
      },
      {
        group: 'actions',
        title: t('palette.otherLanguage'),
        icon: 'lucideLanguages',
        run: () =>
          this.preferences.set('language', this.preferences.language() === 'fr' ? 'en' : 'fr'),
      },
      {
        group: 'actions',
        title: t('palette.settings'),
        icon: 'lucideSettings',
        hint: 'Ctrl ,',
        run: () => 'settings',
      },
      {
        group: 'actions',
        title: t('palette.shortcuts'),
        icon: 'lucideKeyboard',
        hint: '?',
        run: () => 'shortcuts',
      },
      {
        group: 'actions',
        title: t('palette.glossary'),
        icon: 'lucideBookOpen',
        run: () => 'glossary',
      },
    ];
    return [
      ...recent,
      ...commands.filter((item) => item.title.toLowerCase().includes(needle)),
      ...entities,
    ];
  });

  /** Highlighted row, back on the first one whenever the list changes. */
  protected readonly active = linkedSignal({ source: this.items, computation: () => 0 });

  constructor() {
    // Focus at once, not after the opening animation, so the first keystrokes are kept.
    afterNextRender(() => this.field().nativeElement.focus());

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
        this.choose(item, event.ctrlKey || event.metaKey);
      }
    }
  }

  protected choose(item: PaletteItem, newTab = false): void {
    dismiss(this.ref, item.run(newTab) ?? undefined);
  }
}
