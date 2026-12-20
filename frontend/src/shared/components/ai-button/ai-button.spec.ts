import { TestBed } from '@angular/core/testing';
import { axeViolations } from '../../../testing/axe';
import { AiButtonComponent } from './ai-button';

function mount(inputs: Record<string, unknown>) {
  const f = TestBed.createComponent(AiButtonComponent);
  for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
  f.detectChanges();
  return { f, root: f.nativeElement as HTMLElement, button: (f.nativeElement as HTMLElement).querySelector('button')! };
}

describe('AiButtonComponent', () => {
  it('is named AI assistant, with the waiting proposals in the name and as text', async () => {
    expect(mount({}).button.getAttribute('aria-label')).toBe('AI assistant');
    const n = mount({ pending: 3 });
    expect(n.button.getAttribute('aria-label')).toBe('AI assistant, 3 proposals to decide');
    expect(n.root.textContent).toContain('3');
    const w = mount({ waiting: true });
    expect(w.button.getAttribute('aria-label')).toContain('proposals to decide');
    expect(w.root.textContent).toContain('to decide');
  });

  it('reports the press, shows its state and has no accessibility violations', async () => {
    const { f, root, button } = mount({ open: true });
    let pressed = 0;
    f.componentInstance.pressed.subscribe(() => pressed++);
    button.click();
    expect(pressed).toBe(1);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(await axeViolations(root)).toEqual([]);
  });
});
