import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it } from 'vitest';

import { failureOf } from './curation-page';

describe('failureOf', () => {
  it('names what the API refused, so the page can say it in words', () => {
    const reasons = [403, 404, 409, 422].map((status) =>
      failureOf(new HttpErrorResponse({ status })),
    );
    expect(reasons).toEqual(['forbidden', 'unknownEntity', 'nothingToDo', 'unknownPattern']);
  });

  it('falls back to a general failure for anything else', () => {
    expect(failureOf(new HttpErrorResponse({ status: 500 }))).toBe('failed');
    expect(failureOf(new Error('offline'))).toBe('failed');
  });
});
