import { ChangeDetectionStrategy, Component, HostListener, computed, input, signal, model } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { StatusPillComponent } from '../status-pill/status-pill';
import { readJson, writeJson } from '../../../core/persistence/local-store';

export type ChatWindowAnchor = 'bottom-right' | 'bottom-left';

function clamp(v: number, [min, max]: readonly [number, number]): number {
  return Math.min(Math.max(v, min), max);
}

/**
 * The shared shell of the AI assistant windows (model editor, threat model
 * workspace): a launcher button and a floating, resizable, minimisable window
 * around projected chat content (docs/specification/06-ui.md).
 *
 * The chat itself and its transcript stay with the feature, so closing the
 * window keeps the conversation; the content is kept while minimised so a
 * draft is not lost.
 */
@Component({
  selector: 'tm-chat-window',
  imports: [MatButtonModule, MatIconModule, StatusPillComponent],
  templateUrl: './chat-window.html',
  styleUrl: './chat-window.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatWindowComponent {
  /** Icon for the launcher and title bar (a Material Symbols icon name). */
  readonly icon = input.required<string>();
  /** Proposals waiting for a decision; shown on the launcher and in the title bar. */
  readonly pending = input(0);
  /** Local-storage key of the saved size. */
  readonly storageKey = input.required<string>();
  /** `bottom-right` floats in its container; `bottom-left` floats over the page, right of the nav bar. */
  readonly anchor = input<ChatWindowAnchor>('bottom-right');
  readonly widthRange = input<readonly [number, number]>([300, 720]);
  readonly heightRange = input<readonly [number, number]>([260, 900]);
  readonly initialWidth = input(380);
  readonly initialHeight = input(500);

  /** Whether the window is open; two-way, so a page can open it from its own button (`launcher="hidden"`). */
  readonly open = model(false);
  /** `floating` shows the launcher button on the page; `hidden` leaves the opening to the page. */
  readonly launcher = input<'floating' | 'hidden'>('floating');
  readonly minimised = signal(false);
  private readonly sized = signal<{ w: number; h: number } | null>(null);
  readonly width = computed(() => clamp(this.sized()?.w ?? this.saved()?.w ?? this.initialWidth(), this.widthRange()));
  readonly height = computed(() => clamp(this.sized()?.h ?? this.saved()?.h ?? this.initialHeight(), this.heightRange()));
  private readonly saved = computed(() => readJson<{ w: number; h: number }>(this.storageKey()));

  private resizing: { x: number; y: number; w: number; h: number } | null = null;

  toggle(): void {
    this.open.update(v => !v);
    this.minimised.set(false);
  }

  /** The grip is the corner away from the anchor, so dragging it outwards enlarges the window. */
  startResize(e: MouseEvent): void {
    e.preventDefault();
    this.resizing = { x: e.clientX, y: e.clientY, w: this.width(), h: this.height() };
  }

  @HostListener('document:mousemove', ['$event'])
  onResizeMove(e: MouseEvent): void {
    const r = this.resizing;
    if (!r) return;
    e.preventDefault();
    const dx = e.clientX - r.x;
    this.sized.set({
      w: clamp(this.anchor() === 'bottom-right' ? r.w - dx : r.w + dx, this.widthRange()),
      h: clamp(r.h - (e.clientY - r.y), this.heightRange()),
    });
  }

  @HostListener('document:mouseup')
  onResizeEnd(): void {
    if (!this.resizing) return;
    this.resizing = null;
    writeJson(this.storageKey(), { w: this.width(), h: this.height() });
  }
}
