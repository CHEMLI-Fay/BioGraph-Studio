import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';

import { provideTestSession, provideTestTranslations } from '../../../testing';
import { GraphApi } from '../../core/graph-api';
import { PathsPage } from './paths-page';

// The graph canvas needs a real browser: these tests stay on searches that find no path.
describe('PathsPage', () => {
  const paths = vi.fn(() => of([]));
  const entity = vi.fn((label: string, id: string) =>
    of({ label, id, name: `${label} ${id}`, labels: [label], properties: {}, degree: 0 }),
  );

  async function open(url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'paths', component: PathsPage }], withComponentInputBinding()),
        provideTestSession(),
        provideTestTranslations(),
        { provide: GraphApi, useValue: { paths, entity, search: vi.fn(() => of([])) } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await harness.fixture.whenStable();
    return { harness, page: harness.routeNativeElement! };
  }

  beforeEach(() => {
    paths.mockClear();
    entity.mockClear();
  });

  it('runs an example and records the search in the URL', async () => {
    const { harness, page } = await open('/paths');
    page.querySelector<HTMLButtonElement>('.example')!.click();
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe(
      '/paths?from=Compound:DB00331&to=Disease:DOID:1612&hops=3',
    );
    expect(paths).toHaveBeenCalledWith({
      source: { label: 'Compound', id: 'DB00331' },
      target: { label: 'Disease', id: 'DOID:1612' },
      maxHops: 3,
      limit: 25,
    });
    // The example carries the names: nothing to look up.
    expect(entity).not.toHaveBeenCalled();
  });

  it('restores a search from the URL and offers a longer one when no path exists', async () => {
    const { harness, page } = await open(
      '/paths?from=Compound:DB00331&to=Disease:DOID:1612&hops=1',
    );

    expect(entity).toHaveBeenCalledTimes(2);
    expect(page.querySelector('input')!.value).toBe('Compound DB00331');
    expect(page.textContent).toContain('No path of 1 hop connects these entities.');

    page.querySelector<HTMLButtonElement>('app-blank button')!.click();
    await harness.fixture.whenStable();
    expect(paths).toHaveBeenLastCalledWith(expect.objectContaining({ maxHops: 2 }));
  });
});
