import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { Working } from './working';

@Component({
  imports: [Working],
  template: `<app-working [step]="step" [done]="done()" [total]="total()" [hint]="hint" />`,
})
class Host {
  readonly step = 'Reading the relationships';
  readonly hint = '';
  readonly done = signal(0);
  readonly total = signal(0);
}

describe('Working', () => {
  async function open() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return {
      fixture,
      host: fixture.componentInstance,
      page: fixture.nativeElement as HTMLElement,
    };
  }

  it('names the step it is on', async () => {
    const { page } = await open();

    expect(page.querySelector('.step')!.textContent).toContain('Reading the relationships');
    expect(page.querySelector('[role="status"]')).not.toBeNull();
  });

  it('measures nothing when a single request is open', async () => {
    const { page } = await open();

    // No count, no progressbar role: there is nothing honest to report but the step.
    expect(page.querySelector('.count')).toBeNull();
    expect(page.querySelector('[role="progressbar"]')).toBeNull();
    expect(page.querySelector('.track')!.classList.contains('measured')).toBe(false);
  });

  it('fills to the share of the parts that are in', async () => {
    const { fixture, host, page } = await open();

    host.total.set(4);
    host.done.set(3);
    await fixture.whenStable();

    const track = page.querySelector('.track')!;
    expect(track.getAttribute('role')).toBe('progressbar');
    expect(track.getAttribute('aria-valuenow')).toBe('3');
    expect(track.getAttribute('aria-valuemax')).toBe('4');
    expect((page.querySelector('.fill') as HTMLElement).style.width).toBe('75%');
    expect(page.querySelector('.count')!.textContent).toContain('3');
  });

  it('counts a second part but not a single one', async () => {
    const { fixture, host, page } = await open();

    host.total.set(1);
    host.done.set(1);
    await fixture.whenStable();
    expect(page.querySelector('.count')).toBeNull();

    host.total.set(2);
    await fixture.whenStable();
    expect(page.querySelector('.count')).not.toBeNull();
  });
});
