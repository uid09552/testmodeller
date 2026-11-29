import { inject, Injectable } from '@angular/core';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { SearchDialogComponent } from './search-dialog';

/** Opens the global search; one at a time. */
@Injectable({ providedIn: 'root' })
export class SearchService {
  private readonly dialog = inject(MatDialog);
  private ref: MatDialogRef<SearchDialogComponent> | null = null;

  open(): void {
    if (this.ref) return;
    this.ref = this.dialog.open(SearchDialogComponent, {
      width: '42rem', maxWidth: '95vw', position: { top: '8vh' }, ariaLabel: 'Search', autoFocus: 'input',
    });
    this.ref.afterClosed().subscribe(() => (this.ref = null));
  }
}
