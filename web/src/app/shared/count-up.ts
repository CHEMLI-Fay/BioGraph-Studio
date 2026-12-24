import { Directive, ElementRef, effect, inject, input, untracked } from '@angular/core';

import { Preferences } from '../core/preferences';
import { numberFormat } from './numbers';

/** Long enough to read as counting, short enough not to hold up the figure. */
const DURATION = 700;

/**
 * A figure that counts up to its value when it first appears, and on every later change.
 *
 * It writes the element's text itself, so the template holds the directive instead of an
 * interpolation. Figures follow the interface language, like the `count` pipe. With
 * reduced motion, chosen in the settings or by the system, the value is written at once.
 */
@Directive({ selector: '[appCountUp]' })
export class CountUp {
  readonly value = input.required<number>({ alias: 'appCountUp' });

  private readonly element = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
  private readonly preferences = inject(Preferences);
  private frame = 0;
  private shown = 0;

  constructor() {
    effect((onCleanup) => {
      const target = this.value();
      const reduced = this.preferences.reducedMotion();
      untracked(() => this.run(target, reduced));
      onCleanup(() => cancelAnimationFrame(this.frame));
    });
  }

  private run(target: number, reduced: boolean): void {
    cancelAnimationFrame(this.frame);
    const from = this.shown;
    if (reduced || from === target) {
      this.write(target);
      return;
    }
    const start = performance.now();
    // The elapsed time is read from the same clock as the start, rather than from the
    // timestamp the callback receives, whose origin is not guaranteed to be the same one.
    const step = () => {
      const share = Math.min(1, Math.max(0, (performance.now() - start) / DURATION));
      // Fast at first, settling on the figure: the same easing as the rest of the interface.
      const eased = 1 - Math.pow(1 - share, 3);
      this.write(Math.round(from + (target - from) * eased));
      if (share < 1) {
        this.frame = requestAnimationFrame(step);
      }
    };
    this.frame = requestAnimationFrame(step);
  }

  private write(value: number): void {
    this.shown = value;
    this.element.textContent = numberFormat().format(value);
  }
}
