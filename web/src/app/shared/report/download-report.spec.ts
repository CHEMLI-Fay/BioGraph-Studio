import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideIcons } from '@ng-icons/core';
import { lucideDownload, lucideFileSpreadsheet, lucideFileText } from '@ng-icons/lucide';

import { provideTestTranslations } from '../../../testing';
import { DownloadReport } from './download-report';
import { Report, ReportFormat } from './report';
import { ReportWriter } from './report-writer';

const REPORT: Report = {
  title: 'Graph insights',
  subject: 'Genes',
  sections: [{ title: 'Connections', lead: 'Half of them have 28 or fewer.' }],
};

@Component({
  imports: [DownloadReport],
  template: `<app-download-report [report]="report" />`,
})
class Host {
  readonly report = REPORT;
}

describe('DownloadReport', () => {
  /** A fresh writer per test: a rejection left on a shared mock outlives the test. */
  async function open(write: (report: Report, format: ReportFormat) => Promise<void>) {
    TestBed.configureTestingModule({
      providers: [
        { provide: ReportWriter, useValue: { write } },
        provideIcons({ lucideDownload, lucideFileSpreadsheet, lucideFileText }),
        provideTestTranslations(),
      ],
    });
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return {
      fixture,
      page: fixture.nativeElement as HTMLElement,
      button: fixture.debugElement.children[0].componentInstance as DownloadReport,
    };
  }

  /** The menu opens in an overlay, outside the component's own element. */
  const choices = () =>
    [...document.querySelectorAll('button[mat-menu-item]')] as HTMLButtonElement[];

  it('offers the two formats and writes the one chosen', async () => {
    const write = vi.fn(() => Promise.resolve());
    const { fixture, page } = await open(write);

    page.querySelector('button')!.click();
    await fixture.whenStable();
    expect(choices()).toHaveLength(2);

    choices()[1].click();
    await fixture.whenStable();

    expect(write).toHaveBeenCalledWith(REPORT, 'excel');
  });

  it('says so when the file could not be written', async () => {
    const write = vi.fn(() => Promise.reject(new Error('refused')));
    // Called on the component rather than through the menu, which the test above
    // covers: a rejection raised inside a click listener is reported as an unhandled
    // error by the runner, even though the component catches it and shows the message.
    const { fixture, page, button } = await open(write);

    await button.download('pdf');
    await fixture.whenStable();

    expect(write).toHaveBeenCalledWith(REPORT, 'pdf');
    expect(button.failed()).toBe(true);
    expect(page.querySelector('.failed')).not.toBeNull();
    // And the button is usable again, so a reader can try the other format.
    expect(page.querySelector('button')!.disabled).toBe(false);
  });
});
