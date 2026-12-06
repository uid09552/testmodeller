import type { Theme } from 'ag-grid-community';

/**
 * The AG Grid theme of every grid (DESIGN.md → Tables): Quartz, coloured by the Material system
 * tokens so both colour schemes work. Pass the lazily imported `ag-grid-community` module.
 */
export function gridTheme(ag: typeof import('ag-grid-community')): Theme {
  return ag.themeQuartz.withParams({
    backgroundColor: 'var(--mat-sys-surface-container-low)',
    foregroundColor: 'var(--mat-sys-on-surface)',
    accentColor: 'var(--mat-sys-primary)',
    borderColor: 'var(--mat-sys-outline-variant)',
    headerBackgroundColor: 'var(--mat-sys-surface-container)',
    headerTextColor: 'var(--mat-sys-on-surface)',
    oddRowBackgroundColor: 'var(--mat-sys-surface-container-low)',
    rowHoverColor: 'var(--tm-hover)',
    selectedRowBackgroundColor: 'var(--mat-sys-secondary-container)',
    fontFamily: 'inherit',
    browserColorScheme: 'inherit',
  });
}
