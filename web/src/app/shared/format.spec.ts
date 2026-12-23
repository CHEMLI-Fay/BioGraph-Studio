import { HttpErrorResponse } from '@angular/common/http';

import { describeError } from '../core/errors';
import { formatProperties, formatValue, isLink } from './format';

describe('formatValue', () => {
  it('renders lists, decimals and empty values readably', () => {
    expect(formatValue(['DrugBank', 'ChEMBL'])).toBe('DrugBank, ChEMBL');
    expect(formatValue(0.123456)).toBe('0.123');
    expect(formatValue(42)).toBe('42');
    expect(formatValue(null)).toBe('');
  });

  it('joins relationship properties on one line', () => {
    const properties = { actions: ['inhibitor'], similarity: 0.8, license: 'CC0', url: 'http://x' };
    expect(formatProperties(properties)).toBe('actions: inhibitor · similarity: 0.800');
  });

  it('recognises web links only', () => {
    expect(isLink('https://www.drugbank.ca/drugs/DB00331')).toBe(true);
    expect(isLink('javascript:alert(1)')).toBe(false);
  });
});

describe('describeError', () => {
  const error = (status: number, detail?: string) =>
    new HttpErrorResponse({ status, error: detail ? { detail } : null });

  it('prefers the API detail and explains timeouts and outages', () => {
    expect(describeError(error(404, "No Gene with id '9'"))).toBe("No Gene with id '9'");
    expect(describeError(error(504))).toContain('too long');
    expect(describeError(error(0))).toContain('cannot be reached');
  });
});
