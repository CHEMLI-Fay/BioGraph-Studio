import { HttpErrorResponse } from '@angular/common/http';

import { AppRole, ManagedUser } from '../../core/models';

/** From the narrowest: each role includes the one before it. */
export const APP_ROLES: AppRole[] = ['viewer', 'curator', 'admin'];

/** The translation key of what went wrong, never the server's own wording. */
export function problemOf(error: unknown): string {
  const status = error instanceof HttpErrorResponse ? error.status : 0;
  if (status === 409) return 'people.errors.taken';
  if (status === 503) return 'people.errors.unavailable';
  return 'people.errors.failed';
}

export function displayName(person: ManagedUser): string {
  return `${person.first_name} ${person.last_name}`.trim() || person.username;
}
