import { DOCUMENT } from '@angular/common';
import { effect, inject, Injectable, signal } from '@angular/core';
import { readJson, writeJson } from '../persistence/local-store';

export type ColorScheme = 'system' | 'light' | 'dark';

const KEY = 'color-scheme';

/**
 * The colour scheme: follow the system, or force light or dark. The choice is kept per browser
 * and set as `data-color-scheme` on <html> (`styles/_theme.scss` reads it; DESIGN.md → Setup).
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly doc = inject(DOCUMENT);
  readonly scheme = signal<ColorScheme>(this.initial());

  constructor() {
    effect(() => {
      const s = this.scheme();
      const root = this.doc.documentElement;
      if (s === 'system') root.removeAttribute('data-color-scheme');
      else root.setAttribute('data-color-scheme', s);
    });
  }

  set(scheme: ColorScheme): void {
    this.scheme.set(scheme);
    writeJson(KEY, scheme);
  }

  private initial(): ColorScheme {
    const v = readJson<ColorScheme>(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  }
}
