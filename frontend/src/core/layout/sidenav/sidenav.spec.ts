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

  const items = (root: HTMLElement) => [...root.querySelectorAll('ix-menu-item')] as HTMLElement[];

  const categories = (root: HTMLElement) =>
    [...root.querySelectorAll('ix-menu-category')].map(c => ({
      label: (c as unknown as { label: string }).label,
      items: [...c.querySelectorAll('ix-menu-item')].map(e => e.getAttribute('aria-label')),
    }));

  it('groups the cross-cutting views by purpose, with Settings at the bottom', () => {
    const root: HTMLElement = render().nativeElement;
    expect(categories(root)).toEqual([
      { label: 'Testing', items: ['Test Cases', 'Coverage', 'Traceability'] },
      { label: 'Resilience', items: ['DR Cockpit'] },
      { label: 'AI', items: ['AI Proposals'] },
    ]);
    const bottom = items(root).filter(e => e.getAttribute('slot') === 'bottom');
    expect(bottom.map(e => e.getAttribute('aria-label'))).toEqual(['Settings']);
    // projects, their models, threat models and disaster recovery pages live in the tree
    expect(root.querySelector('[aria-label="Threat Modeling"]')).toBeNull();
    expect(root.querySelector('[aria-label="Guide"]')).toBeNull();
  });

  it('sits in the application menu slot', () => {
    expect((render().nativeElement as HTMLElement).getAttribute('slot')).toBe('menu');
  });

  it('shows the project tree only while the menu is expanded, and keeps the accessible names', () => {
    const f = render();
    const root: HTMLElement = f.nativeElement;
    expect(root.querySelector('tm-explorer-tree')).not.toBeNull();

    root.querySelector('ix-menu')!.dispatchEvent(new CustomEvent('expandChange', { detail: false }));
    f.detectChanges();

    expect(root.querySelector('tm-explorer-tree')).toBeNull();
    expect(root.querySelector('ix-menu-item[aria-label="Traceability"]')).not.toBeNull();
  });
});
