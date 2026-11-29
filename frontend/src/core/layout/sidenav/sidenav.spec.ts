import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ExplorerTreeComponent } from '../../../features/explorer/components/explorer-tree/explorer-tree';
import { SidenavComponent } from './sidenav';

describe('SidenavComponent', () => {
  function render(): HTMLElement {
    TestBed.configureTestingModule({ imports: [SidenavComponent] });
    // The tree has its own spec; here it is an inert element.
    TestBed.overrideComponent(SidenavComponent, {
      remove: { imports: [ExplorerTreeComponent] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    const f = TestBed.createComponent(SidenavComponent);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  it('is the Explorer: a labelled navigation landmark holding only the project tree', () => {
    const root = render();
    const nav = root.querySelector('nav')!;
    expect(nav.getAttribute('aria-label')).toBe('Explorer');
    expect([...nav.children].map(c => c.tagName.toLowerCase())).toEqual(['tm-explorer-tree']);
  });
});
