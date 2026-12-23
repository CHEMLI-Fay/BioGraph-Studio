/**
 * Display attributes of the eleven node labels, shared by every view.
 *
 * Eight categorical hues in a fixed, colour-vision-checked order. Labels of the same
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
  color: string;
  shape: NodeShape;
}

const HUE = {
  blue: '#257de0',
  orange: '#f47230',
  aqua: '#00b894',
  yellow: '#f2a600',
  magenta: '#ee7fac',
  green: '#008a17',
  violet: '#6a4ce2',
  red: '#ec4647',
};

export const LABEL_STYLES: Record<string, LabelStyle> = {
  Gene: { title: 'Gene', color: HUE.blue, shape: 'ellipse' },
  Compound: { title: 'Compound', color: HUE.orange, shape: 'hexagon' },
  Disease: { title: 'Disease', color: HUE.aqua, shape: 'diamond' },
  Anatomy: { title: 'Anatomy', color: HUE.yellow, shape: 'round-rectangle' },
  SideEffect: { title: 'Side effect', color: HUE.magenta, shape: 'triangle' },
  Symptom: { title: 'Symptom', color: HUE.magenta, shape: 'vee' },
  BiologicalProcess: { title: 'Biological process', color: HUE.green, shape: 'pentagon' },
  CellularComponent: { title: 'Cellular component', color: HUE.green, shape: 'barrel' },
  MolecularFunction: { title: 'Molecular function', color: HUE.green, shape: 'rhomboid' },
  Pathway: { title: 'Pathway', color: HUE.violet, shape: 'star' },
  PharmacologicClass: { title: 'Pharmacologic class', color: HUE.red, shape: 'octagon' },
};

const UNKNOWN: LabelStyle = { title: 'Entity', color: '#666666', shape: 'ellipse' };

export function labelStyle(label: string): LabelStyle {
  return LABEL_STYLES[label] ?? UNKNOWN;
}

export const LABELS = Object.keys(LABEL_STYLES).sort();
