import { Injectable, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import Keycloak from 'keycloak-js';

import { KEYCLOAK_CONFIG } from './config';
import { GraphApi } from './graph-api';

export type Role = 'admin' | 'curator' | 'viewer';

/** Highest first: admin includes curator, which includes viewer. */
const ROLES: Role[] = ['admin', 'curator', 'viewer'];

export interface Profile {
  subject: string;
  username: string;
  firstName: string;
  name: string;
  email: string | null;
  initials: string;
}

/** The person's details from the token claims, with sensible fallbacks for missing ones. */
export function readProfile(claims: Record<string, unknown>): Profile {
  const text = (key: string) => (typeof claims[key] === 'string' ? (claims[key] as string) : '');
  const username = text('preferred_username') || text('sub');
  const firstName = text('given_name') || username;
  const name =
    text('name') || [text('given_name'), text('family_name')].join(' ').trim() || username;
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
  return {
    subject: text('sub'),
    username,
    firstName,
    name,
    email: text('email') || null,
    initials,
  };
}

/**
 * The signed-in person: who they are, the roles the API grants them, and the data the
 * application keeps for them. Saved data is namespaced by the Keycloak subject, so two
 * people sharing a browser keep separate workspaces and preferences.
 */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly keycloak = inject(Keycloak);
  private readonly api = inject(GraphApi);

  readonly profile = readProfile((this.keycloak.tokenParsed ?? {}) as Record<string, unknown>);

  /** Roles as the API enforces them, which is what the interface should reflect. */
  private readonly principal = rxResource({ stream: () => this.api.me() });
  readonly role = computed<Role | null>(() => {
    const granted = this.principal.value()?.roles ?? [];
    return ROLES.find((role) => granted.includes(role)) ?? null;
  });

  /** Keycloak's own account pages: password, two-factor authentication, active sessions. */
  readonly accountUrl = `${KEYCLOAK_CONFIG.url}/realms/${KEYCLOAK_CONFIG.realm}/account`;

  signOut(): void {
    void this.keycloak.logout({ redirectUri: window.location.origin });
  }

  read<T>(key: string): T | null {
    try {
      const raw = localStorage.getItem(this.storageKey(key));
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  write(key: string, value: unknown): void {
    try {
      localStorage.setItem(this.storageKey(key), JSON.stringify(value));
    } catch {
      // Storage full or disabled: the session keeps working, it is just not saved.
    }
  }

  private storageKey(key: string): string {
    return `biograph:${this.profile.subject}:${key}`;
  }
}
