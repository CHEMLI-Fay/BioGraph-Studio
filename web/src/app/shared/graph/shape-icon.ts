import { Component, computed, input } from '@angular/core';

import { NodeShape } from '../../core/labels';

/** CSS outlines approximating the Cytoscape node shapes, for the legend. */
const CLIP_PATHS: Record<NodeShape, string> = {
  ellipse: 'circle(50%)',
  hexagon: 'polygon(25% 5%, 75% 5%, 100% 50%, 75% 95%, 25% 95%, 0 50%)',
  diamond: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)',
  'round-rectangle': 'inset(10% round 25%)',
  triangle: 'polygon(50% 5%, 100% 95%, 0 95%)',
  vee: 'polygon(0 5%, 50% 40%, 100% 5%, 50% 95%)',
  pentagon: 'polygon(50% 0, 100% 38%, 82% 100%, 18% 100%, 0 38%)',
  barrel: 'inset(5% 10% round 40% / 15%)',
  rhomboid: 'polygon(25% 10%, 100% 10%, 75% 90%, 0 90%)',
  star: 'polygon(50% 0, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%)',
  octagon: 'polygon(30% 0, 70% 0, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0 70%, 0 30%)',
};

@Component({
  selector: 'app-shape-icon',
  template: '',
  host: {
    'aria-hidden': 'true',
    '[style.background]': 'color()',
    '[style.clip-path]': 'clipPath()',
  },
  styles: `
    :host {
      display: inline-block;
      width: 14px;
      height: 14px;
      flex: none;
    }
  `,
})
export class ShapeIcon {
  readonly shape = input.required<NodeShape>();
  readonly color = input.required<string>();
  protected readonly clipPath = computed(() => CLIP_PATHS[this.shape()]);
}
