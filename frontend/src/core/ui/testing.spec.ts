import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { fv } from './form-events';
import { optionsOf, pickOption, typeInto } from './testing';

@Component({
  selector: 'tm-probe',
  imports: [MatFormFieldModule, MatInputModule, MatSelectModule],
  template: `
    <mat-form-field><mat-label>Name</mat-label>
      <input matInput [value]="name()" (input)="name.set(fv.str($event))"></mat-form-field>
    <mat-form-field><mat-label>Kind</mat-label>
      <mat-select [value]="fv.sel(kind())" (selectionChange)="kind.set(fv.nul($event))">
        <mat-option [value]="fv.none">None</mat-option>
        <mat-option value="a">Alpha</mat-option><mat-option value="b">Beta</mat-option>
      </mat-select></mat-form-field>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class Probe {
  readonly fv = fv;
  readonly name = signal('');
  readonly kind = signal<string | null>(null);
}

describe('material test helpers', () => {
  it('types into a field and picks a select option', async () => {
    const f = TestBed.createComponent(Probe);
    f.detectChanges();
    typeInto(f.nativeElement, 'Name', 'Ada');
    expect(f.componentInstance.name()).toBe('Ada');
    expect(await optionsOf(f, 'Kind')).toEqual(['None', 'Alpha', 'Beta']);
    await pickOption(f, 'Kind', 'Beta');
    expect(f.componentInstance.kind()).toBe('b');
  });
});
