/** Response types of the HTTP API, mirroring the Pydantic models in biograph.api.models. */

export type Direction = 'out' | 'in' | 'both';

export interface EntityRef {
  label: string;
  id: string;
  name: string;
}

export interface RelationshipSummary {
  type: string;
  direction: Direction;
  neighbor_label: string;
  count: number;
}

export interface Entity extends EntityRef {
  labels: string[];
  properties: Record<string, unknown>;
  degree: number;
  relationships: RelationshipSummary[];
}

export interface Neighbor {
  relationship_type: string;
  direction: Direction;
  relationship_properties: Record<string, unknown>;
  entity: EntityRef;
}

export interface NeighborPage {
  total: number;
  limit: number;
  offset: number;
  items: Neighbor[];
}

export interface NeighborQuery {
  direction?: Direction;
  rel_type?: string;
  neighbor_label?: string;
  limit?: number;
  offset?: number;
}

export interface SearchHit extends EntityRef {
  score: number;
}

export interface RankedEntity extends EntityRef {
  score: number;
}

export interface LabelCount {
  label: string;
  count: number;
}

export interface MetaedgeCount {
  source: string;
  type: string;
  target: string;
  count: number;
}

export interface Schema {
  labels: LabelCount[];
  metaedges: MetaedgeCount[];
}

export interface Principal {
  subject: string;
  username: string;
  roles: string[];
}
