import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { NgIcon } from '@ng-icons/core';
import { Observable } from 'rxjs';

import { GraphApi } from '../../core/graph-api';
import { AppRole, ManagedUser } from '../../core/models';
import { Session } from '../../core/session';
import { formatDate } from '../../shared/numbers';
import { Overlays } from '../../shared/overlay';
import { Blank } from '../../shared/state/blank';
import { Working } from '../../shared/state/working';
import { APP_ROLES, displayName, problemOf } from './people';
import { PersonDialog, PersonDialogData } from './person-dialog';

/** Lower case without accents, so a search for "helene" finds "Hélène". */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * The accounts that can sign in, for administrators: who they are, the role that decides
 * what they may do, whether they can sign in, and a way to give them a new password. Every
 * change goes through the API, which calls Keycloak with a service account of its own.
 */
@Component({
  selector: 'app-people-page',
  imports: [Blank, MatTooltip, NgIcon, TranslocoDirective, Working],
  templateUrl: './people-page.html',
  styleUrl: './people-page.scss',
})
export class PeoplePage {
  private readonly api = inject(GraphApi);
  private readonly overlays = inject(Overlays);
  private readonly transloco = inject(TranslocoService);
  protected readonly session = inject(Session);
  protected readonly roles = APP_ROLES;
  protected readonly displayName = displayName;
  protected readonly formatDate = formatDate;

  protected readonly allowed = computed(() => this.session.role() === 'admin');
  protected readonly accounts = rxResource({
    params: () => (this.allowed() ? true : undefined),
    stream: () => this.api.users(),
  });
  /** The accounts as shown: the loaded list, updated in place after each change. */
  protected readonly people = linkedSignal(() =>
    this.accounts.hasValue() ? this.accounts.value() : [],
  );
  protected readonly filter = signal('');
  protected readonly shown = computed(() => {
    const needle = fold(this.filter().trim());
    return this.people().filter((person) =>
      fold(`${displayName(person)} ${person.username} ${person.email ?? ''}`).includes(needle),
    );
  });
  /** The account a change is being saved for: its controls wait meanwhile. */
  protected readonly busy = signal<string | null>(null);
  protected readonly problem = signal<string | null>(null);

  protected isSelf(person: ManagedUser): boolean {
    return person.id === this.session.profile.subject;
  }

  protected initials(person: ManagedUser): string {
    return displayName(person)
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('');
  }

  protected setRole(person: ManagedUser, role: AppRole): void {
    this.save(person, this.api.setUserRole(person.id, role));
  }

  protected setEnabled(person: ManagedUser, enabled: boolean): void {
    this.save(person, this.api.setUserEnabled(person.id, enabled));
  }

  protected resetPassword(person: ManagedUser): void {
    this.start(person);
    this.api.resetUserPassword(person.id).subscribe({
      next: ({ temporary_password }) => {
        this.busy.set(null);
        this.openDialog({ reveal: { name: displayName(person), password: temporary_password } });
      },
      error: (error) => this.fail(error),
    });
  }

  protected add(): void {
    // The list is read again once the dialog closes, whether or not an account was created.
    this.openDialog({}).closed.subscribe(() => this.accounts.reload());
  }

  private openDialog(data: PersonDialogData) {
    return this.overlays.open<void, PersonDialogData>(PersonDialog, 'modal', {
      width: '500px',
      ariaLabel: this.transloco.translate(data.reveal ? 'people.newPassword' : 'people.add'),
      data,
    });
  }

  private save(person: ManagedUser, request: Observable<ManagedUser>): void {
    this.start(person);
    request.subscribe({
      next: (updated) => {
        this.busy.set(null);
        this.people.update((list) => list.map((item) => (item.id === updated.id ? updated : item)));
      },
      error: (error) => this.fail(error),
    });
  }

  private start(person: ManagedUser): void {
    this.busy.set(person.id);
    this.problem.set(null);
  }

  private fail(error: unknown): void {
    this.busy.set(null);
    this.problem.set(problemOf(error));
    // Controls go back to what Keycloak holds, not what was asked for.
    this.accounts.reload();
  }
}
