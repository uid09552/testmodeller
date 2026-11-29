import { Injectable, signal } from '@angular/core';

/**
 * The project the cross-project views (test cases, coverage, traceability) look at; `null` is all projects.
 * The shell sets it from what is selected in the Explorer tree, and the pages' own project select can change it.
 */
@Injectable({ providedIn: 'root' })
export class ProjectScope {
  readonly projectId = signal<string | null>(null);
}
