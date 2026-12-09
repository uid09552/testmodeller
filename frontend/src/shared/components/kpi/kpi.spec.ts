import { axeViolations } from '../../../testing/axe';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { KpiComponent } from './kpi';

@Component({
  imports: [KpiComponent],
  template: `<tm-kpi label="Open" value="3" state="warning" /><tm-kpi label="Failed" value="1" state="alarm" /><tm-kpi label="Fine" value="0" />`,
})
class HostComponent {}

describe('KpiComponent', () => {
  it('shows a warning or alarm as an icon and hidden text too, never by colour alone', () => {
    const f = TestBed.createComponent(HostComponent);
    f.detectChanges();
    const kpis = [...f.nativeElement.querySelectorAll('tm-kpi')] as HTMLElement[];
    expect(kpis[0].querySelector('mat-icon')?.textContent?.trim()).toBe('warning');
    expect(kpis[1].querySelector('mat-icon')?.textContent?.trim()).toBe('error');
    expect(kpis[2].querySelector('mat-icon')).toBeNull();
    expect(kpis[0].querySelector('.sr-only')?.textContent).toContain('needs attention');
  });

  it('has no axe violations', async () => {
    const f = TestBed.createComponent(HostComponent);
    f.detectChanges();
    expect(await axeViolations(f.nativeElement)).toEqual([]);
  });
});
