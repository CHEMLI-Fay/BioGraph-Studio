import { HttpErrorResponse } from '@angular/common/http';

/** A message a user can act on, from an HTTP error. The API's own detail wins when it has one. */
export function describeError(error: unknown): string {
  if (!(error instanceof HttpErrorResponse)) {
    return 'Something went wrong.';
  }
  const detail = typeof error.error?.detail === 'string' ? error.error.detail : undefined;
  switch (error.status) {
    case 0:
      return 'The API cannot be reached. Check that it is running.';
    case 403:
      return detail ?? 'Your account does not have access to this page.';
    case 404:
      return detail ?? 'Not found.';
    case 503:
      return detail ?? 'A backend service is unavailable. Try again shortly.';
    case 504:
      return 'The query took too long and was stopped. Narrow it with a filter.';
    default:
      return detail ?? `The request failed (HTTP ${error.status}).`;
  }
}
