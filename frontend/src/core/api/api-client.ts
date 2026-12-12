import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';
import { toApiError } from './api-error';

/** Base path of the API; the dev server and the gateway proxy it (frontend/proxy.conf.json). */
export const API_BASE = '/api/v1';

/** Query parameters; `undefined` values are left out. */
export type QueryParams = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  params?: QueryParams;
  headers?: Record<string, string>;
  /** Sent as `If-Match`: makes a concurrent edit a 412 instead of a lost update. */
  version?: number;
}

/** A page of a cursor-paged list (`{ items, nextCursor }` in openapi.yaml). */
export interface Page<T> {
  items: T[];
  nextCursor?: string | null;
}

/**
 * The one HTTP helper of the API clients (ADR 0035).
 *
 * Paths are relative to `API_BASE` and start with `/`. Every method resolves with the JSON body
 * and rejects with an `ApiError` (RFC 7807 problem details mapped by `toApiError`), so callers
 * never see an `HttpErrorResponse`. Clients keep their typed methods; this class only owns the
 * transport: base URL, JSON, `If-Match`, query parameters, paging and error mapping.
 */
@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);

  get<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    return this.run(this.http.get<T>(url(path), init(opts)));
  }

  /** `GET` of a text body, e.g. the Markdown handbook. */
  getText(path: string, opts: RequestOptions = {}): Promise<string> {
    return this.run(this.http.get(url(path), { ...init(opts), responseType: 'text' }));
  }

  /** `GET` of a binary body (a file download), sent with the same credentials as every call. */
  getBlob(path: string, opts: RequestOptions = {}): Promise<Blob> {
    return this.run(this.http.get(url(path), { ...init(opts), responseType: 'blob' }));
  }

  post<T>(path: string, body: unknown = {}, opts: RequestOptions = {}): Promise<T> {
    return this.run(this.http.post<T>(url(path), body, init(opts)));
  }

  put<T>(path: string, body: unknown, opts: RequestOptions = {}): Promise<T> {
    return this.run(this.http.put<T>(url(path), body, init(opts)));
  }

  patch<T>(path: string, body: unknown, opts: RequestOptions = {}): Promise<T> {
    return this.run(this.http.patch<T>(url(path), body, init(opts)));
  }

  delete<T = void>(path: string, opts: RequestOptions = {}): Promise<T> {
    return this.run(this.http.delete<T>(url(path), init(opts)));
  }

  /** Follows `nextCursor` to the last page and joins the items. */
  async allPages<T>(path: string, opts: RequestOptions & { limit?: number } = {}): Promise<T[]> {
    const { limit = 200, ...rest } = opts;
    const items: T[] = [];
    let cursor: string | null | undefined;
    do {
      const page: Page<T> = await this.get<Page<T>>(path, {
        ...rest,
        params: { ...rest.params, limit, cursor: cursor || undefined },
      });
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  }

  private async run<T>(request: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(request);
    } catch (e) {
      throw toApiError(e);
    }
  }
}

function url(path: string): string {
  return `${API_BASE}${path}`;
}

function init(opts: RequestOptions) {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.version !== undefined) headers['If-Match'] = String(opts.version);
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(opts.params ?? {})) {
    if (v !== undefined) params[k] = String(v);
  }
  return { headers, params };
}
