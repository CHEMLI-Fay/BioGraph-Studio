import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { API_PREFIX } from './config';
import {
  AppRole,
  ChangeProposal,
  CommunityComposition,
  ComponentSummary,
  CreatedUser,
  CypherResult,
  DegreeDistribution,
  Entity,
  ManagedUser,
  NeighborPage,
  NeighborQuery,
  NewUser,
  Passage,
  Path,
  PathQuery,
  Principal,
  ProposalRequest,
  ProposalStatus,
  RankedEntity,
  RepurposingResult,
  Schema,
  SearchHit,
  TemporaryPassword,
} from './models';

const USERS = `${API_PREFIX}/admin/users`;
const PROPOSALS = `${API_PREFIX}/proposals`;

type QueryValue = string | number | undefined;

/** Drops unset values, so optional filters are omitted instead of sent as empty strings. */
export function toParams(query: Record<string, QueryValue>): HttpParams {
  let params = new HttpParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') {
      params = params.set(name, value);
    }
  }
  return params;
}

/** The only class that talks to the API. The bearer token is added by an interceptor. */
@Injectable({ providedIn: 'root' })
export class GraphApi {
  private readonly http = inject(HttpClient);

  me(): Observable<Principal> {
    return this.http.get<Principal>(`${API_PREFIX}/me`);
  }

  schema(): Observable<Schema> {
    return this.http.get<Schema>(`${API_PREFIX}/schema`);
  }

  search(q: string, label?: string, limit = 10): Observable<SearchHit[]> {
    return this.http.get<SearchHit[]>(`${API_PREFIX}/search`, {
      params: toParams({ q, label, limit }),
    });
  }

  entity(label: string, id: string): Observable<Entity> {
    return this.http.get<Entity>(`${API_PREFIX}/entities/${label}/${encodeURIComponent(id)}`);
  }

  /** Passages of the literature that mention an entity, its definition first. */
  passages(label: string, id: string): Observable<Passage[]> {
    return this.http.get<Passage[]>(
      `${API_PREFIX}/entities/${label}/${encodeURIComponent(id)}/passages`,
    );
  }

  /** Compounds a disease could be treated with, ranked by the paths that support them. */
  repurposing(diseaseId: string, limit = 10): Observable<RepurposingResult> {
    return this.http.get<RepurposingResult>(
      `${API_PREFIX}/repurposing/${encodeURIComponent(diseaseId)}`,
      { params: toParams({ limit }) },
    );
  }

  neighbors(label: string, id: string, query: NeighborQuery = {}): Observable<NeighborPage> {
    return this.http.get<NeighborPage>(
      `${API_PREFIX}/entities/${label}/${encodeURIComponent(id)}/neighbors`,
      { params: toParams({ ...query }) },
    );
  }

  paths({ source, target, maxHops, limit }: PathQuery): Observable<Path[]> {
    return this.http.get<Path[]>(`${API_PREFIX}/paths`, {
      params: toParams({
        source_label: source.label,
        source_id: source.id,
        target_label: target.label,
        target_id: target.id,
        max_hops: maxHops,
        limit,
      }),
    });
  }

  rankings(label?: string, limit = 10): Observable<RankedEntity[]> {
    return this.http.get<RankedEntity[]>(`${API_PREFIX}/rankings`, {
      params: toParams({ metric: 'pagerank', label, limit }),
    });
  }

  degrees(label?: string): Observable<DegreeDistribution> {
    return this.http.get<DegreeDistribution>(`${API_PREFIX}/analytics/degrees`, {
      params: toParams({ label }),
    });
  }

  components(label?: string): Observable<ComponentSummary> {
    return this.http.get<ComponentSummary>(`${API_PREFIX}/analytics/components`, {
      params: toParams({ label }),
    });
  }

  communities(): Observable<CommunityComposition> {
    return this.http.get<CommunityComposition>(`${API_PREFIX}/analytics/communities`);
  }

  /** Runs one read-only statement; the API refuses anything that could write. */
  runCypher(query: string): Observable<CypherResult> {
    return this.http.post<CypherResult>(`${API_PREFIX}/cypher`, { query });
  }

  // Curation: anyone signed in reads the proposals, curators make them, administrators apply them.

  proposals(status?: ProposalStatus, limit = 50): Observable<ChangeProposal[]> {
    return this.http.get<ChangeProposal[]>(PROPOSALS, { params: toParams({ status, limit }) });
  }

  propose(proposal: ProposalRequest): Observable<ChangeProposal> {
    return this.http.post<ChangeProposal>(PROPOSALS, proposal);
  }

  /** Applies the change and records the approval, or records the refusal. */
  reviewProposal(id: string, approve: boolean, note: string): Observable<ChangeProposal> {
    const action = approve ? 'approve' : 'reject';
    return this.http.post<ChangeProposal>(`${PROPOSALS}/${id}/${action}`, { note });
  }

  // User administration: the API answers only to administrators.

  users(): Observable<ManagedUser[]> {
    return this.http.get<ManagedUser[]>(USERS);
  }

  createUser(user: NewUser): Observable<CreatedUser> {
    return this.http.post<CreatedUser>(USERS, user);
  }

  setUserRole(id: string, role: AppRole): Observable<ManagedUser> {
    return this.http.put<ManagedUser>(`${USERS}/${id}/role`, { role });
  }

  setUserEnabled(id: string, enabled: boolean): Observable<ManagedUser> {
    return this.http.put<ManagedUser>(`${USERS}/${id}/enabled`, { enabled });
  }

  resetUserPassword(id: string): Observable<TemporaryPassword> {
    return this.http.post<TemporaryPassword>(`${USERS}/${id}/password`, {});
  }
}
