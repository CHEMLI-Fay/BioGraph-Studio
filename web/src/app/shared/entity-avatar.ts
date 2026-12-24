import { Component, computed, input } from '@angular/core';

import { labelStyle } from '../core/labels';

/**
 * The photograph of a label in a ring of its colour: tells the type of an entity at a
 * glance in lists, tabs and headers.
 */
@Component({
  selector: 'app-entity-avatar',
  template: `<img
    [src]="style().image"
    [style.object-position]="style().focus"
    alt=""
    decoding="async"
  />`,
  host: {
    '[style.--size.px]': 'size()',
    '[style.--ring]': 'style().color',
    '[attr.title]': 'decorative() ? null : style().title',
  },
  styles: `
    :host {
      display: inline-block;
      flex: none;
      width: var(--size);
      height: var(--size);
      padding: 1.5px;
      border-radius: 50%;
      background: var(--ring);
    }

    img {
      display: block;
      width: 100%;
      height: 100%;
      border: 1.5px solid var(--surface-raised);
      border-radius: 50%;
      object-fit: cover;
    }
  `,
})
export class EntityAvatar {
  readonly label = input.required<string>();
  readonly size = input(28);
  /** Set when the type is already written next to the avatar. */
  readonly decorative = input(false);

  protected readonly style = computed(() => labelStyle(this.label()));
}
