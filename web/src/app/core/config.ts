/** Identity provider as the browser reaches it. Matches the biograph-web client of the realm. */
export const KEYCLOAK_CONFIG = {
  url: 'http://localhost:8080',
  realm: 'biograph',
  clientId: 'biograph-web',
};

/**
 * The API is served from the same origin as the application: the dev server proxies this
 * prefix in development and nginx in the container, so the API needs no CORS policy.
 */
export const API_PREFIX = '/api';
