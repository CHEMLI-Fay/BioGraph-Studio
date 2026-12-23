import { Dialog, DialogConfig, DialogRef } from '@angular/cdk/dialog';
import { ComponentType, createGlobalPositionStrategy } from '@angular/cdk/overlay';
import { Injectable, Injector, inject } from '@angular/core';
import { filter, merge, takeUntil } from 'rxjs';

/**
 * The containers a view can open, each with its own place and motion:
 * - `modal`: centred over a dimmed page, for tasks that need full attention (settings);
 * - `sheet`: a side sheet sliding in from the right, for details beside the work;
 * - `palette`: a command bar dropping from the top, for keyboard-first navigation.
 */
export type OverlayKind = 'modal' | 'sheet' | 'palette';

const CLOSE_DURATION_MS = 160;

@Injectable({ providedIn: 'root' })
export class Overlays {
  private readonly dialog = inject(Dialog);
  private readonly injector = inject(Injector);

  open<R = unknown, D = unknown, C = unknown>(
    component: ComponentType<C>,
    kind: OverlayKind,
    config: DialogConfig<D, DialogRef<R, C>> = {},
  ): DialogRef<R, C> {
    const position = createGlobalPositionStrategy(this.injector);
    if (kind === 'sheet') {
      position.right('8px').top('8px');
    } else if (kind === 'palette') {
      position.centerHorizontally().top('12vh');
    } else {
      position.centerHorizontally().centerVertically();
    }
    const ref = this.dialog.open<R, D, C>(component, {
      positionStrategy: position,
      panelClass: kind,
      backdropClass: 'scrim',
      hasBackdrop: true,
      // Escape and clicks outside go through dismiss(), which plays the closing animation.
      disableClose: true,
      maxWidth: 'calc(100vw - 16px)',
      height: kind === 'sheet' ? 'calc(100vh - 16px)' : undefined,
      ...config,
    });
    merge(
      ref.backdropClick,
      ref.keydownEvents.pipe(filter((event) => event.key === 'Escape' && !event.defaultPrevented)),
    )
      .pipe(takeUntil(ref.closed))
      .subscribe(() => dismiss(ref));
    return ref;
  }
}

/** Closes an overlay after its closing animation. */
export function dismiss<R, C>(ref: DialogRef<R, C>, result?: R): void {
  const pane = ref.overlayRef.overlayElement;
  if (pane.classList.contains('closing')) {
    return;
  }
  pane.classList.add('closing');
  ref.overlayRef.backdropElement?.classList.add('closing');
  const reduced = pane.ownerDocument.documentElement.classList.contains('reduce-motion');
  setTimeout(() => ref.close(result), reduced ? 0 : CLOSE_DURATION_MS);
}
