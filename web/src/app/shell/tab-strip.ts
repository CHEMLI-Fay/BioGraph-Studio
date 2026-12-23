import { CdkDrag, CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import { Component, inject } from '@angular/core';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { KIND_ICONS } from '../core/navigation';
import { Workspace, WorkspaceTab } from '../core/workspace';
import { EntityAvatar } from '../shared/entity-avatar';

/**
 * The open tabs in the title bar: click to switch, drag to reorder, middle-click or the
 * cross to close, and the plus button for a new tab.
 */
@Component({
  selector: 'app-tab-strip',
  imports: [CdkDrag, CdkDropList, EntityAvatar, MatTooltip, NgIcon, TranslocoDirective],
  template: `
    <ng-container *transloco="let t">
      <div
        class="strip"
        role="tablist"
        cdkDropList
        cdkDropListOrientation="horizontal"
        cdkDropListLockAxis="x"
        [attr.aria-label]="t('tabs.label')"
        (cdkDropListDropped)="dropped($event)"
      >
        @for (tab of workspace.tabs(); track tab.id) {
          <div
            class="tab"
            role="tab"
            tabindex="0"
            cdkDrag
            cdkDragPreviewContainer="parent"
            [class.active]="tab.id === workspace.activeId()"
            [attr.aria-selected]="tab.id === workspace.activeId()"
            [matTooltip]="tab.title || t('tabs.' + tab.kind)"
            matTooltipShowDelay="700"
            (click)="workspace.activate(tab.id)"
            (keydown.enter)="workspace.activate(tab.id)"
            (keydown.space)="$event.preventDefault(); workspace.activate(tab.id)"
            (auxclick)="onAuxClick($event, tab)"
          >
            @if (tab.label) {
              <app-entity-avatar [label]="tab.label" [size]="18" [decorative]="true" />
            } @else {
              <ng-icon class="tab-icon" [name]="icons[tab.kind]" size="15" />
            }
            <span class="tab-title">{{ tab.title || t('tabs.' + tab.kind) }}</span>
            <button
              class="tab-close"
              type="button"
              tabindex="-1"
              [attr.aria-label]="t('tabs.close')"
              (click)="$event.stopPropagation(); workspace.close(tab.id)"
            >
              <ng-icon name="lucideX" size="13" />
            </button>
          </div>
        }
      </div>
      <button
        class="icon-btn sm new-tab"
        type="button"
        [attr.aria-label]="t('tabs.new')"
        [matTooltip]="t('tabs.new') + ' (Alt+T)'"
        (click)="workspace.newTab()"
      >
        <ng-icon name="lucidePlus" />
      </button>
    </ng-container>
  `,
  styleUrl: './tab-strip.scss',
})
export class TabStrip {
  protected readonly workspace = inject(Workspace);
  protected readonly icons = KIND_ICONS;

  protected dropped(event: CdkDragDrop<unknown>): void {
    if (event.previousIndex !== event.currentIndex) {
      this.workspace.move(event.previousIndex, event.currentIndex);
    }
  }

  protected onAuxClick(event: MouseEvent, tab: WorkspaceTab): void {
    if (event.button === 1) {
      event.preventDefault();
      this.workspace.close(tab.id);
    }
  }
}
