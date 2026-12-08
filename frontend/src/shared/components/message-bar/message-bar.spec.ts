import { axeViolations } from '../../../testing/axe';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MessageBarComponent } from './message-bar';

@Component({
  imports: [MessageBarComponent],
  template: `<tm-message-bar type="danger" [retryable]="true" (retry)="tries = tries + 1">Could not load.</tm-message-bar>`,
})
class HostComponent { tries = 0; }

describe('MessageBarComponent', () => {
  it('offers Try again for an error a second attempt can fix', () => {
    const f = TestBed.createComponent(HostComponent);
    f.detectChanges();
    const button = [...f.nativeElement.querySelectorAll('button')].find((b: HTMLElement) => b.textContent?.includes('Try again')) as HTMLElement;
    button.click();
    expect(f.componentInstance.tries).toBe(1);
    expect(f.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('has no axe violations', async () => {
    const f = TestBed.createComponent(HostComponent);
    f.detectChanges();
    expect(await axeViolations(f.nativeElement)).toEqual([]);
  });
});
