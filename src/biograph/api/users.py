"""User administration through the Keycloak admin API, for people with the admin role.

The API calls Keycloak as the biograph-admin service account, which holds only the
realm-management roles view-users and manage-users. The browser never reaches the admin
API, and the assistant's service account cannot manage anyone.
"""

import secrets
from datetime import UTC, datetime
from typing import Annotated, Any, Self
from uuid import UUID

import httpx2
from fastapi import APIRouter, Depends, HTTPException, Request

from biograph.api.auth import Role, require_role
from biograph.api.models import (
    AppRole,
    CreatedUser,
    EnabledChange,
    ManagedUser,
    NewUser,
    Principal,
    RoleChange,
    TemporaryPassword,
)
from biograph.config import Settings
from biograph.service_account import ServiceAccountAuth

CLIENT_ID = "biograph-admin"
# The application roles, from the widest: a person shows the first one mapped to them.
ROLES: list[AppRole] = ["admin", "curator", "viewer"]
SERVICE_ACCOUNT_PREFIX = "service-account-"
TIMEOUT_SECONDS = 10.0
# Read by the person who receives it: long enough to resist guessing, short enough to type.
PASSWORD_BYTES = 12


class UserAdminError(RuntimeError):
    """Keycloak failed a request, or cannot be reached. `status` is the API's answer."""

    status = 502


class UserConflict(UserAdminError):
    """Another account already has this username or email."""

    status = 409


class UserNotFound(UserAdminError):
    """No account has this identifier."""

    status = 404


class KeycloakUsers:
    """The accounts of the realm, read and changed through the Keycloak admin API."""

    def __init__(
        self, admin_url: str, auth: httpx2.Auth, transport: httpx2.BaseTransport | None = None
    ):
        self._client = httpx2.Client(
            base_url=admin_url, auth=auth, timeout=TIMEOUT_SECONDS, transport=transport
        )

    @classmethod
    def from_settings(cls, settings: Settings) -> Self | None:
        """None while BIOGRAPH_ADMIN_CLIENT_SECRET is not set: the endpoints then answer 503."""
        if settings.biograph_admin_client_secret is None:
            return None
        secret = settings.biograph_admin_client_secret.get_secret_value()
        return cls(settings.admin_url, ServiceAccountAuth(settings.token_url, CLIENT_ID, secret))

    def list_all(self) -> list[ManagedUser]:
        # One role lookup per person: reading the holders of a role would need view-realm,
        # a wider permission than the service account is given.
        users = self._call("GET", "/users", params={"max": 1000, "briefRepresentation": "false"})
        people = [user for user in users if not user["username"].startswith(SERVICE_ACCOUNT_PREFIX)]
        return sorted(
            (_user(user, self._role_of(user["id"])) for user in people),
            key=lambda user: (user.first_name, user.last_name, user.username),
        )

    def get(self, user_id: str) -> ManagedUser:
        user = self._call("GET", f"/users/{user_id}")
        return _user(user, self._role_of(user_id))

    def _role_of(self, user_id: str) -> AppRole | None:
        names = {
            role["name"] for role in self._call("GET", f"/users/{user_id}/role-mappings/realm")
        }
        return next((role for role in ROLES if role in names), None)

    def create(self, new: NewUser) -> tuple[str, str]:
        """Creates an enabled account with a temporary password; returns its id and the password."""
        password = secrets.token_urlsafe(PASSWORD_BYTES)
        self._call(
            "POST",
            "/users",
            json={
                "username": new.username,
                "firstName": new.first_name,
                "lastName": new.last_name,
                "email": new.email,
                "enabled": True,
                "emailVerified": True,
                "credentials": [{"type": "password", "value": password, "temporary": True}],
            },
        )
        found = self._call("GET", "/users", params={"username": new.username, "exact": "true"})
        user_id = found[0]["id"]
        self.set_role(user_id, new.role)
        return user_id, password

    def set_role(self, user_id: str, role: AppRole) -> None:
        """Leaves the person with exactly this application role, other roles untouched."""
        mapped = self._call("GET", f"/users/{user_id}/role-mappings/realm")
        extra = [item for item in mapped if item["name"] in ROLES and item["name"] != role]
        if extra:
            self._call("DELETE", f"/users/{user_id}/role-mappings/realm", json=extra)
        if not any(item["name"] == role for item in mapped):
            available = self._call("GET", f"/users/{user_id}/role-mappings/realm/available")
            wanted = [item for item in available if item["name"] == role]
            if not wanted:
                raise UserAdminError(f"The realm has no {role} role")
            self._call("POST", f"/users/{user_id}/role-mappings/realm", json=wanted)

    def set_enabled(self, user_id: str, enabled: bool) -> None:
        self._call("PUT", f"/users/{user_id}", json={"enabled": enabled})

    def reset_password(self, user_id: str) -> str:
        password = secrets.token_urlsafe(PASSWORD_BYTES)
        self._call(
            "PUT",
            f"/users/{user_id}/reset-password",
            json={"type": "password", "value": password, "temporary": True},
        )
        return password

    def _call(self, method: str, path: str, **options: Any) -> Any:
        try:
            response = self._client.request(method, path, **options)
        except httpx2.TransportError as error:
            raise UserAdminError("Keycloak cannot be reached") from error
        if response.status_code == 404:
            raise UserNotFound("No account has this identifier")
        if response.status_code == 409:
            raise UserConflict("Another account already has this username or email")
        if response.is_error:
            raise UserAdminError(f"Keycloak refused the request (HTTP {response.status_code})")
        return response.json() if response.content else None


def _user(user: dict[str, Any], role: AppRole | None) -> ManagedUser:
    return ManagedUser(
        id=user["id"],
        username=user["username"],
        first_name=user.get("firstName", ""),
        last_name=user.get("lastName", ""),
        email=user.get("email"),
        enabled=user["enabled"],
        role=role,
        created=datetime.fromtimestamp(user["createdTimestamp"] / 1000, UTC),
    )


def get_users(request: Request) -> KeycloakUsers:
    users: KeycloakUsers | None = request.app.state.users
    if users is None:
        raise HTTPException(status_code=503, detail="User administration is not configured")
    return users


Admin = Annotated[Principal, Depends(require_role(Role.ADMIN))]
Users = Annotated[KeycloakUsers, Depends(get_users)]

router = APIRouter(prefix="/api/admin/users", tags=["administration"])


def _not_yourself(admin: Principal, user_id: UUID, action: str) -> None:
    # An administrator who demotes or disables their own account could lock everyone out.
    if str(user_id) == admin.subject:
        raise HTTPException(status_code=409, detail=f"You cannot {action} your own account")


@router.get("", response_model=list[ManagedUser])
def list_users(admin: Admin, users: Users) -> list[ManagedUser]:
    return users.list_all()


@router.post("", response_model=CreatedUser, status_code=201)
def create_user(new: NewUser, admin: Admin, users: Users) -> CreatedUser:
    user_id, password = users.create(new)
    return CreatedUser(user=users.get(user_id), temporary_password=password)


@router.put("/{user_id}/role", response_model=ManagedUser)
def change_role(user_id: UUID, change: RoleChange, admin: Admin, users: Users) -> ManagedUser:
    _not_yourself(admin, user_id, "change the role of")
    users.set_role(str(user_id), change.role)
    return users.get(str(user_id))


@router.put("/{user_id}/enabled", response_model=ManagedUser)
def change_enabled(user_id: UUID, change: EnabledChange, admin: Admin, users: Users) -> ManagedUser:
    _not_yourself(admin, user_id, "disable or enable")
    users.set_enabled(str(user_id), change.enabled)
    return users.get(str(user_id))


@router.post("/{user_id}/password", response_model=TemporaryPassword)
def reset_password(user_id: UUID, admin: Admin, users: Users) -> TemporaryPassword:
    users.get(str(user_id))
    return TemporaryPassword(temporary_password=users.reset_password(str(user_id)))
