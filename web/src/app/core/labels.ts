/**
 * Display attributes of the eleven node labels, shared by every view.
 *
 * Eight categorical hues in a fixed, colour-vision-checked order, each stepped once for
 * the light surface and once for the dark one (both sets validated against their surface). Labels of the same
 * family share a hue (the three Gene Ontology aspects, the two phenotype labels), and every
 * label has its own node shape, so colour is never the only cue. Graph nodes also carry
 * their name as a visible label.
 */

export type NodeShape =
  | 'ellipse'
  | 'hexagon'
  | 'diamond'
  | 'round-rectangle'
  | 'triangle'
  | 'vee'
  | 'pentagon'
  | 'barrel'
  | 'rhomboid'
  | 'star'
  | 'octagon';

export interface LabelStyle {
  title: string;
  /** CSS colour that follows the theme, for HTML elements. */
  color: string;
  /** The same hue as [light, dark] hex values, for the graph canvas. */
  hex: readonly [string, string];
  shape: NodeShape;
}

const HUE = {
  blue: ['#257de0', '#338ced'],
  orange: ['#f47230', '#e76624'],
  aqua: ['#00b894', '#00a888'],
  yellow: ['#f2a600', '#d28e05'],
  magenta: ['#ee7fac', '#e24d8b'],
  green: ['#008a17', '#0aac23'],
  violet: ['#6a4ce2', '#9887ef'],
  red: ['#ec4647', '#eb6263'],
} as const;

function style(title: string, hue: keyof typeof HUE, shape: NodeShape): LabelStyle {
  const [light, dark] = HUE[hue];
  return { title, color: `light-dark(${light}, ${dark})`, hex: HUE[hue], shape };
}

export const LABEL_STYLES: Record<string, LabelStyle> = {
  Gene: style('Gene', 'blue', 'ellipse'),
  Compound: style('Compound', 'orange', 'hexagon'),
  Disease: style('Disease', 'aqua', 'diamond'),
  Anatomy: style('Anatomy', 'yellow', 'round-rectangle'),
  SideEffect: style('Side effect', 'magenta', 'triangle'),
  Symptom: style('Symptom', 'magenta', 'vee'),
  BiologicalProcess: style('Biological process', 'green', 'pentagon'),
  CellularComponent: style('Cellular component', 'green', 'barrel'),
  MolecularFunction: style('Molecular function', 'green', 'rhomboid'),
  Pathway: style('Pathway', 'violet', 'star'),
  PharmacologicClass: style('Pharmacologic class', 'red', 'octagon'),
};

const UNKNOWN: LabelStyle = {
  title: 'Entity',
  color: '#808080',
  hex: ['#808080', '#808080'],
  shape: 'ellipse',
};

export function labelStyle(label: string): LabelStyle {
  return LABEL_STYLES[label] ?? UNKNOWN;
}

export const LABELS = Object.keys(LABEL_STYLES).sort();
