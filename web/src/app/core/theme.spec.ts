import { TestBed } from '@angular/core/testing';

import { Theme } from './theme';

describe('Theme', () => {
  beforeEach(() => localStorage.clear());

  it('restores the saved choice and applies it to the document', () => {
    localStorage.setItem('biograph.theme', 'dark');
    const theme = TestBed.inject(Theme);
    TestBed.tick();
    expect(theme.mode()).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('saves the choice when toggled', () => {
    localStorage.setItem('biograph.theme', 'light');
    const theme = TestBed.inject(Theme);
    theme.toggle();
    TestBed.tick();
    expect(localStorage.getItem('biograph.theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });
});
