import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ExplorerTreeComponent } from '../../../features/explorer/components/explorer-tree/explorer-tree';
import { ExplorerStore } from '../../../features/explorer/state/explorer.store';
import { SidenavComponent } from './sidenav';

describe('SidenavComponent', () => {
  function render() {
    TestBed.configureTestingModule({
      imports: [SidenavComponent],
      providers: [provideRouter([]), { provide: ExplorerStore, useValue: { projects: signal([]) } }],
    });
    // The project tree has its own spec; here it is an inert element.
    TestBed.overrideComponent(SidenavComponent, {
      remove: { imports: [ExplorerTreeComponent] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    const f = TestBed.createComponent(SidenavComponent);
    f.detectChanges();
    return f;
  }

  const links = (el: Element) => [...el.querySelectorAll('a[mat-list-item]')].map(a => a.textContent?.trim());

  it('groups the cross-cutting views by purpose, with Settings at the bottom', () => {
    const root: HTMLElement = render().nativeElement;
    const groups = [...root.querySelectorAll('mat-nav-list:not(.sidenav__bottom)')].map(l => ({
      label: l.getAttribute('aria-label'),
      items: links(l),
    }));
    expect(groups).toEqual([
      { label: 'Testing', items: ['Test Cases', 'Coverage', 'Traceability'] },
      { label: 'Resilience', items: ['DR Cockpit'] },
      { label: 'AI', items: ['AI Proposals'] },
    ]);
    expect(links(root.querySelector('.sidenav__bottom')!).map(t => t?.replace('settings', '').trim())).toEqual(['Settings']);
    // projects, their models, threat models and disaster recovery pages live in the tree
    expect(root.textContent).not.toContain('Threat Modeling');
  });

  it('is a labelled navigation landmark with the project tree first', () => {
    const root: HTMLElement = render().nativeElement;
    expect(root.querySelector('nav')!.getAttribute('aria-label')).toBe('Main navigation');
    expect(root.querySelector('nav')!.firstElementChild!.querySelector('tm-explorer-tree')).not.toBeNull();
  });
});
