import { ApplicationConfig, importProvidersFrom, provideBrowserGlobalErrorListeners } from '@angular/core';
import { IxModule } from '@siemens/ix-angular';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { authInterceptor } from '../core/auth/auth.interceptor';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // Registers the iX web components lazily (ADR 0025): their code is fetched when a page
    // first uses them, not bundled into the initial chunk.
    importProvidersFrom(IxModule.forRoot()),
    provideRouter(routes, withComponentInputBinding()),
    // No auth header is added here: the gateway attaches the token. The
    // interceptor only recovers from an expired session (ADR 0005).
    provideHttpClient(withFetch(), withInterceptors([authInterceptor])),
  ],
};
