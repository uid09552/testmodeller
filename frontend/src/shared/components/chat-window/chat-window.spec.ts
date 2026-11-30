import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ChatWindowComponent, ChatWindowAnchor } from './chat-window';

@Component({
  selector: 'tm-host',
  imports: [ChatWindowComponent],
  template: `<tm-chat-window icon="chat" [pending]="pending" [anchor]="anchor" [launcher]="launcher" [(open)]="isOpen" storageKey="spec-chat-window">
    <p class="projected">chat</p></tm-chat-window>`,
})
class HostComponent {
  pending = 0;
  anchor: ChatWindowAnchor = 'bottom-right';
  launcher: 'floating' | 'hidden' = 'floating';
  isOpen = signal(false);
}

describe('ChatWindowComponent', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<HostComponent>>;
  let root: HTMLElement;
  let win: ChatWindowComponent;

  const render = () => fixture.detectChanges();
  const launcher = () => root.querySelector<HTMLElement>('.ai-launcher')!;

  function setup(anchor: ChatWindowAnchor = 'bottom-right'): void {
    localStorage.clear();
    TestBed.configureTestingModule({ imports: [HostComponent] });
    fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.anchor = anchor;
    root = fixture.nativeElement as HTMLElement;
    render();
    win = fixture.debugElement.children[0].componentInstance as ChatWindowComponent;
  }

  it('starts closed, with only the launcher shown', () => {
    setup();
    expect(launcher()).toBeTruthy();
    expect(root.querySelector('.ai-window')).toBeNull();
    expect(launcher().getAttribute('aria-expanded')).toBe('false');
  });

  it('opens and closes from the launcher and the close button, showing projected content', () => {
    setup();
    launcher().click();
    render();
    expect(root.querySelector('.ai-window')!.getAttribute('aria-label')).toBe('AI assistant');
    expect(root.querySelector('.ai-window .projected')).toBeTruthy();
    expect(launcher().getAttribute('aria-expanded')).toBe('true');
    root.querySelector<HTMLElement>('[aria-label^="Close chat"]')!.click();
    render();
    expect(root.querySelector('.ai-window')).toBeNull();
  });

  it('minimises to the title bar and keeps the content alive', () => {
    setup();
    launcher().click();
    render();
    root.querySelector<HTMLElement>('[aria-label="Minimise chat"]')!.click();
    render();
    expect(root.querySelector('.ai-window--min')).toBeTruthy();
    expect(root.querySelector('.ai-window__body--hidden .projected')).toBeTruthy();
    expect(root.querySelector('[aria-label="Expand chat"]')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('counts the proposals waiting for a decision on the launcher and in the title bar', () => {
    setup();
    fixture.componentInstance.pending = 3;
    fixture.changeDetectorRef.markForCheck();
    win.toggle();
    render();
    expect(launcher().textContent).toContain('3');
    expect(root.querySelector('.ai-window__bar')!.textContent).toContain('3 to decide');
  });

  it('grows when its grip is dragged outwards (right anchor: up and left), within limits, and saves the size', () => {
    setup();
    win.toggle();
    render();
    win.startResize(new MouseEvent('mousedown', { clientX: 500, clientY: 500 }));
    win.onResizeMove(new MouseEvent('mousemove', { clientX: 450, clientY: 400 }));
    expect(win.width()).toBe(430);
    expect(win.height()).toBe(600);
    win.onResizeMove(new MouseEvent('mousemove', { clientX: -5000, clientY: 5000 }));
    expect(win.width()).toBe(720);
    expect(win.height()).toBe(260);
    win.onResizeEnd();
    expect(JSON.parse(localStorage.getItem('tm:spec-chat-window')!)).toEqual({ w: 720, h: 260 });
  });

  it('grows to the right when anchored bottom-left', () => {
    setup('bottom-left');
    win.toggle();
    render();
    expect(root.querySelector('.ai-window--left')).toBeTruthy();
    win.startResize(new MouseEvent('mousedown', { clientX: 500, clientY: 500 }));
    win.onResizeMove(new MouseEvent('mousemove', { clientX: 550, clientY: 400 }));
    expect(win.width()).toBe(430);
    expect(win.height()).toBe(600);
  });

  it('restores a saved size, clamped to its limits', () => {
    localStorage.setItem('tm:spec-chat-window', JSON.stringify({ w: 9999, h: 10 }));
    TestBed.configureTestingModule({ imports: [HostComponent] });
    fixture = TestBed.createComponent(HostComponent);
    render();
    win = fixture.debugElement.children[0].componentInstance as ChatWindowComponent;
    expect(win.width()).toBe(720);
    expect(win.height()).toBe(260);
  });

  it('with a hidden launcher it shows no button and opens from the page through the two-way open', () => {
    localStorage.clear();
    TestBed.configureTestingModule({ imports: [HostComponent] });
    fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.launcher = 'hidden';
    root = fixture.nativeElement as HTMLElement;
    render();
    expect(root.querySelector('.ai-launcher')).toBeNull();
    fixture.componentInstance.isOpen.set(true);
    render();
    expect(root.querySelector('.ai-window')).not.toBeNull();
  });
});
