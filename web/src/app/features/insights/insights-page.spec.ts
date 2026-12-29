import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, throwError } from 'rxjs';

import { provideTestTranslations } from '../../../testing';
import { GraphApi } from '../../core/graph-api';
import {
  CommunityComposition,
  ComponentSummary,
  DegreeDistribution,
  FamilyComposition,
} from '../../core/models';
import { InsightsPage } from './insights-page';

// A ten-node graph: six genes, three compounds and one disease; one gene and one compound
// are isolated, so they form components and communities of their own.
const SCHEMA = {
  labels: [
    { label: 'Compound', count: 3 },
    { label: 'Disease', count: 1 },
    { label: 'Gene', count: 6 },
  ],
  metaedges: [
    { source: 'Compound', type: 'BINDS', target: 'Gene', count: 8 },
    { source: 'Gene', type: 'INTERACTS', target: 'Gene', count: 5 },
    { source: 'Compound', type: 'TREATS', target: 'Disease', count: 2 },
  ],
};

const DEGREES: Record<string, DegreeDistribution> = {
  all: {
    nodes: 10,
    isolated: 2,
    median: 2,
    mean: 3,
    max: 9,
    bins: [
      { min: 0, max: 0, count: 2 },
      { min: 1, max: 1, count: 2 },
      { min: 2, max: 3, count: 3 },
      { min: 4, max: 7, count: 2 },
      { min: 8, max: 15, count: 1 },
    ],
  },
  Gene: {
    nodes: 6,
    isolated: 1,
    median: 2,
    mean: 3.5,
    max: 9,
    bins: [
      { min: 0, max: 0, count: 1 },
      { min: 1, max: 1, count: 1 },
      { min: 2, max: 3, count: 2 },
      { min: 4, max: 7, count: 1 },
      { min: 8, max: 15, count: 1 },
    ],
  },
  Disease: {
    nodes: 1,
    isolated: 0,
    median: 2,
    mean: 2,
    max: 2,
    bins: [{ min: 2, max: 3, count: 1 }],
  },
};

const COMPONENTS: Record<string, ComponentSummary> = {
  all: { components: 3, largest: 8, nodes: 10, in_largest: 8 },
  Gene: { components: 3, largest: 8, nodes: 6, in_largest: 5 },
  Disease: { components: 3, largest: 8, nodes: 1, in_largest: 1 },
};

const COMMUNITIES: CommunityComposition = {
  communities: [
    {
      id: 42,
      size: 6,
      labels: [
        { label: 'Gene', count: 5 },
        { label: 'Disease', count: 1 },
      ],
      members: [{ label: 'Gene', id: '7157', name: 'TP53' }],
    },
    { id: 7, size: 2, labels: [{ label: 'Compound', count: 2 }], members: [] },
  ],
  singletons: 2,
};

// Families cut across the communities: the disease sits with the compounds here, which a
// community of entities connected to each other would not do.
const FAMILIES: FamilyComposition = {
  families: [
    {
      id: 3,
      size: 5,
      labels: [{ label: 'Gene', count: 5 }],
      members: [{ label: 'Gene', id: '7157', name: 'TP53' }],
    },
    {
      id: 1,
      size: 3,
      labels: [
        { label: 'Compound', count: 2 },
        { label: 'Disease', count: 1 },
      ],
      members: [{ label: 'Compound', id: 'DB00331', name: 'Metformin' }],
    },
  ],
  singletons: 2,
};

/** The finding of each section, by its eyebrow. */
function findings(page: HTMLElement): Record<string, string> {
  return Object.fromEntries(
    [...page.querySelectorAll('section.insight')].map((section) => [
      section.querySelector('.eyebrow')!.textContent!.trim(),
      section.querySelector('h2')!.textContent!.trim(),
    ]),
  );
}

describe('InsightsPage', () => {
  const schema = vi.fn(() => of(SCHEMA));
  const degrees = vi.fn((label?: string) => of(DEGREES[label ?? 'all']));
  const components = vi.fn((label?: string) => of(COMPONENTS[label ?? 'all']));
  const communities = vi.fn(() => of(COMMUNITIES));
  const families = vi.fn(() => of(FAMILIES));

  async function open(url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'insights', component: InsightsPage }], withComponentInputBinding()),
        { provide: GraphApi, useValue: { schema, degrees, components, communities, families } },
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTestTranslations(),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await harness.fixture.whenStable();
    const page = harness.routeNativeElement!;
    const choose = async (name: string) => {
      [...page.querySelectorAll<HTMLButtonElement>('.scope')]
        .find((button) => button.textContent!.trim() === name)!
        .click();
      await harness.fixture.whenStable();
    };
    const http = TestBed.inject(HttpTestingController);
    return { harness, page, choose, http };
  }

  beforeEach(() => {
    for (const mock of [schema, degrees, components, communities, families]) {
      mock.mockClear();
    }
  });

  it('states each finding of the whole graph when the type in the URL is unknown', async () => {
    const { page } = await open('/insights?label=Unknown');

    expect(degrees).toHaveBeenCalledWith(undefined);
    expect(page.querySelector('.scope[aria-pressed="true"]')!.textContent!.trim()).toBe(
      'Whole graph',
    );
    expect(findings(page)).toEqual({
      Connections:
        'Half of the entities have 2 relationships or fewer, while the most connected one has 9.',
      Connectivity: '80% of the entities belong to one connected network.',
      'Kinds of links':
        'One kind of link, BINDS (Compound → Gene), makes up 53% of the 15 relationships.',
      Communities:
        'The Louvain method splits the graph into 2 communities of entities more linked to ' +
        'each other than to the rest.',
      Families: '2 families gather the entities wired to the same kinds of thing.',
    });
    expect(page.querySelectorAll('app-column-chart li')).toHaveLength(5);
    expect(page.querySelectorAll('app-bar-list li')).toHaveLength(3);
    // The connected network, then the communities, then the families.
    const stacks = page.querySelectorAll('app-stacked-bars');
    expect(stacks[0].querySelectorAll('.row')).toHaveLength(1);
    expect(stacks[1].querySelectorAll('.row')).toHaveLength(2);
    expect(stacks[2].querySelectorAll('.row')).toHaveLength(2);
    expect(page.textContent).toContain('2 other entities each form a community on their own.');
    // Named after their most central entity, where a Louvain community is numbered.
    expect(
      [...stacks[2].querySelectorAll('.row .label')].map((row) => row.textContent!.trim()),
    ).toEqual(['Around TP53', 'Around Metformin']);
  });

  it('scopes every finding to the chosen type and keeps it in the URL', async () => {
    const { page, choose } = await open('/insights');
    const router = TestBed.inject(Router);

    await choose('Genes');
    expect(router.url).toBe('/insights?label=Gene');
    expect(degrees).toHaveBeenLastCalledWith('Gene');
    expect(components).toHaveBeenLastCalledWith('Gene');
    // The schema and the two groupings cover the whole graph: not fetched again.
    expect(schema).toHaveBeenCalledTimes(1);
    expect(communities).toHaveBeenCalledTimes(1);
    expect(families).toHaveBeenCalledTimes(1);
    expect(findings(page)).toEqual({
      Connections:
        'Half of the genes have 2 relationships or fewer, while the most connected one has 9.',
      Connectivity: '83% of the genes belong to one connected network.',
      'Kinds of links':
        'One kind of link, BINDS (Compound → Gene), makes up 62% of the 13 relationships of genes.',
      Communities: 'The genes appear in 1 of the 2 communities found by the Louvain method.',
      Families: 'The genes appear in 1 of the 2 families.',
    });
    expect(page.textContent).toContain('2 of the 3 kinds of links in the graph involve genes.');
    expect(page.querySelectorAll('app-bar-list li')).toHaveLength(2);

    await choose('Diseases');
    expect(findings(page)['Kinds of links']).toBe(
      'Every relationship of diseases is of one kind, TREATS (Compound → Disease): 2 in all.',
    );

    await choose('Whole graph');
    expect(router.url).toBe('/insights');
    expect(degrees).toHaveBeenLastCalledWith(undefined);
  });

  it('shows the same values as a table', async () => {
    const { harness, page } = await open('/insights');
    const card = page.querySelector('app-chart-card')!;

    card.querySelectorAll<HTMLButtonElement>('.segmented button')[1].click();
    await harness.fixture.whenStable();
    const cells = [...card.querySelectorAll('tbody tr')].map((row) =>
      [...row.querySelectorAll('td')].map((cell) => cell.textContent!.trim()),
    );
    expect(cells[0]).toEqual(['No relationship', '2', '20%']);
    expect(cells[1]).toEqual(['1 relationship', '2', '20%']);
    expect(cells[2]).toEqual(['2 to 3 relationships', '3', '30%']);
  });

  it('leaves out the findings of a graph analysis that has not run', async () => {
    components.mockReturnValueOnce(of({ components: 0, largest: 0, nodes: 0, in_largest: 0 }));
    communities.mockReturnValueOnce(of({ communities: [], singletons: 0 }));
    families.mockReturnValueOnce(of({ families: [], singletons: 0 }));
    const { page } = await open('/insights');

    expect(Object.keys(findings(page))).toEqual(['Connections', 'Kinds of links']);
  });

  it('offers to try again when the figures cannot be loaded', async () => {
    degrees.mockReturnValueOnce(throwError(() => new Error('offline')));
    const { harness, page } = await open('/insights');

    expect(page.querySelector('[role="alert"]')!.textContent).toContain(
      'The findings cannot be computed right now.',
    );
    page.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
    await harness.fixture.whenStable();
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(page.querySelectorAll('section.insight')).toHaveLength(5);
  });

  it('names the communities on request and shows the names in place of their numbers', async () => {
    const { harness, page, http } = await open('/insights');
    const stack = () => page.querySelectorAll('app-stacked-bars')[1];

    // The Louvain method numbers them; nothing is sent until the names are asked for.
    expect(stack().textContent).toContain('Community 1');
    http.expectNone('/agent/communities');

    const ask = [...page.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent!.includes('Name these communities'),
    )!;
    ask.click();
    harness.fixture.detectChanges();

    const request = http.expectOne('/agent/communities');
    expect(request.request.body.facts.communities).toHaveLength(2);
    expect(request.request.body.language).toBe('en');
    request.flush({
      communities: [
        { rank: 1, name: 'Cell cycle control', summary: 'Genes driving division.' },
        { rank: 2, name: 'Small molecules', summary: 'Compounds without a theme.' },
      ],
    });
    await harness.fixture.whenStable();

    expect(stack().textContent).toContain('Cell cycle control');
    expect(stack().textContent).not.toContain('Community 1');
  });
});
