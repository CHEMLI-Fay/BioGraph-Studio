/**
 * Display attributes of the eleven node labels, shared by every view.
 *
 * Eight categorical hues in a fixed, colour-vision-checked order, each stepped once for
 * the light surface and once for the dark one (both sets validated against their surface). Labels of the same
 * family share a hue (the three Gene Ontology aspects, the two phenotype labels), and every
 * label has a pictogram of its own (shared/graph/node-glyph.ts), so colour is never the
 * only cue and the glyph says what the entity is. Graph nodes also carry their name.
 *
 * Each label also has a photograph that stands for it in cards, avatars and the explorer;
 * their authors and licences are listed in core/credits.ts.
 */

export interface LabelStyle {
  title: string;
  /** CSS colour that follows the theme, for HTML elements. */
  color: string;
  /** The same hue as [light, dark] hex values, for the graph canvas. */
  hex: readonly [string, string];
  /** Photograph standing for the label. */
  image: string;
  /** Point of the photograph kept in view when it is cropped (CSS object-position). */
  focus: string;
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

type Hue = keyof typeof HUE;

/** A hue as a CSS colour that follows the theme. */
function themed(hue: Hue): string {
  const [light, dark] = HUE[hue];
  return `light-dark(${light}, ${dark})`;
}

function style(title: string, hue: Hue, image: string, focus = '50% 50%'): LabelStyle {
  return {
    title,
    color: themed(hue),
    hex: HUE[hue],
    image: `/images/types/${image}.webp`,
    focus,
  };
}

export const LABEL_STYLES: Record<string, LabelStyle> = {
  Gene: style('Gene', 'blue', 'gene', '40% 50%'),
  Compound: style('Compound', 'orange', 'compound'),
  Disease: style('Disease', 'aqua', 'disease'),
  Anatomy: style('Anatomy', 'yellow', 'anatomy', '50% 30%'),
  SideEffect: style('Side effect', 'magenta', 'side-effect', '30% 60%'),
  Symptom: style('Symptom', 'magenta', 'symptom'),
  BiologicalProcess: style('Biological process', 'green', 'biological-process'),
  CellularComponent: style('Cellular component', 'green', 'cellular-component'),
  MolecularFunction: style('Molecular function', 'green', 'molecular-function'),
  Pathway: style('Pathway', 'violet', 'pathway', '45% 40%'),
  PharmacologicClass: style('Pharmacologic class', 'red', 'pharmacologic-class'),
};

const UNKNOWN: LabelStyle = {
  title: 'Entity',
  color: '#808080',
  hex: ['#808080', '#808080'],
  image: '/images/scenes/cells.webp',
  focus: '50% 50%',
};

export function labelStyle(label: string): LabelStyle {
  return LABEL_STYLES[label] ?? UNKNOWN;
}

export const LABELS = Object.keys(LABEL_STYLES).sort();

/** Labels sharing a hue, for charts where no glyph can tell them apart. */
export interface LabelFamily {
  /** Translation key of the name. */
  title: string;
  labels: readonly string[];
  color: string;
}

/**
 * One family per hue, in the order the palette was validated in. Stacked marks keep this
 * order and separate their parts with a gap of the surface colour.
 */
export const LABEL_FAMILIES: LabelFamily[] = [
  { title: 'families.gene', labels: ['Gene'], color: themed('blue') },
  { title: 'families.compound', labels: ['Compound'], color: themed('orange') },
  { title: 'families.disease', labels: ['Disease'], color: themed('aqua') },
  { title: 'families.anatomy', labels: ['Anatomy'], color: themed('yellow') },
  { title: 'families.phenotype', labels: ['SideEffect', 'Symptom'], color: themed('magenta') },
  {
    title: 'families.geneOntology',
    labels: ['BiologicalProcess', 'CellularComponent', 'MolecularFunction'],
    color: themed('green'),
  },
  { title: 'families.pathway', labels: ['Pathway'], color: themed('violet') },
  { title: 'families.pharmacologicClass', labels: ['PharmacologicClass'], color: themed('red') },
];
