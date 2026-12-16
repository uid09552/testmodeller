import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { StatusPillComponent } from '../status-pill/status-pill';

/**
 * The AI assistant button. It is always the last (rightmost) action of a page's header or toolbar, so a person finds
 * it in the same place on every view (DESIGN.md). It only reports the press; the page owns the assistant.
 * The waiting proposals are in its name and in a pill, so the count is never colour alone.
 */
@Component({
  selector: 'tm-ai-button',
  imports: [MatButtonModule, MatIconModule, StatusPillComponent],
  template: `
    <button matButton="tonal" type="button" [attr.aria-expanded]="open()"
            [attr.aria-label]="pending() ? 'AI assistant, ' + pending() + ' proposals to decide' : waiting() ? 'AI assistant, proposals to decide' : 'AI assistant'"
            [title]="open() ? 'Close the AI assistant' : 'Open the AI assistant'" (click)="pressed.emit()">
      <mat-icon aria-hidden="true">auto_awesome</mat-icon>AI
      @if (pending(); as n) { <tm-pill variant="information" aria-hidden="true">{{ n }}</tm-pill> }
      @else if (waiting()) { <tm-pill variant="information" aria-hidden="true">to decide</tm-pill> }
    </button>
  `,
  styles: `:host { display: inline-flex; }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiButtonComponent {
  /** Whether the assistant is open. */
  readonly open = input(false);
  /** Proposals waiting for a decision. */
  readonly pending = input(0);
  /** Proposals wait, but their number is not known. */
  readonly waiting = input(false);
  readonly pressed = output<void>();
}
