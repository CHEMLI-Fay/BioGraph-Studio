import { Component, inject, input, signal } from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { TranslocoDirective } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';

import { Report, ReportFormat } from './report';
import { ReportWriter } from './report-writer';

const FORMATS: { format: ReportFormat; icon: string }[] = [
  { format: 'pdf', icon: 'lucideFileText' },
  { format: 'excel', icon: 'lucideFileSpreadsheet' },
];

/**
 * The button that downloads what a view is showing, in one of two formats.
 *
 * The same button serves every view: a view supplies a `Report` and nothing else. While a
 * file is being written the button says so, because the first download of a session also
 * fetches the library that writes it, which is not instant on a slow connection.
 */
@Component({
  selector: 'app-download-report',
  imports: [MatMenuModule, NgIcon, TranslocoDirective],
  template: `
    <ng-container *transloco="let t">
      <button
        class="btn ghost"
        type="button"
        [matMenuTriggerFor]="menu"
        [disabled]="writing()"
        [attr.aria-busy]="writing()"
      >
        <ng-icon [name]="writing() ? 'lucideLoaderCircle' : 'lucideDownload'" />
        {{ writing() ? t('report.writing') : t('report.download') }}
      </button>

      <mat-menu #menu="matMenu" xPosition="before" class="app-menu">
        @for (choice of formats; track choice.format) {
          <button mat-menu-item type="button" (click)="download(choice.format)">
            <ng-icon [name]="choice.icon" size="15" />
            <span>{{ t('report.' + choice.format) }}</span>
          </button>
        }
      </mat-menu>

      @if (failed()) {
        <p class="failed" role="alert">{{ t('report.failed') }}</p>
      }
    </ng-container>
  `,
  styles: `
    :host {
      display: inline-flex;
      position: relative;
      align-items: center;
    }

    [aria-busy='true'] ng-icon {
      animation: spin 1s linear infinite;
    }

    @keyframes spin {
      to {
        transform: rotate(1turn);
      }
    }

    .failed {
      position: absolute;
      top: calc(100% + 6px);
      right: 0;
      margin: 0;
      color: var(--danger);
      font-size: var(--text-sm);
      white-space: nowrap;
    }
  `,
})
export class DownloadReport {
  /** What to write. Built by the view from the figures it already has on screen. */
  readonly report = input.required<Report>();

  protected readonly formats = FORMATS;
  protected readonly writing = signal(false);
  readonly failed = signal(false);

  private readonly writer = inject(ReportWriter);

  /** Writes the report in one format. Public: the menu calls it, and so does a test. */
  async download(format: ReportFormat): Promise<void> {
    this.writing.set(true);
    this.failed.set(false);
    try {
      await this.writer.write(this.report(), format);
    } catch {
      // The reason is never actionable for a reader: either the library could not be
      // fetched or the browser refused the download.
      this.failed.set(true);
    } finally {
      this.writing.set(false);
    }
  }
}
