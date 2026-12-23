import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { GraphApi } from '../../core/graph-api';
import { CommandPalette } from './command-palette';

const METFORMIN = { label: 'Compound', id: 'DB00331', name: 'Metformin', score: 1 };

describe('CommandPalette', () => {
  const close = vi.fn();
  const search = vi.fn((query: string) => of(query.startsWith('metf') ? [METFORMIN] : []));

  // jsdom does not lay out elements.
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  async function render() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: GraphApi, useValue: { search } },
        { provide: MatDialogRef, useValue: { close } },
      ],
    });
    const fixture = TestBed.createComponent(CommandPalette);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    const input = element.querySelector('input')!;
    const type = async (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event('input'));
      // Past the search debounce.
      await new Promise((resolve) => setTimeout(resolve, 250));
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
    return { type, press, options };
  }

  beforeEach(() => {
    close.mockClear();
    search.mockClear();
  });

  it('filters pages and actions by the text typed', async () => {
    const { type, options } = await render();
    await type('expl');
    expect(options().map((option) => option.text)).toEqual(['hubGraph explorer']);
    expect(search).toHaveBeenCalledWith('expl', undefined, 8);
  });

  it('moves the highlight with the arrow keys and wraps around', async () => {
    const { press, options } = await render();
    const count = options().length;
    expect(options()[0].selected).toBe(true);
    await press('ArrowUp');
    expect(options()[count - 1].selected).toBe(true);
    await press('ArrowDown');
    expect(options()[0].selected).toBe(true);
  });

  it('opens the entity chosen with Enter and closes the palette', async () => {
    const { type, press, options } = await render();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await type('metformin');
    expect(options()).toEqual([{ text: expect.stringContaining('Metformin'), selected: true }]);
    await press('Enter');
    expect(close).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/entities', 'Compound', 'DB00331']);
  });

  it('does not search for a single letter', async () => {
    const { type } = await render();
    await type('m');
    expect(search).not.toHaveBeenCalled();
  });
});
