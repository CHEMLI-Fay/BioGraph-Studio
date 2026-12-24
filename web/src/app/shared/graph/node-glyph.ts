import { Component, computed, input } from '@angular/core';
import {
  lucideActivity,
  lucideAtom,
  lucideCircleDot,
  lucideDna,
  lucideHeartPulse,
  lucideLayers,
  lucidePersonStanding,
  lucidePill,
  lucideThermometer,
  lucideTriangleAlert,
  lucideWaypoints,
} from '@ng-icons/lucide';

import { labelStyle } from '../../core/labels';

/**
 * The pictogram that stands for each label, from the icon set the rest of the interface
 * uses. Shapes told the labels apart before; a pictogram says what they are.
 */
const GLYPHS: Record<string, string> = {
  Gene: lucideDna,
  Compound: lucidePill,
  Disease: lucideHeartPulse,
  Anatomy: lucidePersonStanding,
  SideEffect: lucideTriangleAlert,
  Symptom: lucideThermometer,
  BiologicalProcess: lucideActivity,
  CellularComponent: lucideCircleDot,
  MolecularFunction: lucideAtom,
  Pathway: lucideWaypoints,
  PharmacologicClass: lucideLayers,
};

const UNKNOWN_GLYPH = lucideCircleDot;
const CACHE = new Map<string, string>();

/**
 * One glyph as an image Cytoscape can draw on a node.
 *
 * The canvas takes images, not components, so each icon becomes an SVG of its own:
 * stroked white to sit on the colour of its label, a little bolder than in the interface
 * because it is drawn at half the size, and with the dimensions written in, which Firefox
 * needs on an SVG used as an image. Eleven images serve a canvas of any size, so they are
 * built once and kept.
 */
export function nodeIcon(label: string): string {
  const cached = CACHE.get(label);
  if (cached) {
    return cached;
  }
  const svg = (GLYPHS[label] ?? UNKNOWN_GLYPH)
    .replace('stroke="currentColor"', 'stroke="#ffffff"')
    .replace(/style="[^"]*"/, 'stroke-width="2.4"')
    .replace('<svg ', '<svg width="24" height="24" ');
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  CACHE.set(label, uri);
  return uri;
}

/** The node of a label as the canvas draws it: its colour, its glyph, in a disc. */
@Component({
  selector: 'app-node-glyph',
  template: `<img [src]="icon()" alt="" decoding="async" />`,
  host: {
    '[style.--dot]': 'color()',
    '[style.--size.px]': 'size()',
  },
  styles: `
    :host {
      display: grid;
      place-items: center;
      flex: none;
      width: var(--size);
      height: var(--size);
      border-radius: 50%;
      background: var(--dot);
    }

    img {
      width: 62%;
      height: 62%;
    }
  `,
})
export class NodeGlyph {
  readonly label = input.required<string>();
  readonly size = input(18);

  protected readonly icon = computed(() => nodeIcon(this.label()));
  protected readonly color = computed(() => labelStyle(this.label()).color);
}
