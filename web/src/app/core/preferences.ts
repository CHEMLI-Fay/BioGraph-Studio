import { DOCUMENT, Injectable, Signal, computed, effect, inject, signal } from '@angular/core';

import { Session } from './session';

export type ThemeChoice = 'light' | 'dark' | 'system';
export type MotionChoice = 'system' | 'full' | 'reduced';
export type ExpansionSize = 10 | 25 | 50;
export type Language = 'en' | 'fr';

export const LANGUAGES: Language[] = ['en', 'fr'];

export interface PreferenceValues {
  language: Language;
  theme: ThemeChoice;
  motion: MotionChoice;
  /** Neighbours added each time a node is expanded. */
  expansion: ExpansionSize;
  /** Relationship names drawn on every edge rather than on hover only. */
  edgeLabels: boolean;
}

export const DEFAULT_PREFERENCES: PreferenceValues = {
  // The browser's language until the person chooses one.
  language: globalThis.navigator?.language?.toLowerCase().startsWith('fr') ? 'fr' : 'en',
  theme: 'light',
  motion: 'system',
  expansion: 25,
  edgeLabels: false,
};

const ALLOWED: { [K in keyof PreferenceValues]: readonly PreferenceValues[K][] } = {
  language: LANGUAGES,
  theme: ['light', 'dark', 'system'],
  motion: ['system', 'full', 'reduced'],
  expansion: [10, 25, 50],
  edgeLabels: [true, false],
};

/** Saved values that are still valid, over the defaults: a stale or edited entry never breaks the app. */
export function sanitize(saved: Partial<PreferenceValues> | null): PreferenceValues {
  const values = { ...DEFAULT_PREFERENCES };
  for (const key of Object.keys(ALLOWED) as (keyof PreferenceValues)[]) {
    const value = saved?.[key];
    if ((ALLOWED[key] as readonly unknown[]).includes(value)) {
      (values as Record<string, unknown>)[key] = value;
    }
  }
  return values;
}

function mediaQuery(window: Window | null, query: string): Signal<boolean> {
  const list = window?.matchMedia?.(query);
  const matches = signal(list?.matches ?? false);
  list?.addEventListener('change', (event) => matches.set(event.matches));
  return matches;
}

/**
 * Each person's display choices, saved with their workspace. Applies the theme and the
 * motion setting to the document: `color-scheme` switches every light-dark() colour, and
 * the `reduce-motion` class shortens every animation.
 */
@Injectable({ providedIn: 'root' })
export class Preferences {
  private readonly session = inject(Session);
  private readonly document = inject(DOCUMENT);
  private readonly prefersDark = mediaQuery(
    this.document.defaultView,
    '(prefers-color-scheme: dark)',
  );
  private readonly prefersLessMotion = mediaQuery(
    this.document.defaultView,
    '(prefers-reduced-motion: reduce)',
  );

  private readonly values = signal(sanitize(this.session.read('preferences')));

  readonly language = computed(() => this.values().language);
  readonly theme = computed(() => this.values().theme);
  readonly motion = computed(() => this.values().motion);
  readonly expansion = computed(() => this.values().expansion);
  readonly edgeLabels = computed(() => this.values().edgeLabels);

  /** The theme actually shown. */
  readonly mode = computed<'light' | 'dark'>(() => {
    const theme = this.theme();
    return theme === 'system' ? (this.prefersDark() ? 'dark' : 'light') : theme;
  });

  readonly reducedMotion = computed(() => {
    const motion = this.motion();
    return motion === 'system' ? this.prefersLessMotion() : motion === 'reduced';
  });

  constructor() {
    effect(() => {
      const root = this.document.documentElement;
      root.style.colorScheme = this.mode();
      root.classList.toggle('reduce-motion', this.reducedMotion());
    });
    effect(() => this.session.write('preferences', this.values()));
  }

  set<K extends keyof PreferenceValues>(key: K, value: PreferenceValues[K]): void {
    this.values.update((values) => ({ ...values, [key]: value }));
  }

  toggleTheme(): void {
    this.set('theme', this.mode() === 'dark' ? 'light' : 'dark');
  }
}
