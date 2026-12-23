import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { MAT_ICON_DEFAULT_OPTIONS } from '@angular/material/icon';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import {
  AutoRefreshTokenService,
  INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG,
  IncludeBearerTokenCondition,
  UserActivityService,
  createInterceptorCondition,
  includeBearerTokenInterceptor,
  provideKeycloak,
  withAutoRefreshToken,
} from 'keycloak-angular';

import { routes } from './app.routes';
import { KEYCLOAK_CONFIG } from './core/config';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideKeycloak({
      config: KEYCLOAK_CONFIG,
      initOptions: {
        // Every page needs an identity: redirect to Keycloak before the app renders.
        onLoad: 'login-required',
        pkceMethod: 'S256',
        // The session-status iframe relies on third-party cookies, which browsers block.
        checkLoginIframe: false,
      },
      // Refresh tokens while the user is active; sign out after 30 idle minutes.
      features: [
        withAutoRefreshToken({ onInactivityTimeout: 'logout', sessionTimeout: 1_800_000 }),
      ],
      providers: [AutoRefreshTokenService, UserActivityService],
    }),
    {
      // The token is attached to API calls only, never to another origin.
      provide: INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG,
      useValue: [
        createInterceptorCondition<IncludeBearerTokenCondition>({ urlPattern: /^\/api(\/.*)?$/ }),
      ],
    },
    provideHttpClient(withInterceptors([includeBearerTokenInterceptor])),
    provideRouter(routes, withComponentInputBinding()),
    // Icons come from the self-hosted Material Symbols font, not a third-party CDN.
    { provide: MAT_ICON_DEFAULT_OPTIONS, useValue: { fontSet: 'material-symbols-outlined' } },
  ],
};
