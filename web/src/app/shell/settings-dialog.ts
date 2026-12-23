import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, inject, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { DATA_SOURCES, IMAGE_CREDITS } from '../core/credits';
import { labelStyle } from '../core/labels';
import {
  ExpansionSize,
  LANGUAGES,
  MotionChoice,
  Preferences,
  ThemeChoice,
} from '../core/preferences';
import { Session } from '../core/session';
import { dismiss } from '../shared/overlay';

export type SettingsSection = 'profile' | 'appearance' | 'graph' | 'about';

export interface SettingsData {
  section?: SettingsSection;
}

const SECTIONS: { id: SettingsSection; icon: string }[] = [
  { id: 'profile', icon: 'lucideUser' },
  { id: 'appearance', icon: 'lucidePalette' },
  { id: 'graph', icon: 'lucideWaypoints' },
  { id: 'about', icon: 'lucideInfo' },
];

/** The person's account, display and graph preferences, and the credits, in one modal. */
@Component({
  selector: 'app-settings-dialog',
  imports: [NgIcon, TranslocoDirective],
  templateUrl: './settings-dialog.html',
  styleUrl: './settings-dialog.scss',
})
export class SettingsDialog {
  private readonly ref = inject(DialogRef);
  private readonly data = inject<SettingsData | null>(DIALOG_DATA, { optional: true });
  protected readonly session = inject(Session);
  protected readonly preferences = inject(Preferences);

  protected readonly profile = this.session.profile;
  protected readonly sections = SECTIONS;
  protected readonly section = signal<SettingsSection>(this.data?.section ?? 'profile');

  protected readonly languages = LANGUAGES;
  protected readonly themes: ThemeChoice[] = ['light', 'dark', 'system'];
  protected readonly motions: MotionChoice[] = ['system', 'full', 'reduced'];
  protected readonly sizes: ExpansionSize[] = [10, 25, 50];
  protected readonly sources = Object.entries(DATA_SOURCES).map(([label, sources]) => ({
    label,
    style: labelStyle(label),
    sources,
  }));
  protected readonly credits = IMAGE_CREDITS;

  protected close(): void {
    dismiss(this.ref);
  }
}
