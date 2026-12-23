import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import {
  RouteReuseStrategy,
  provideRouter,
  withComponentInputBinding,
  withViewTransitions,
} from '@angular/router';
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
import { provideI18n } from './core/i18n';
import { provideAppIcons } from './core/icons';
import { TabReuseStrategy } from './core/workspace';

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
      // The token is attached to calls to the API and the assistant only, never to another origin.
      provide: INCLUDE_BEARER_TOKEN_INTERCEPTOR_CONFIG,
      useValue: [
        createInterceptorCondition<IncludeBearerTokenCondition>({
          urlPattern: /^\/(api|agent)(\/.*)?$/,
        }),
      ],
    },
    provideHttpClient(withInterceptors([includeBearerTokenInterceptor])),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withViewTransitions({
        skipInitialTransition: true,
        // With reduced motion, views change at once.
        onViewTransitionCreated: ({ transition }) => {
          if (document.documentElement.classList.contains('reduce-motion')) {
            transition.skipTransition();
          }
        },
      }),
    ),
    // Each tab keeps its own view: two explorer tabs are two explorers.
    { provide: RouteReuseStrategy, useClass: TabReuseStrategy },
    provideI18n(),
    provideAppIcons(),
  ],
};
