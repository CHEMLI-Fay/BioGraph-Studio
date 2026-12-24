import {
  Component,
  ResourceRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Router } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';
import { forkJoin, map } from 'rxjs';

import { GraphApi } from '../../core/graph-api';
import { LABELS, LABEL_FAMILIES } from '../../core/labels';
import { DegreeBin, MetaedgeCount } from '../../core/models';
import { InsightReader, OverviewFacts } from '../../shared/ai/insight';
import { InsightCard } from '../../shared/ai/insight-card';
import { BarItem, BarList } from '../../shared/charts/bar-list';
import { ChartCard, ChartTable } from '../../shared/charts/chart-card';
import { formatCount, formatShare } from '../../shared/charts/chart-format';
import { ColumnChart, ColumnItem } from '../../shared/charts/column-chart';
import { LegendEntry, StackRow, StackedBars } from '../../shared/charts/stacked-bars';
import { EntityAvatar } from '../../shared/entity-avatar';
import { Term } from '../glossary/term';

/** Label families without the selected type: a recessive grey, so the selection stands out. */
const MUTED = 'var(--border-strong)';

/**
 * The parts of the graph an entity can belong to, from the most to the least connected:
 * three steps of the accent hue, the strongest for the largest network. Each set is
 * validated as an ordinal ramp against its surface.
 */
const REACH_PARTS = [
  { key: 'largest', color: 'light-dark(#3730a3, #c7c9fd)' },
  { key: 'smaller', color: 'light-dark(#6366f1, #8b8ff9)' },
  { key: 'isolated', color: 'light-dark(#a0a3f3, #5f63d6)' },
] as const;

/** The last value of a resource, kept while the next one loads so charts never blank out. */
function latest<T>(resource: ResourceRef<T | undefined>) {
  return linkedSignal<T | undefined, T | undefined>({
    source: () => (resource.hasValue() ? resource.value() : undefined),
    computation: (value, previous) => value ?? previous?.value,
  });
}

/**
 * What the structure of the graph shows, one finding per section: how many relationships
 * entities have, how much of the graph holds together, which kinds of links dominate and
 * the communities found by the Louvain method. Each finding is a sentence computed from the
 * figures, above a chart with a table of the same values. The type chosen at the top, kept
 * in the URL, scopes every finding.
 */
@Component({
  selector: 'app-insights-page',
  imports: [
    BarList,
    ChartCard,
    ColumnChart,
    EntityAvatar,
    InsightCard,
    MatProgressBarModule,
    NgIcon,
    StackedBars,
    Term,
    TranslocoDirective,
  ],
  templateUrl: './insights-page.html',
  styleUrl: './insights-page.scss',
})
export class InsightsPage {
  private readonly api = inject(GraphApi);
  private readonly reader = inject(InsightReader);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$, {
    initialValue: this.transloco.getActiveLang(),
  });

  /** Query parameter: the type the findings are scoped to. */
  readonly label = input<string>();

  protected readonly labels = LABELS;

  /** The selected type, or '' for the whole graph. */
  protected readonly scope = computed(() => {
    const label = this.label() ?? '';
    return LABELS.includes(label) ? label : '';
  });

  private readonly schemaResource = rxResource({ stream: () => this.api.schema() });
  private readonly communitiesResource = rxResource({ stream: () => this.api.communities() });
  /**
   * The figures that depend on the type, loaded together and kept with the type they
   * describe: while the next ones load, the sentences still match the charts.
   */
  private readonly scopedResource = rxResource({
    params: this.scope,
    stream: ({ params }) =>
      forkJoin({
        degrees: this.api.degrees(params || undefined),
        components: this.api.components(params || undefined),
      }).pipe(map((figures) => ({ scope: params, ...figures }))),
  });
  private readonly resources = [this.schemaResource, this.communitiesResource, this.scopedResource];

  private readonly schema = latest(this.schemaResource);
  private readonly communities = latest(this.communitiesResource);
  private readonly scoped = latest(this.scopedResource);

  protected readonly failed = computed(() => this.resources.some((resource) => resource.error()));
  protected readonly ready = computed(
    () => !!(this.schema() && this.communities() && this.scoped()),
  );
  protected readonly refreshing = computed(() => this.scopedResource.isLoading());

  /**
   * The figures of this view, for the assistant to read. They are built from the loaded
   * resources only, so the reading always matches the charts next to it, and they change
   * with the chosen type, which puts the card back to its button.
   */
  protected readonly overview = computed<OverviewFacts | undefined>(() => {
    const [graph, communities, scoped] = [this.schema(), this.communities(), this.scoped()];
    if (!graph || !communities || !scoped) {
      return undefined;
    }
    return {
      task: 'overview',
      scope: scoped.scope || null,
      graph,
      degrees: scoped.degrees,
      components: scoped.components,
      communities,
      top: [],
    };
  });

  protected readonly degree = computed(() => {
    const scoped = this.scoped();
    if (!scoped) {
      return null;
    }
    const { degrees } = scoped;
    const share = (count: number) => formatShare(count, degrees.nodes);
    return {
      headline: this.text('insights.degree.headline', {
        noun: this.noun(scoped.scope),
        median: this.relationships(degrees.median),
        max: formatCount(degrees.max),
      }),
      columns: degrees.bins.map<ColumnItem>((bin) => ({
        key: String(bin.min),
        label: formatCount(bin.min),
        value: bin.count,
        tooltip: this.text('insights.degree.tooltip', {
          range: this.range(bin),
          count: formatCount(bin.count),
          share: share(bin.count),
        }),
      })),
      table: this.table(
        ['relationships', 'entities', 'share'],
        degrees.bins.map((bin) => [this.range(bin), bin.count, share(bin.count)]),
      ),
    };
  });

  /** Weakly connected components, written by the graph analysis: hidden until it has run. */
  protected readonly reach = computed(() => {
    const scoped = this.scoped();
    if (!scoped?.components.components) {
      return null;
    }
    const { components, degrees } = scoped;
    const total = components.nodes;
    const outside = total - components.in_largest;
    // Entities without relationships are components of their own, never the largest one.
    const isolated = Math.min(degrees.isolated, outside);
    const counts = { largest: components.in_largest, smaller: outside - isolated, isolated };
    const parts = REACH_PARTS.map((part) => ({
      ...part,
      title: this.text(`insights.reach.${part.key}`),
      count: counts[part.key],
    }));
    return {
      headline: this.text('insights.reach.headline', {
        share: formatShare(components.in_largest, total),
        noun: this.noun(scoped.scope),
      }),
      legend: parts.map<LegendEntry>(({ key, title, color }) => ({ key, title, color })),
      rows: [
        {
          key: 'scope',
          label: this.text(scoped.scope ? `types.${scoped.scope}.plural` : 'insights.everyEntity'),
          detail: formatCount(total),
          segments: parts.map(({ key, count, color }) => ({ key, value: count, color })),
          tooltip: parts
            .map(
              ({ title, count }) =>
                `${title}: ${formatCount(count)} (${formatShare(count, total)})`,
            )
            .join('\n'),
        },
      ] satisfies StackRow[],
      table: this.table(
        ['part', 'entities', 'share'],
        parts.map(({ title, count }) => [title, count, formatShare(count, total)]),
      ),
    };
  });

  /** Metaedges with the selected type at either end, largest first. */
  private readonly metaedges = computed(() => {
    const label = this.scope();
    return (this.schema()?.metaedges ?? []).filter(
      (metaedge) => !label || metaedge.source === label || metaedge.target === label,
    );
  });

  protected readonly links = computed(() => {
    const metaedges = this.metaedges();
    if (!metaedges.length) {
      return null;
    }
    const total = metaedges.reduce((sum, metaedge) => sum + metaedge.count, 0);
    const share = (count: number) => formatShare(count, total);
    const ends = (metaedge: MetaedgeCount) =>
      `${this.title(metaedge.source)} → ${this.title(metaedge.target)}`;
    const top = metaedges[0];
    // Seven types take part in a single kind of link, which a share would only repeat.
    const mode = !this.scope() ? '' : metaedges.length === 1 ? 'Single' : 'Scoped';
    return {
      headline: this.text(`insights.links.headline${mode}`, {
        link: `${top.type} (${ends(top)})`,
        share: share(top.count),
        total: formatCount(total),
        noun: this.noun(this.scope()),
      }),
      note: this.text(`insights.links.note${mode}`, {
        count: metaedges.length,
        all: this.schema()?.metaedges.length ?? 0,
        noun: this.noun(this.scope()),
      }),
      bars: metaedges.map<BarItem>((metaedge) => ({
        key: `${metaedge.source}|${metaedge.type}|${metaedge.target}`,
        label: metaedge.type,
        detail: ends(metaedge),
        value: metaedge.count,
        tooltip: this.text('insights.links.tooltip', {
          count: formatCount(metaedge.count),
          share: share(metaedge.count),
        }),
      })),
      table: this.table(
        ['source', 'type', 'target', 'relationships', 'share'],
        metaedges.map((metaedge) => [
          this.title(metaedge.source),
          metaedge.type,
          this.title(metaedge.target),
          metaedge.count,
          share(metaedge.count),
        ]),
      ),
    };
  });

  /**
   * Names for the communities, asked for rather than loaded: the Louvain method numbers
   * them, and a model call costs quota. The names describe the communities themselves, not
   * the chosen type, so they stay valid when the scope changes.
   */
  protected readonly asked = signal(false);
  protected readonly naming = rxResource({
    params: () => {
      const data = this.communities();
      return this.asked() && data?.communities.length
        ? { communities: data.communities, language: this.lang() }
        : undefined;
    },
    stream: ({ params }) => this.reader.nameCommunities(params.communities, params.language),
  });
  /** The name of each community by its place in the list, when the model has written them. */
  private readonly names = computed(() => {
    const written = this.naming.hasValue() ? this.naming.value().communities : [];
    return new Map(written.map((name) => [name.rank, name]));
  });

  /** Louvain communities, written by the graph analysis: hidden until it has run. */
  protected readonly groups = computed(() => {
    const data = this.communities();
    if (!data?.communities.length) {
      return null;
    }
    const label = this.scope();
    const families = LABEL_FAMILIES.map((family) => ({
      labels: family.labels,
      title: this.text(family.title),
      color: !label || family.labels.includes(label) ? family.color : MUTED,
    }));
    // Louvain ids carry no meaning: communities are numbered by their rank in size, until
    // the model has read what each one gathers and given it a name.
    const names = this.names();
    const communities = data.communities.map((community, index) => ({
      name: names.get(index + 1)?.name ?? this.text('insights.groups.name', { rank: index + 1 }),
      summary: names.get(index + 1)?.summary ?? '',
      members: community.members,
      size: community.size,
      holds: community.labels.some((item) => item.label === label),
      counts: families.map((family) =>
        community.labels
          .filter((item) => family.labels.includes(item.label))
          .reduce((sum, item) => sum + item.count, 0),
      ),
    }));
    return {
      headline: label
        ? this.text('insights.groups.headlineScoped', {
            noun: this.text(`types.${label}.noun`),
            count: formatCount(communities.filter((community) => community.holds).length),
            total: formatCount(communities.length),
          })
        : this.text('insights.groups.headline', { count: formatCount(communities.length) }),
      note: data.singletons
        ? this.text('insights.groups.noteSingletons', { count: formatCount(data.singletons) })
        : this.text('insights.groups.note'),
      legend: families.map<LegendEntry>(({ title, color }) => ({ key: title, title, color })),
      rows: communities.map<StackRow>((community) => ({
        key: community.name,
        label: community.name,
        detail: formatCount(community.size),
        segments: families.map(({ title, color }, index) => ({
          key: title,
          value: community.counts[index],
          color,
        })),
        tooltip: [
          `${community.name}: ${this.text('insights.groups.size', { count: formatCount(community.size) })}`,
          ...(community.summary ? [community.summary] : []),
          ...(community.members.length
            ? [community.members.map((member) => member.name).join(', ')]
            : []),
          ...families
            .map(({ title }, index) => ({ title, count: community.counts[index] }))
            .filter(({ count }) => count > 0)
            .sort((a, b) => b.count - a.count)
            .map(
              ({ title, count }) =>
                `${formatShare(count, community.size)} ${title} (${formatCount(count)})`,
            ),
        ].join('\n'),
      })),
      table: {
        columns: [
          { title: this.text('insights.columns.community') },
          { title: this.text('insights.columns.entities'), numeric: true },
          ...families.map(({ title }) => ({ title, numeric: true })),
        ],
        rows: communities.map((community) => [community.name, community.size, ...community.counts]),
      } satisfies ChartTable,
    };
  });

  protected setScope(label: string): void {
    void this.router.navigate([], {
      queryParams: { label: label || null },
      queryParamsHandling: 'merge',
    });
  }

  protected retry(): void {
    for (const resource of this.resources) {
      if (resource.error()) {
        resource.reload();
      }
    }
  }

  /** A text in the active language; reading `lang` makes the calling signal follow it. */
  private text(key: string, params?: Record<string, unknown>): string {
    this.lang();
    return this.transloco.translate(key, params);
  }

  /** The entities of a scope as a plural noun for sentences: "entities", "genes". */
  private noun(scope: string): string {
    return this.text(scope ? `types.${scope}.noun` : 'insights.entities');
  }

  private title(label: string): string {
    return this.text(`types.${label}.title`);
  }

  private relationships(count: number): string {
    return count === 1
      ? this.text('insights.relationshipOne')
      : this.text('insights.relationshipMany', { count: formatCount(count) });
  }

  private range(bin: DegreeBin): string {
    if (bin.max === 0) {
      return this.text('insights.degree.none');
    }
    if (bin.min === bin.max) {
      return this.relationships(bin.min);
    }
    return this.text('insights.degree.range', {
      min: formatCount(bin.min),
      max: formatCount(bin.max),
    });
  }

  /** A table view whose numeric columns are those holding numbers in the first row. */
  private table(columns: string[], rows: (string | number)[][]): ChartTable {
    return {
      columns: columns.map((column, index) => ({
        title: this.text(`insights.columns.${column}`),
        numeric: typeof rows[0]?.[index] === 'number' || column === 'share',
      })),
      rows,
    };
  }
}
