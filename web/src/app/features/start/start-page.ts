import { Component, computed, inject } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { GraphApi } from '../../core/graph-api';
import { LABEL_STYLES } from '../../core/labels';
import { EntityRef } from '../../core/models';
import { KIND_ICONS } from '../../core/navigation';
import { Session } from '../../core/session';
import { RecentItem, TabKind, Workspace } from '../../core/workspace';
import { EntityAvatar } from '../../shared/entity-avatar';
import { Overlays } from '../../shared/overlay';
import { PickedHit, StartSearch } from './start-search';
import { TypeSheet, TypeSheetData } from './type-sheet';

/** A ready-made question: a photo, a short text (start.questions.<key>) and where it leads. */
interface Question {
  key: string;
  image: string;
  focus: string;
  kind: TabKind;
  url: string;
}

const QUESTIONS: Question[] = [
  {
    key: 'metformin',
    image: '/images/types/compound.webp',
    focus: '50% 50%',
    kind: 'explore',
    url: '/explore/Compound/DB00331',
  },
  {
    key: 'repurposing',
    image: '/images/scenes/cancer-cell.webp',
    focus: '50% 45%',
    kind: 'paths',
    url: '/paths?from=Compound:DB00331&to=Disease:DOID:1612&hops=2',
  },
  {
    key: 'brca1',
    image: '/images/types/gene.webp',
    focus: '40% 50%',
    kind: 'explore',
    url: '/explore/Gene/672?with=Gene',
  },
  {
    key: 'alzheimer',
    image: '/images/types/anatomy.webp',
    focus: '50% 30%',
    kind: 'explore',
    url: '/explore/Disease/DOID:10652?with=Anatomy',
  },
];

/** Entities suggested under the search box, all checked against the loaded graph. */
const SUGGESTIONS: EntityRef[] = [
  { label: 'Gene', id: '672', name: 'BRCA1' },
  { label: 'Gene', id: '7157', name: 'TP53' },
  { label: 'Compound', id: 'DB00331', name: 'Metformin' },
  { label: 'Disease', id: 'DOID:10652', name: "Alzheimer's disease" },
  { label: 'Disease', id: 'DOID:1612', name: 'breast cancer' },
];

function daypart(hour: number): 'morning' | 'afternoon' | 'evening' {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  return 'evening';
}

/** True when a click asks for a new tab: Ctrl or Cmd held, or the middle button. */
function wantsNewTab(event: MouseEvent): boolean {
  return event.ctrlKey || event.metaKey || event.button === 1;
}

/**
 * What a new tab shows: a search, the person's recent work, questions to start from and
 * the eleven kinds of entities. Choosing anything turns this tab into the view it opens,
 * as a browser's new-tab page does; with Ctrl or the middle button it opens beside it.
 */
@Component({
  selector: 'app-start-page',
  imports: [EntityAvatar, NgIcon, StartSearch, TranslocoDirective],
  templateUrl: './start-page.html',
  styleUrl: './start-page.scss',
})
export class StartPage {
  private readonly api = inject(GraphApi);
  private readonly workspace = inject(Workspace);
  private readonly overlays = inject(Overlays);
  private readonly transloco = inject(TranslocoService);

  protected readonly firstName = inject(Session).profile.firstName;
  protected readonly questions = QUESTIONS;
  protected readonly suggestions = SUGGESTIONS;
  protected readonly kindIcons = KIND_ICONS;
  protected readonly types = Object.entries(LABEL_STYLES).map(([label, style]) => ({
    label,
    style,
  }));

  private readonly lang = toSignal(this.transloco.langChanges$, {
    initialValue: this.transloco.getActiveLang(),
  });
  private readonly openedAt = new Date();
  protected readonly daypart = daypart(this.openedAt.getHours());
  protected readonly today = computed(() =>
    new Intl.DateTimeFormat(this.lang(), { weekday: 'long', day: 'numeric', month: 'long' }).format(
      this.openedAt,
    ),
  );

  protected readonly schema = rxResource({ stream: () => this.api.schema() });

  protected readonly counts = computed(
    () => new Map(this.schema.value()?.labels.map((entry) => [entry.label, entry.count]) ?? []),
  );

  /** The size of the graph in words, once the schema is loaded. */
  protected readonly totals = computed(() => {
    const schema = this.schema.value();
    if (!schema) {
      return null;
    }
    const number = new Intl.NumberFormat(this.lang());
    return {
      nodes: number.format(schema.labels.reduce((sum, entry) => sum + entry.count, 0)),
      labels: schema.labels.length,
      relationships: number.format(schema.metaedges.reduce((sum, edge) => sum + edge.count, 0)),
      // Kinds as Hetionet counts them: a relationship type between two given labels.
      types: schema.metaedges.length,
    };
  });

  protected readonly recent = computed(() => this.workspace.recent().slice(0, 6));

  protected formatCount(count: number | undefined): string {
    return count === undefined ? '' : new Intl.NumberFormat(this.lang()).format(count);
  }

  /** "5 minutes ago", "yesterday": how long ago an item was visited. */
  protected ago(item: RecentItem): string {
    const minutes = Math.round((Date.now() - item.visitedAt) / 60_000);
    const relative = new Intl.RelativeTimeFormat(this.lang(), { numeric: 'auto' });
    if (minutes < 60) return relative.format(-minutes, 'minute');
    if (minutes < 60 * 24) return relative.format(-Math.round(minutes / 60), 'hour');
    return relative.format(-Math.round(minutes / (60 * 24)), 'day');
  }

  protected openHit({ hit, newTab }: PickedHit): void {
    this.workspace.open(`/explore/${hit.label}/${encodeURIComponent(hit.id)}`, { newTab });
  }

  protected openEntity(entity: EntityRef, event: MouseEvent): void {
    this.workspace.open(`/explore/${entity.label}/${entity.id}`, { newTab: wantsNewTab(event) });
  }

  protected openUrl(url: string, event: MouseEvent): void {
    this.workspace.open(url, { newTab: wantsNewTab(event) });
  }

  protected openType(label: string): void {
    this.overlays.open<void, TypeSheetData>(TypeSheet, 'sheet', {
      width: '440px',
      ariaLabel: this.transloco.translate(`types.${label}.plural`),
      data: {
        label,
        count: this.counts().get(label) ?? null,
        metaedges: this.schema.value()?.metaedges ?? [],
      },
    });
  }
}
