import { EnvironmentProviders, Provider, importProvidersFrom, signal } from '@angular/core';
import { TranslocoTestingModule } from '@jsverse/transloco';

import en from '../public/i18n/en.json';
import { Profile, Role, Session } from './app/core/session';

/** Providers shared by the component tests. */

const PROFILE: Profile = {
  subject: 'test-subject',
  username: 'maya',
  firstName: 'Maya',
  name: 'Maya Chen',
  email: 'maya@biograph.example',
  initials: 'MC',
};

/** A signed-in person without Keycloak, whose saved data lives in memory. */
export function provideTestSession(initial: Record<string, unknown> = {}): Provider {
  const saved = new Map<string, unknown>(Object.entries(initial));
  const session: Partial<Session> = {
    profile: PROFILE,
    role: signal<Role | null>('viewer'),
    accountUrl: 'http://localhost:8080/realms/biograph/account',
    signOut: () => undefined,
    read: <T>(key: string) => (saved.get(key) as T | undefined) ?? null,
    write: (key: string, value: unknown) => void saved.set(key, value),
  };
  return { provide: Session, useValue: session };
}

/** An event of the assistant's answer stream, as the assistant service writes it. */
export function serverEvent(kind: string, data: unknown): string {
  return `event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** The application's English texts, available at once. */
export function provideTestTranslations(): EnvironmentProviders {
  return importProvidersFrom(
    TranslocoTestingModule.forRoot({
      langs: { en },
      translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
      preloadLangs: true,
    }),
  );
}
