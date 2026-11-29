import { inject, Injectable } from '@angular/core';
import { ApiClient } from './api-client';
import { TestResult } from './api.types';

export type ResultFormat = 'junit' | 'cucumber';

/** `ImportReport` in openapi.yaml. */
export interface ImportReport {
  dryRun: boolean;
  total: number;
  matched: number;
  recorded: number;
  duplicates: number;
  unmatched: string[];
  ambiguous: string[];
}

/** Largest file the backend accepts. */
export const MAX_RESULT_FILE_BYTES = 10 * 1024 * 1024;

/** Import and history of test results (tag `TestResults` in openapi.yaml). */
@Injectable({ providedIn: 'root' })
export class TestResultsApi {
  private readonly api = inject(ApiClient);

  /** `POST /projects/{id}/test-results`: the file is the body, its name travels in Content-Disposition. */
  async import(projectId: string, format: ResultFormat, file: File, dryRun: boolean): Promise<ImportReport> {
    const contentType = format === 'junit' ? 'application/xml' : 'application/json';
    const name = file.name.replace(/["\\\r\n]/g, '');
    return this.api.post<ImportReport>(`/projects/${projectId}/test-results`, file, {
      params: { format, dryRun: String(dryRun) },
      headers: { 'Content-Type': contentType, 'Content-Disposition': `attachment; filename="${name}"` },
    });
  }

  async history(testCaseId: string, limit = 50): Promise<TestResult[]> {
    return this.api.get<TestResult[]>(`/test-cases/${testCaseId}/results`, { params: { limit } });
  }
}

/** The format a file name suggests, if any. */
export function formatFromName(name: string): ResultFormat | null {
  const n = name.toLowerCase();
  if (n.endsWith('.xml')) return 'junit';
  if (n.endsWith('.json')) return 'cucumber';
  return null;
}
