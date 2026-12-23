import { TestBed } from '@angular/core/testing';

import { provideTestSession } from '../../testing';
import { DEFAULT_PREFERENCES, Preferences, sanitize } from './preferences';
import { Session } from './session';

describe('Preferences', () => {
  it('keeps the saved values that are still valid and defaults the others', () => {
    expect(sanitize({ theme: 'dark', expansion: 7 as never, edgeLabels: 'yes' as never })).toEqual({
      ...DEFAULT_PREFERENCES,
      theme: 'dark',
    });
    expect(sanitize(null)).toEqual(DEFAULT_PREFERENCES);
  });

  it('applies the theme and the motion to the document and saves each change', () => {
    TestBed.configureTestingModule({ providers: [provideTestSession()] });
    const preferences = TestBed.inject(Preferences);

    preferences.set('theme', 'dark');
    preferences.set('motion', 'reduced');
    TestBed.tick();

    const root = document.documentElement;
    expect(root.style.colorScheme).toBe('dark');
    expect(root.classList.contains('reduce-motion')).toBe(true);
    expect(TestBed.inject(Session).read('preferences')).toEqual({
      ...DEFAULT_PREFERENCES,
      theme: 'dark',
      motion: 'reduced',
    });
  });

  it('restores the choices saved for the person', () => {
    TestBed.configureTestingModule({
      providers: [provideTestSession({ preferences: { theme: 'dark', expansion: 50 } })],
    });
    const preferences = TestBed.inject(Preferences);
    expect(preferences.mode()).toBe('dark');
    expect(preferences.expansion()).toBe(50);
  });
});
