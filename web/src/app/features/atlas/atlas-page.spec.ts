import { Component, input, output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { provideTestTranslations } from '../../../testing';
import { GraphApi } from '../../core/graph-api';
import { NeighborPage, NeighborQuery } from '../../core/models';
import { AtlasPage } from './atlas-page';
import { BodyScene } from './body-scene';

/** Stands in for the WebGL scene, which the test environment cannot draw. */
@Component({ selector: 'app-body-scene', template: '' })
class FakeScene {
  readonly selected = input<string | null>(null);
  readonly picked = output<string>();
  readonly unavailable = output<void>();
}

function neighborPage(label: string, total: number, names: string[]): NeighborPage {
  return {
    total,
    limit: 8,
    offset: 0,
    items: names.map((name, index) => ({
      relationship_type: label === 'Disease' ? 'LOCALIZES' : 'EXPRESSES',
      direction: label === 'Disease' ? 'in' : 'out',
      relationship_properties: {},
      entity: { label, id: `${label}:${index}`, name },
      importance: names.length - index,
    })),
  };
}

describe('AtlasPage', () => {
  let fixture: ComponentFixture<AtlasPage>;
  const neighbors = vi.fn((label: string, id: string, query: NeighborQuery) =>
    of(
      query.neighbor_label === 'Disease'
        ? neighborPage('Disease', 20, ['hepatitis B', 'liver cancer'])
        : neighborPage('Gene', 11246, ['ALB']),
    ),
  );
  const scene = () => fixture.debugElement.query(By.directive(FakeScene)).componentInstance;
  const text = () => fixture.nativeElement.textContent as string;

  beforeEach(() => {
    neighbors.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTestTranslations(),
        { provide: GraphApi, useValue: { neighbors } },
      ],
    });
    TestBed.overrideComponent(AtlasPage, {
      remove: { imports: [BodyScene] },
      add: { imports: [FakeScene] },
    });
    fixture = TestBed.createComponent(AtlasPage);
  });

  it('lists the organs and asks for one', async () => {
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelectorAll('.organs button')).toHaveLength(17);
    expect(text()).toContain('Choose an organ on the body or in the list.');
    expect(neighbors).not.toHaveBeenCalled();
  });

  it('shows the diseases and genes of the organ named in the URL', async () => {
    fixture.componentRef.setInput('organ', 'liver');
    await fixture.whenStable();
    expect(neighbors).toHaveBeenCalledWith('Anatomy', 'UBERON:0002107', {
      rel_type: 'LOCALIZES',
      neighbor_label: 'Disease',
      limit: 8,
    });
    expect(text()).toContain('UBERON:0002107');
    expect(text()).toContain('11,246');
    expect(text()).toContain('hepatitis B');
    expect(scene().selected()).toBe('liver');
    const pressed = fixture.nativeElement.querySelector('.organs [aria-pressed="true"]');
    expect(pressed.textContent).toContain('Liver');
  });

  it('puts an organ picked on the body in the URL, and takes it out when picked again', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture.componentRef.setInput('organ', 'liver');
    await fixture.whenStable();
    scene().picked.emit('heart');
    expect(navigate).toHaveBeenLastCalledWith([], {
      queryParams: { organ: 'heart' },
      queryParamsHandling: 'merge',
    });
    scene().picked.emit('liver');
    expect(navigate).toHaveBeenLastCalledWith([], {
      queryParams: { organ: null },
      queryParamsHandling: 'merge',
    });
  });

  it('keeps the list when WebGL is not available', async () => {
    await fixture.whenStable();
    scene().unavailable.emit();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('app-body-scene')).toBeNull();
    expect(text()).toContain('The 3D view needs WebGL');
    expect(fixture.nativeElement.querySelectorAll('.organs button')).toHaveLength(17);
  });
});
