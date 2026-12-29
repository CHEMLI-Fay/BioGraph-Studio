import { Direction } from '../core/models';

/** A property value as short readable text. */
export function formatValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (Array.isArray(value)) {
    return value.map(formatValue).join(', ');
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : value.toPrecision(3);
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
}

/** Provenance identical on every row from the same source: left out of the one-line summary. */
const ROW_OMITTED = new Set(['license', 'url']);

/** Relationship properties on one line, for table cells. */
export function formatProperties(properties: Record<string, unknown>): string {
  return Object.entries(properties)
    .filter(([name]) => !ROW_OMITTED.has(name))
    .map(([name, value]) => `${name}: ${formatValue(value)}`)
    .join(' · ');
}

export function isLink(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//.test(value);
}

/** Arrows read from the current entity: out goes to the neighbour, in comes from it. */
export const DIRECTION_ARROWS: Record<Direction, string> = { out: '→', in: '←', both: '↔' };

/**
 * Properties left out of the list of facts about an entity: the two already written in
 * its heading, and the four the graph analysis computed. A community number, a component
 * number, a family number and a PageRank score are results of a method, not facts the
 * sources recorded, and each one is shown in its own place with what it means.
 */
export const NOT_A_FACT = new Set(['id', 'name', 'component', 'community', 'family', 'pagerank']);
