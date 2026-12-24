import { StylesheetJson } from 'cytoscape';

import { LABEL_STYLES } from '../../core/labels';

/** Theme colours resolved for a canvas, which cannot read CSS variables. */
export interface CanvasColors {
  dark: boolean;
  surface: string;
  text: string;
  accent: string;
  edge: string;
}

export interface GraphStyleOptions {
  /** Relationship names on every edge, not only on hover. */
  edgeLabels?: boolean;
}

const FONT = "'Inter Variable', 'Segoe UI', system-ui, sans-serif";

/**
 * The colours of a `.graph-canvas` element as computed for the current theme.
 *
 * The class sets them from theme variables (see styles.scss); reading them back gives the
 * concrete values Cytoscape needs.
 */
export function canvasColors(element: HTMLElement, dark: boolean): CanvasColors {
  const style = getComputedStyle(element);
  return {
    dark,
    surface: style.backgroundColor,
    text: style.color,
    accent: style.accentColor,
    edge: style.borderTopColor,
  };
}

/**
 * Shared look of every graph view. Classes the views toggle:
 * `emphasized` (a start or end node), `root` (the node an exploration starts from, shown
 * with the photograph of its label), `highlighted` (edges of the current selection),
 * `hovered` (edge under the pointer), `faded` (outside the neighbourhood in focus) and
 * `hidden` (a label switched off in the legend).
 */
export function graphStylesheet(
  colors: CanvasColors,
  options: GraphStyleOptions = {},
): StylesheetJson {
  const edgeLabel = {
    label: 'data(type)',
    'font-family': FONT,
    'font-size': 8,
    'font-weight': 500,
    color: colors.text,
    'text-rotation': 'autorotate',
    'text-outline-color': colors.surface,
    'text-outline-width': 2,
    'min-zoomed-font-size': 7,
  } as const;
  return [
    {
      selector: 'node',
      style: {
        shape: 'ellipse',
        width: 26,
        height: 26,
        // The glyph is drawn inside the disc, not stretched to fill it.
        'background-image': 'data(icon)',
        'background-fit': 'none',
        'background-width': '58%',
        'background-height': '58%',
        'background-clip': 'none',
        label: 'data(name)',
        'font-family': FONT,
        'font-size': 10,
        'font-weight': 500,
        color: colors.text,
        'text-valign': 'bottom',
        'text-margin-y': 5,
        'text-max-width': '110px',
        'text-wrap': 'ellipsis',
        'text-outline-color': colors.surface,
        'text-outline-width': 2,
        // Names disappear when zoomed out so far that they would only be noise.
        'min-zoomed-font-size': 6,
        // A surface-coloured ring keeps overlapping nodes distinct.
        'border-width': 2,
        'border-color': colors.surface,
        'transition-property': 'opacity, border-width, underlay-opacity',
        'transition-duration': 0.2,
      },
    },
    // Node colours by label, in the step that suits the current surface.
    ...Object.entries(LABEL_STYLES).flatMap(([label, style]) => [
      {
        selector: `node[label = "${label}"]`,
        style: { 'background-color': style.hex[colors.dark ? 1 : 0] },
      },
      {
        selector: `node.root[label = "${label}"]`,
        style: { 'border-color': style.hex[colors.dark ? 1 : 0] },
      },
    ]),
    {
      selector: 'node.emphasized',
      style: {
        width: 38,
        height: 38,
        'background-width': '55%',
        'background-height': '55%',
        'font-size': 12,
        'font-weight': 650,
      },
    },
    {
      selector: 'node.root',
      style: {
        width: 58,
        height: 58,
        // The node an exploration starts from wears the photograph of its label.
        'background-image': 'data(image)',
        'background-fit': 'cover',
        'background-width': '100%',
        'background-height': '100%',
        'background-clip': 'node',
        'border-width': 4,
        'font-size': 13,
        'font-weight': 650,
        'text-margin-y': 7,
        'text-background-color': colors.surface,
        'text-background-opacity': 0.9,
        'text-background-padding': '3px',
        'text-background-shape': 'roundrectangle',
        'text-outline-width': 0,
      },
    },
    {
      selector: 'node:selected',
      style: {
        'border-color': colors.accent,
        'border-width': 3,
        'underlay-color': colors.accent,
        'underlay-padding': 7,
        'underlay-opacity': 0.18,
        'underlay-shape': 'ellipse',
        'font-weight': 650,
        'text-background-color': colors.surface,
        'text-background-opacity': 0.9,
        'text-background-padding': '3px',
        'text-background-shape': 'roundrectangle',
        'text-outline-width': 0,
        'z-index': 10,
      },
    },
    {
      selector: 'edge',
      style: {
        width: 1.2,
        'line-color': colors.edge,
        'curve-style': 'bezier',
        'target-arrow-color': colors.edge,
        'arrow-scale': 0.7,
        opacity: 0.85,
        'transition-property': 'opacity, line-color, width',
        'transition-duration': 0.2,
        ...(options.edgeLabels ? edgeLabel : {}),
      },
    },
    { selector: 'edge[?directed]', style: { 'target-arrow-shape': 'triangle' } },
    {
      selector: 'edge.highlighted',
      style: {
        'line-color': colors.accent,
        'target-arrow-color': colors.accent,
        width: 2.2,
        opacity: 1,
        'z-index': 5,
      },
    },
    // Relationship names appear on hover: dozens of labels at once are unreadable.
    { selector: 'edge.hovered, edge.labelled', style: edgeLabel },
    {
      selector: 'edge.hovered',
      style: { 'line-color': colors.accent, 'target-arrow-color': colors.accent, width: 3 },
    },
    { selector: '.faded', style: { opacity: 0.12 } },
    { selector: '.hidden', style: { display: 'none' } },
  ];
}
