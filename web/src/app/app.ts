import { Component, DOCUMENT, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatTooltip } from '@angular/material/tooltip';
import { Title } from '@angular/platform-browser';
import { RouterOutlet } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { EXPLORE_MODES, NavItem, inExploreSpace, railFor } from './core/navigation';
import { Preferences } from './core/preferences';
import { Session } from './core/session';
import { Workspace } from './core/workspace';
import { AssistantDock } from './features/assistant/assistant-dock';
import { AssistantWidget } from './features/assistant/assistant-widget';
import { Glossary } from './features/glossary/glossary';
import { TourBand } from './features/tours/tour-band';
import { Tours } from './features/tours/tours';
import { setNumberLocale } from './shared/numbers';
import { AccountMenu } from './shell/account-menu';
import { Shell } from './shell/shell';
import { TabStrip } from './shell/tab-strip';

const APP_NAME = 'BioGraph Studio';

/** Keys typed into a field belong to the field, not to the application shortcuts. */
function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return !!element?.closest?.('input, textarea, select, [contenteditable="true"]');
}

/**
 * The application frame: a title bar with the tabs, the search and the account, a side rail
 * with the four spaces, the workspace showing the active tab, and the assistant docked in the
 * corner, which stays open across navigations because it lives here rather than in a view. A
 * guided tour adds its band above the workspace, for the same reason.
 */
@Component({
  selector: 'app-root',
  imports: [
    AccountMenu,
    AssistantWidget,
    MatTooltip,
    NgIcon,
    RouterOutlet,
    TabStrip,
    TourBand,
    TranslocoDirective,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  host: { '(document:keydown)': 'onKeydown($event)' },
})
export class App {
  protected readonly workspace = inject(Workspace);
  protected readonly shell = inject(Shell);
  protected readonly glossary = inject(Glossary);
  protected readonly assistant = inject(AssistantDock);
  protected readonly tours = inject(Tours);
  private readonly session = inject(Session);
  private readonly transloco = inject(TranslocoService);

  protected readonly nav = computed(() => railFor(this.session.role()));

  /** The rail highlights the space of the active tab, and Explore gathers four views. */
  protected readonly activeKind = computed(() => {
    const kind = this.workspace.active()?.kind;
    return inExploreSpace(kind) ? 'explore' : kind;
  });

  protected readonly modes = EXPLORE_MODES;
  /** The modes show above the Explore space only, where they are the ways of looking. */
  protected readonly inExplore = computed(() => inExploreSpace(this.workspace.active()?.kind));
  /** Which way of looking is on screen; an entity's record belongs to the network. */
  protected readonly modeKind = computed(() => {
    const kind = this.workspace.active()?.kind;
    return kind === 'entity' ? 'explore' : kind;
  });

  private readonly lang = toSignal(this.transloco.langChanges$, {
    initialValue: this.transloco.getActiveLang(),
  });
  private readonly now = signal(new Date());
  protected readonly date = computed(() =>
    new Intl.DateTimeFormat(this.lang(), {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(this.now()),
  );
  protected readonly time = computed(() =>
    new Intl.DateTimeFormat(this.lang(), { hour: '2-digit', minute: '2-digit' }).format(this.now()),
  );
  protected readonly isoNow = computed(() => this.now().toISOString());

  private readonly defaultTitles = toSignal(this.transloco.selectTranslateObject('tabs'), {
    initialValue: {} as Record<string, string>,
  });

  constructor() {
    // Injecting the preferences applies the saved theme and motion before the first paint.
    // The interface then follows the language chosen, once its texts are loaded, so the two
    // languages are never mixed on screen.
    const preferences = inject(Preferences);
    const document = inject(DOCUMENT);
    effect(() => {
      const language = preferences.language();
      this.transloco.load(language).subscribe(() => {
        setNumberLocale(language);
        this.transloco.setActiveLang(language);
        document.documentElement.lang = language;
      });
    });

    const clock = setInterval(() => this.now.set(new Date()), 15_000);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));

    // The browser tab shows what the active tab shows.
    const title = inject(Title);
    effect(() => {
      const tab = this.workspace.active();
      const name = tab ? tab.title || this.defaultTitles()[tab.kind] : '';
      title.setTitle(name ? `${name} - ${APP_NAME}` : APP_NAME);
    });
  }

  protected go(item: NavItem): void {
    if (item.kind === 'explore') {
      // Exploring starts from an entity: the latest explorer tab, or a search for one.
      const explorer = [...this.workspace.tabs()].reverse().find((tab) => tab.kind === 'explore');
      if (explorer) {
        this.workspace.activate(explorer.id);
      } else {
        this.shell.openPalette('explore');
      }
      return;
    }
    if (item.kind === 'start') {
      this.workspace.newTab();
      return;
    }
    this.workspace.focusKind(item.kind, item.url);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const command = event.ctrlKey || event.metaKey;
    if (command && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.shell.openPalette();
    } else if (command && !event.altKey && event.key === ',') {
      event.preventDefault();
      this.shell.openSettings();
    } else if (event.altKey && !command) {
      this.onAltKey(event);
    } else if (event.key === '?' && !command && !isTyping(event.target)) {
      event.preventDefault();
      this.shell.openShortcuts();
    }
  }

  private onAltKey(event: KeyboardEvent): void {
    const key = event.key.toLowerCase();
    // Digits are read from the physical key, so Alt+1 works on every keyboard layout.
    const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
    if (key === 'a') {
      event.preventDefault();
      this.assistant.toggle();
    } else if (key === 't') {
      event.preventDefault();
      this.workspace.newTab();
    } else if (key === 'w') {
      event.preventDefault();
      const active = this.workspace.activeId();
      if (active) {
        this.workspace.close(active);
      }
    } else if (digit) {
      event.preventDefault();
      const tab = this.workspace.tabs()[Number(digit) - 1];
      if (tab) {
        this.workspace.activate(tab.id);
      }
    }
  }
}
