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
 * `emphasized` (a start or end node), `highlighted` (edges of the current selection),
 * `hovered` (edge under the pointer) and `faded` (outside the current selection).
 */
export function graphStylesheet(colors: CanvasColors): StylesheetJson {
  return [
    {
      selector: 'node',
      style: {
        shape: 'data(shape)' as never,
        width: 24,
        height: 24,
        label: 'data(name)',
        'font-size': 10,
        color: colors.text,
        'text-valign': 'bottom',
        'text-margin-y': 4,
        'text-max-width': '120px',
        'text-wrap': 'ellipsis',
        'text-outline-color': colors.surface,
        'text-outline-width': 2,
        // A surface-coloured ring keeps overlapping nodes distinct.
        'border-width': 2,
        'border-color': colors.surface,
      },
    },
    // Node colours by label, in the step that suits the current surface.
    ...Object.entries(LABEL_STYLES).map(([label, style]) => ({
      selector: `node[label = "${label}"]`,
      style: { 'background-color': style.hex[colors.dark ? 1 : 0] },
    })),
    {
      selector: 'node.emphasized',
      style: { width: 36, height: 36, 'font-size': 12, 'font-weight': 'bold' },
    },
    { selector: 'node:selected', style: { 'border-color': colors.accent, 'border-width': 4 } },
    {
      selector: 'edge',
      style: {
        width: 1.5,
        'line-color': colors.edge,
        'curve-style': 'bezier',
        'target-arrow-color': colors.edge,
        'arrow-scale': 0.8,
      },
    },
    { selector: 'edge[?directed]', style: { 'target-arrow-shape': 'triangle' } },
    {
      selector: 'edge.highlighted',
      style: { 'line-color': colors.accent, 'target-arrow-color': colors.accent, width: 2.5 },
    },
    {
      // Relationship names appear on hover only: dozens of labels at once are unreadable.
      selector: 'edge.hovered, edge.labelled',
      style: {
        label: 'data(type)',
        'font-size': 9,
        color: colors.text,
        'text-rotation': 'autorotate',
        'text-outline-color': colors.surface,
        'text-outline-width': 2,
      },
    },
    {
      selector: 'edge.hovered',
      style: { 'line-color': colors.accent, 'target-arrow-color': colors.accent, width: 3 },
    },
    { selector: '.faded', style: { opacity: 0.15 } },
  ];
}
