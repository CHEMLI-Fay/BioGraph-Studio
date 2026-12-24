import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { Preferences } from '../core/preferences';
import { CountUp } from './count-up';
import { setNumberLocale } from './numbers';

@Component({
  imports: [CountUp],
  template: `<span [appCountUp]="total()"></span>`,
})
class Host {
  readonly total = signal(1234);
}

/** The motion setting, which the directive reads instead of asking the browser again. */
function provideMotion(reduced: boolean) {
  return { provide: Preferences, useValue: { reducedMotion: () => reduced } };
}

/** Waits for the counting to settle: a few frames of the 700 ms it is given. */
function settled(element: HTMLElement, expected: string): Promise<string> {
  return new Promise((resolve) => {
    const start = performance.now();
    const look = () => {
      const text = element.textContent ?? '';
      if (text === expected || performance.now() - start > 2000) {
        resolve(text);
      } else {
        requestAnimationFrame(look);
      }
    };
    requestAnimationFrame(look);
  });
}

describe('CountUp', () => {
  async function open(reduced: boolean) {
    TestBed.configureTestingModule({ providers: [provideMotion(reduced)] });
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const span = (fixture.nativeElement as HTMLElement).querySelector('span')!;
    return { fixture, span };
  }

  beforeEach(() => setNumberLocale('en'));

  it('writes the figure at once when motion is reduced', async () => {
    const { span } = await open(true);
    expect(span.textContent).toBe('1,234');
  });

  it('counts up to the figure, in the language of the interface', async () => {
    setNumberLocale('fr');
    const { span } = await open(false);
    // It starts from zero rather than from the figure, then settles on it.
    expect(span.textContent).not.toBe('1\u202f234');
    expect(await settled(span, '1\u202f234')).toBe('1\u202f234');
  });

  it('counts again from where it stands when the figure changes', async () => {
    const { fixture, span } = await open(false);
    expect(await settled(span, '1,234')).toBe('1,234');

    fixture.componentInstance.total.set(2000);
    await fixture.whenStable();
    expect(await settled(span, '2,000')).toBe('2,000');
  });
});
