import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { provideTestSession, provideTestTranslations } from '../../../testing';
import { GraphApi } from '../../core/graph-api';
import { ManagedUser } from '../../core/models';
import { Role, Session } from '../../core/session';
import { Overlays } from '../../shared/overlay';
import { PeoplePage } from './people-page';
import { suggestUsername } from './person-dialog';

function account(id: string, username: string, first: string, role: ManagedUser['role']) {
  return {
    id,
    username,
    first_name: first,
    last_name: 'Chen',
    email: `${username}@biograph.example`,
    enabled: true,
    role,
    created: '2025-12-22T10:00:00Z',
  } satisfies ManagedUser;
}

describe('PeoplePage', () => {
  let fixture: ComponentFixture<PeoplePage>;
  const self = account('test-subject', 'maya', 'Maya', 'admin');
  const other = account('other-id', 'lucas', 'Lucas', 'viewer');
  const api = {
    users: vi.fn(() => of([self, other])),
    setUserRole: vi.fn((id: string, role: ManagedUser['role']) => of({ ...other, role })),
    setUserEnabled: vi.fn((id: string, enabled: boolean) => of({ ...other, enabled })),
    resetUserPassword: vi.fn(() => of({ temporary_password: 'secret' })),
  };
  const open = vi.fn(() => ({ closed: of(undefined) }));
  const rows = () => [...fixture.nativeElement.querySelectorAll('tbody tr')] as HTMLElement[];

  function create(role: Role) {
    TestBed.configureTestingModule({
      providers: [
        provideTestTranslations(),
        provideTestSession(),
        { provide: GraphApi, useValue: api },
        { provide: Overlays, useValue: { open } },
      ],
    });
    (TestBed.inject(Session).role as ReturnType<typeof signal<Role | null>>).set(role);
    fixture = TestBed.createComponent(PeoplePage);
  }

  beforeEach(() => vi.clearAllMocks());

  it('lists the accounts, without letting administrators change their own', async () => {
    create('admin');
    await fixture.whenStable();
    expect(rows()).toHaveLength(2);
    expect(rows()[0].textContent).toContain('Maya Chen');
    expect(rows()[0].textContent).toContain('You');
    expect(rows()[0].querySelector('select')!.disabled).toBe(true);
    expect(rows()[1].querySelector('select')!.disabled).toBe(false);
  });

  it('changes a role and access through the API', async () => {
    create('admin');
    await fixture.whenStable();
    const select = rows()[1].querySelector('select')!;
    select.value = 'curator';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(api.setUserRole).toHaveBeenCalledWith('other-id', 'curator');
    expect(rows()[1].querySelector('select')!.value).toBe('curator');

    rows()[1].querySelector<HTMLButtonElement>('[role=switch]')!.click();
    await fixture.whenStable();
    expect(api.setUserEnabled).toHaveBeenCalledWith('other-id', false);
    expect(rows()[1].textContent).toContain('Disabled');
  });

  it('explains a refusal in plain words', async () => {
    create('admin');
    api.setUserEnabled.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 502 })),
    );
    await fixture.whenStable();
    rows()[1].querySelector<HTMLButtonElement>('[role=switch]')!.click();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain(
      'The change could not be saved.',
    );
  });

  it('shows a new temporary password once it is set', async () => {
    create('admin');
    await fixture.whenStable();
    rows()[1].querySelector<HTMLButtonElement>('.actions button')!.click();
    expect(api.resetUserPassword).toHaveBeenCalledWith('other-id');
    expect(open).toHaveBeenCalledWith(
      expect.anything(),
      'modal',
      expect.objectContaining({
        data: { reveal: { name: 'Lucas Chen', password: 'secret' } },
      }),
    );
  });

  it('asks nothing of the API for people who are not administrators', async () => {
    create('curator');
    await fixture.whenStable();
    expect(api.users).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Only administrators can manage accounts.');
  });
});

describe('suggestUsername', () => {
  it('turns a name into a valid username', () => {
    expect(suggestUsername('Hélène', "D'Arc-Dupont")).toBe('helene.darcdupont');
    expect(suggestUsername('', '')).toBe('');
  });
});
