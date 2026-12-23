import { Dialog } from '@angular/cdk/dialog';
import { Injectable, inject } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';

import {
  CommandPalette,
  PaletteData,
  PaletteResult,
} from '../features/command-palette/command-palette';
import { Glossary } from '../features/glossary/glossary';
import { Overlays } from '../shared/overlay';
import { SettingsData, SettingsDialog, SettingsSection } from './settings-dialog';
import { ShortcutsDialog } from './shortcuts-dialog';

/**
 * Opens the application-wide overlays: the command palette, settings, the shortcut list and
 * the glossary.
 * Only one is open at a time, so a shortcut pressed twice never stacks them.
 */
@Injectable({ providedIn: 'root' })
export class Shell {
  private readonly dialog = inject(Dialog);
  private readonly glossary = inject(Glossary);
  private readonly overlays = inject(Overlays);
  private readonly transloco = inject(TranslocoService);

  openPalette(mode: PaletteData['mode'] = 'all'): void {
    if (this.dialog.openDialogs.length) {
      return;
    }
    const ref = this.overlays.open<PaletteResult, PaletteData>(CommandPalette, 'palette', {
      width: '640px',
      ariaLabel: this.transloco.translate('palette.label'),
      // The palette focuses its own field at once, before the opening animation ends.
      autoFocus: false,
      data: { mode },
    });
    // Settings, shortcuts and the glossary open once the palette has gone, never on top of it.
    ref.closed.subscribe((result) => {
      if (result === 'settings') {
        this.openSettings();
      } else if (result === 'shortcuts') {
        this.openShortcuts();
      } else if (result === 'glossary') {
        this.glossary.show();
      }
    });
  }

  openSettings(section: SettingsSection = 'profile'): void {
    if (this.dialog.openDialogs.length) {
      return;
    }
    this.overlays.open<void, SettingsData>(SettingsDialog, 'modal', {
      width: '820px',
      height: 'min(620px, calc(100vh - 32px))',
      ariaLabel: this.transloco.translate('settings.title'),
      // Focus on the dialog itself: Tab then walks through its sections.
      autoFocus: 'dialog',
      data: { section },
    });
  }

  openShortcuts(): void {
    if (this.dialog.openDialogs.length) {
      return;
    }
    this.overlays.open(ShortcutsDialog, 'modal', {
      width: '600px',
      ariaLabel: this.transloco.translate('shortcuts.title'),
      autoFocus: 'dialog',
    });
  }
}
