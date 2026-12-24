import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import {
  CommunityComposition,
  ComponentSummary,
  DegreeDistribution,
  Entity,
  Path,
  RankedEntity,
  RepurposingCandidate,
  Schema,
} from '../../core/models';

/** What the model writes about a view: a line, a few points, and what the facts leave open. */
export interface Insight {
  headline: string;
  points: string[];
  caution: string;
}

/** The entity page: one entity, its properties and how it is connected. */
export interface BriefingFacts {
  task: 'briefing';
  entity: Entity;
}

/** The paths page and the explorer: one chain of relationships between two entities. */
export interface PathFacts {
  task: 'path';
  path: Path;
}

/** The hypotheses page: one repurposing candidate and the paths that rank it. */
export interface HypothesisFacts {
  task: 'hypothesis';
  disease: string;
  known_treatments: number;
  rank: number;
  candidate: RepurposingCandidate;
}

/** The insights page: the structure of the graph, for one type or for all of it. */
export interface OverviewFacts {
  task: 'overview';
  scope: string | null;
  graph: Schema;
  degrees: DegreeDistribution;
  components: ComponentSummary;
  communities: CommunityComposition;
  top: RankedEntity[];
}

export type Facts = BriefingFacts | PathFacts | HypothesisFacts | OverviewFacts;

/**
 * Readings of a view, written by the assistant service.
 *
 * The facts travel with the request: the model is given exactly the figures on screen, so
 * the reading costs one model call and cannot describe anything the view does not show.
 */
@Injectable({ providedIn: 'root' })
export class InsightReader {
  private readonly http = inject(HttpClient);

  read(facts: Facts, language: string): Observable<Insight> {
    return this.http.post<Insight>('/agent/insight', { facts, language });
  }
}
