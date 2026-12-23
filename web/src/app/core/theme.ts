import { DOCUMENT, Injectable, effect, inject, signal } from '@angular/core';

export type ThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'biograph.theme';

/** Light or dark theme: the user's last choice, otherwise the operating system's. */
@Injectable({ providedIn: 'root' })
export class Theme {
  private readonly document = inject(DOCUMENT);
  private readonly window = this.document.defaultView;

  readonly mode = signal<ThemeMode>(this.initialMode());

  constructor() {
    effect(() => {
      this.document.documentElement.style.colorScheme = this.mode();
    });
  }

  toggle(): void {
    const next = this.mode() === 'dark' ? 'light' : 'dark';
    this.mode.set(next);
    this.window?.localStorage.setItem(STORAGE_KEY, next);
  }

  private initialMode(): ThemeMode {
    const saved = this.window?.localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
    return this.window?.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
}
