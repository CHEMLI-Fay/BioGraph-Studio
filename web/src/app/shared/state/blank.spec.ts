import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideIcons } from '@ng-icons/core';
import { lucideLink2Off } from '@ng-icons/lucide';

import { Blank } from './blank';

@Component({
  imports: [Blank],
  template: `
    <app-blank icon="lucideLink2Off" [title]="title" [message]="message()" [tone]="tone()">
      @if (action()) {
        <button type="button">Search further</button>
      }
    </app-blank>
  `,
})
class Host {
  readonly title = 'Nothing connects them';
  readonly message = signal('');
  readonly tone = signal<'plain' | 'bad'>('plain');
  readonly action = signal(false);
}

describe('Blank', () => {
  async function open() {
    TestBed.configureTestingModule({ providers: [provideIcons({ lucideLink2Off })] });
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return {
      fixture,
      host: fixture.componentInstance,
      page: fixture.nativeElement as HTMLElement,
    };
  }

  it('shows the title alone when there is nothing to add', async () => {
    const { page } = await open();

    expect(page.querySelector('.title')!.textContent).toContain('Nothing connects them');
    expect(page.querySelector('.message')).toBeNull();
    // An action nobody passed leaves no gap on screen.
    expect(getComputedStyle(page.querySelector('.action')!).display).toBe('none');
  });

  it('carries the sentence and the action the view passes in', async () => {
    const { fixture, host, page } = await open();

    host.message.set('No path of 3 hops or fewer connects these entities.');
    host.action.set(true);
    await fixture.whenStable();

    expect(page.querySelector('.message')!.textContent).toContain('3 hops or fewer');
    expect(page.querySelector('.action button')!.textContent).toContain('Search further');
  });

  it('speaks up only when the emptiness is a failure', async () => {
    const { fixture, host, page } = await open();

    expect(page.querySelector('[role="alert"]')).toBeNull();

    host.tone.set('bad');
    await fixture.whenStable();

    expect(page.querySelector('[role="alert"]')).not.toBeNull();
    expect(page.querySelector('.blank')!.classList.contains('bad')).toBe(true);
  });
});
