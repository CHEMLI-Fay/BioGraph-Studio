import { DialogRef } from '@angular/cdk/dialog';
import { Injectable, inject } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';

import { Overlays } from '../../shared/overlay';
import { GlossaryData, GlossarySheet } from './glossary-sheet';

/** Opens the glossary beside the work, at most once, from the rail, the palette or a term. */
@Injectable({ providedIn: 'root' })
export class Glossary {
  private readonly overlays = inject(Overlays);
  private readonly transloco = inject(TranslocoService);
  private open?: DialogRef<void, GlossarySheet>;

  show(term?: string): void {
    if (this.open) {
      return;
    }
    this.open = this.overlays.open<void, GlossaryData, GlossarySheet>(GlossarySheet, 'sheet', {
      width: '440px',
      ariaLabel: this.transloco.translate('glossary.title'),
      autoFocus: term ? 'dialog' : 'input',
      data: { term },
    });
    this.open.closed.subscribe(() => (this.open = undefined));
  }
}
