"""User administration against a simulated Keycloak admin API."""

import json
import re

import httpx2
import pytest
from fastapi.testclient import TestClient

from biograph.api.app import create_app
from biograph.api.users import KeycloakUsers
from biograph.config import Settings
from biograph.service_account import ServiceAccountAuth

ADMIN_URL = "http://keycloak.test/admin/realms/biograph"
TOKEN_URL = "http://keycloak.test/realms/biograph/protocol/openid-connect/token"
ADMIN_ID = "0b6f3f53-5c43-4a8e-9a55-0f1d1c0a0001"
VIEWER_ID = "0b6f3f53-5c43-4a8e-9a55-0f1d1c0a0002"
SERVICE_ID = "0b6f3f53-5c43-4a8e-9a55-0f1d1c0a0003"


class FakeKeycloak:
    """The admin endpoints the API uses, over accounts held in memory."""

    def __init__(self):
        self.users = {
            ADMIN_ID: self._account(ADMIN_ID, "admin", "Sarah", "Haddad"),
            VIEWER_ID: self._account(VIEWER_ID, "viewer", "Maya", "Chen"),
            SERVICE_ID: self._account(SERVICE_ID, "service-account-biograph-agent", "", ""),
        }
        self.roles = {ADMIN_ID: {"admin"}, VIEWER_ID: {"viewer"}, SERVICE_ID: {"viewer"}}
        self.credentials: dict[str, dict] = {}

    @staticmethod
    def _account(user_id: str, username: str, first: str, last: str) -> dict:
        return {
            "id": user_id,
            "username": username,
            "firstName": first,
            "lastName": last,
            "email": f"{username}@biograph.example" if first else None,
            "enabled": True,
            "createdTimestamp": 1_766_400_000_000,
        }

    def __call__(self, request: httpx2.Request) -> httpx2.Response:
        if str(request.url) == TOKEN_URL:
            return httpx2.Response(200, json={"access_token": "admin-token", "expires_in": 300})
        assert request.headers["Authorization"] == "Bearer admin-token"
        path = request.url.path.removeprefix("/admin/realms/biograph")
        body = json.loads(request.content) if request.content else None
        for pattern, handler in self.routes():
            match = re.fullmatch(pattern, f"{request.method} {path}")
            if match:
                return handler(request, body, *match.groups())
        return httpx2.Response(404)

    def routes(self):
        return [
            (r"GET /users", self.list_users),
            (r"POST /users", self.create_user),
            (r"GET /users/([\w-]+)", lambda r, b, i: self.found(i, lambda: self.users[i])),
            (r"PUT /users/([\w-]+)", self.update_user),
            (r"PUT /users/([\w-]+)/reset-password", self.reset_password),
            (r"GET /users/([\w-]+)/role-mappings/realm", self.mapped_roles),
            (r"POST /users/([\w-]+)/role-mappings/realm", self.add_roles),
            (r"DELETE /users/([\w-]+)/role-mappings/realm", self.remove_roles),
            (r"GET /users/([\w-]+)/role-mappings/realm/available", self.available_roles),
        ]

    @staticmethod
    def role(name: str) -> dict:
        return {"id": f"role-{name}", "name": name}

    def found(self, user_id: str, answer) -> httpx2.Response:
        if user_id not in self.users:
            return httpx2.Response(404, json={"error": "User not found"})
        result = answer()
        return httpx2.Response(200, json=result) if result is not None else httpx2.Response(204)

    def list_users(self, request, body) -> httpx2.Response:
        username = request.url.params.get("username")
        users = [user for user in self.users.values() if username in (None, user["username"])]
        return httpx2.Response(200, json=users)

    def create_user(self, request, body) -> httpx2.Response:
        if any(user["username"] == body["username"] for user in self.users.values()):
            return httpx2.Response(409, json={"errorMessage": "User exists with same username"})
        user_id = f"0b6f3f53-5c43-4a8e-9a55-0f1d1c0a{len(self.users) + 1:04d}"
        credentials = body.pop("credentials")
        self.users[user_id] = {**body, "id": user_id, "createdTimestamp": 1_766_500_000_000}
        self.credentials[user_id] = credentials[0]
        self.roles[user_id] = set()
        return httpx2.Response(201)

    def update_user(self, request, body, user_id) -> httpx2.Response:
        return self.found(user_id, lambda: self.users[user_id].update(body))

    def reset_password(self, request, body, user_id) -> httpx2.Response:
        return self.found(user_id, lambda: self.credentials.__setitem__(user_id, body))

    def mapped_roles(self, request, body, user_id) -> httpx2.Response:
        return self.found(
            user_id, lambda: [self.role(name) for name in sorted(self.roles[user_id])]
        )

    def add_roles(self, request, body, user_id) -> httpx2.Response:
        return self.found(user_id, lambda: self.roles[user_id].update(r["name"] for r in body))

    def remove_roles(self, request, body, user_id) -> httpx2.Response:
        names = {role["name"] for role in body}
        return self.found(user_id, lambda: self.roles[user_id].difference_update(names))

    def available_roles(self, request, body, user_id) -> httpx2.Response:
        realm = {"admin", "curator", "viewer", "offline_access"}
        return self.found(
            user_id, lambda: [self.role(name) for name in sorted(realm - self.roles[user_id])]
        )


@pytest.fixture
def keycloak() -> FakeKeycloak:
    return FakeKeycloak()


@pytest.fixture
def client(verifier, keycloak) -> TestClient:
    users = KeycloakUsers(
        ADMIN_URL,
        ServiceAccountAuth(TOKEN_URL, "biograph-admin", "test-secret"),
        httpx2.MockTransport(keycloak),
    )
    return TestClient(create_app(Settings(neo4j_password="unused"), verifier, users))


@pytest.fixture
def admin(make_token) -> dict[str, str]:
    return {"Authorization": f"Bearer {make_token(roles=['admin'], sub=ADMIN_ID)}"}


def test_lists_people_by_name_with_their_role_without_service_accounts(client, admin):
    response = client.get("/api/admin/users", headers=admin)
    assert response.status_code == 200
    users = response.json()
    assert [(user["first_name"], user["role"]) for user in users] == [
        ("Maya", "viewer"),
        ("Sarah", "admin"),
    ]
    assert users[0]["username"] == "viewer"
    assert users[0]["created"].startswith("2025-12-22")


@pytest.mark.parametrize("roles", [["viewer"], ["viewer", "curator"]])
def test_only_administrators_manage_users(client, make_token, roles):
    headers = {"Authorization": f"Bearer {make_token(roles=roles)}"}
    assert client.get("/api/admin/users", headers=headers).status_code == 403


def test_creates_an_account_with_its_role_and_a_temporary_password(client, admin, keycloak):
    new = {
        "username": "lucas",
        "first_name": "Lucas",
        "last_name": "Moreau",
        "email": "lucas@biograph.example",
        "role": "curator",
    }
    response = client.post("/api/admin/users", headers=admin, json=new)
    assert response.status_code == 201
    created = response.json()
    assert created["user"]["username"] == "lucas"
    assert created["user"]["role"] == "curator"
    credential = keycloak.credentials[created["user"]["id"]]
    assert credential["temporary"] is True
    assert credential["value"] == created["temporary_password"]
    assert len(created["temporary_password"]) >= 16


def test_an_existing_username_is_a_conflict(client, admin):
    new = {"username": "viewer", "first_name": "A", "last_name": "B", "email": "a@b.example"}
    assert client.post("/api/admin/users", headers=admin, json=new).status_code == 409


@pytest.mark.parametrize(
    "field, value",
    [("username", "No Spaces"), ("username", "ab"), ("email", "not-an-email"), ("role", "root")],
)
def test_invalid_accounts_are_rejected(client, admin, field, value):
    new = {"username": "lucas", "first_name": "L", "last_name": "M", "email": "l@m.example"}
    response = client.post("/api/admin/users", headers=admin, json={**new, field: value})
    assert response.status_code == 422


def test_changes_the_role_of_another_person(client, admin, keycloak):
    response = client.put(
        f"/api/admin/users/{VIEWER_ID}/role", headers=admin, json={"role": "curator"}
    )
    assert response.status_code == 200
    assert response.json()["role"] == "curator"
    assert keycloak.roles[VIEWER_ID] == {"curator"}


def test_disables_an_account(client, admin, keycloak):
    response = client.put(
        f"/api/admin/users/{VIEWER_ID}/enabled", headers=admin, json={"enabled": False}
    )
    assert response.status_code == 200
    assert response.json()["enabled"] is False
    assert keycloak.users[VIEWER_ID]["enabled"] is False


@pytest.mark.parametrize(
    "path, body", [("role", {"role": "viewer"}), ("enabled", {"enabled": False})]
)
def test_administrators_cannot_change_their_own_account(client, admin, keycloak, path, body):
    response = client.put(f"/api/admin/users/{ADMIN_ID}/{path}", headers=admin, json=body)
    assert response.status_code == 409
    assert keycloak.roles[ADMIN_ID] == {"admin"}
    assert keycloak.users[ADMIN_ID]["enabled"] is True


def test_resets_a_password_to_a_temporary_one(client, admin, keycloak):
    response = client.post(f"/api/admin/users/{VIEWER_ID}/password", headers=admin)
    assert response.status_code == 200
    password = response.json()["temporary_password"]
    assert keycloak.credentials[VIEWER_ID] == {
        "type": "password",
        "value": password,
        "temporary": True,
    }


def test_an_unknown_account_is_not_found(client, admin):
    unknown = "0b6f3f53-5c43-4a8e-9a55-0f1d1c0a9999"
    response = client.put(
        f"/api/admin/users/{unknown}/enabled", headers=admin, json={"enabled": True}
    )
    assert response.status_code == 404


def test_without_its_secret_user_administration_is_off(verifier, admin):
    settings = Settings(neo4j_password="unused", biograph_admin_client_secret=None)
    client = TestClient(create_app(settings, verifier))
    response = client.get("/api/admin/users", headers=admin)
    assert response.status_code == 503
