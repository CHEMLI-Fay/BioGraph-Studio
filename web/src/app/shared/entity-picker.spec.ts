import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { provideTestTranslations } from '../../testing';
import { GraphApi } from '../core/graph-api';
import { EntityRef } from '../core/models';
import { EntityPicker } from './entity-picker';

const METFORMIN = { label: 'Compound', id: 'DB00331', name: 'Metformin', score: 1 };

@Component({
  imports: [EntityPicker],
  template: `<app-entity-picker label="From" [(value)]="value" />`,
})
class Host {
  readonly value = signal<EntityRef | null>(null);
}

describe('EntityPicker', () => {
  let fixture: ComponentFixture<Host>;
  let input: HTMLInputElement;

  async function type(text: string) {
    input.dispatchEvent(new Event('focusin'));
    input.value = text;
    input.dispatchEvent(new Event('input'));
    // Past the search debounce.
    await new Promise((resolve) => setTimeout(resolve, 250));
    await fixture.whenStable();
  }

  beforeEach(async () => {
    const search = vi.fn((query: string) => of(query.startsWith('metf') ? [METFORMIN] : []));
    TestBed.configureTestingModule({
      providers: [{ provide: GraphApi, useValue: { search } }, provideTestTranslations()],
    });
    fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    input = fixture.nativeElement.querySelector('input');
  });

  it('takes the chosen suggestion as its value', async () => {
    await type('metf');
    const option = document.querySelector<HTMLElement>('mat-option')!;
    expect(option.textContent).toContain('Metformin');
    option.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.value()).toEqual({
      label: 'Compound',
      id: 'DB00331',
      name: 'Metformin',
    });
    expect(input.value).toBe('Metformin');
  });

  it('drops its value as soon as the text is edited, keeping the text', async () => {
    fixture.componentInstance.value.set({ label: 'Compound', id: 'DB00331', name: 'Metformin' });
    await fixture.whenStable();
    expect(input.value).toBe('Metformin');
    await type('Metfor');
    expect(fixture.componentInstance.value()).toBeNull();
    expect(input.value).toBe('Metfor');
  });

  it('says when nothing matches', async () => {
    await type('zzz');
    expect(document.querySelector('mat-option')?.textContent).toContain('No matching entity');
  });
});
