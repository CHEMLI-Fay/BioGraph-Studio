import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { provideTestSession, provideTestTranslations } from '../../../testing';
import { GraphApi } from '../../core/graph-api';
import { CommandPalette, PaletteData } from './command-palette';

const METFORMIN = { label: 'Compound', id: 'DB00331', name: 'Metformin', score: 1 };

/** Past the search debounce, or the closing animation. */
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('CommandPalette', () => {
  const close = vi.fn();
  const search = vi.fn((query: string) => of(query.startsWith('metf') ? [METFORMIN] : []));

  // jsdom does not lay out elements.
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  async function render(data?: PaletteData) {
    const pane = document.createElement('div');
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTestSession(),
        provideTestTranslations(),
        { provide: GraphApi, useValue: { search } },
        { provide: DialogRef, useValue: { close, overlayRef: { overlayElement: pane } } },
        ...(data ? [{ provide: DIALOG_DATA, useValue: data }] : []),
      ],
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(CommandPalette);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    const input = element.querySelector('input')!;
    const type = async (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event('input'));
      await pause(250);
      await fixture.whenStable();
    };
    // The entity search answers even an empty query after its debounce, which resets the
    // highlight to the first option.
    const settle = async () => {
      await pause(250);
      await fixture.whenStable();
    };
    const press = async (key: string) => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key }));
      await fixture.whenStable();
    };
    const options = () =>
      [...element.querySelectorAll('[role=option]')].map((option) => ({
        text: option.textContent!.trim(),
        selected: option.getAttribute('aria-selected') === 'true',
      }));
    return { element, navigate, type, press, options, settle };
  }

  beforeEach(() => {
    close.mockClear();
    search.mockClear();
  });

  it('filters views and actions by the text typed', async () => {
    const { type, options } = await render();
    await type('sett');
    expect(options().map((option) => option.text)).toEqual([
      expect.stringContaining('Open settings'),
    ]);
    expect(search).toHaveBeenCalledWith('sett', undefined, 8);
  });

  it('moves the highlight with the arrow keys and wraps around', async () => {
    const { press, options, settle } = await render();
    await settle();
    const count = options().length;
    expect(count).toBeGreaterThan(1);
    expect(options()[0].selected).toBe(true);
    await press('ArrowUp');
    expect(options()[count - 1].selected).toBe(true);
    await press('ArrowDown');
    expect(options()[0].selected).toBe(true);
  });

  it('explores the entity chosen with Enter, then closes', async () => {
    const { type, press, options, navigate } = await render();
    await type('metformin');
    expect(options()).toEqual([{ text: expect.stringContaining('Metformin'), selected: true }]);
    await press('Enter');
    expect(navigate).toHaveBeenCalledWith('/explore/Compound/DB00331');
    await pause(200);
    expect(close).toHaveBeenCalledWith(undefined);
  });

  it('hands settings over to the shell instead of opening them on top', async () => {
    const { type, press } = await render();
    await type('settings');
    await press('Enter');
    await pause(200);
    expect(close).toHaveBeenCalledWith('settings');
  });

  it('lists entities only when choosing where to start exploring', async () => {
    const { element, options } = await render({ mode: 'explore' });
    expect(options()).toEqual([]);
    expect(element.textContent).toContain('Type at least two letters');
  });

  it('does not search for a single letter', async () => {
    const { type } = await render();
    await type('m');
    expect(search).not.toHaveBeenCalled();
  });
});
