import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ThemeService } from '../core/ui/theme';

/** App root — just bootstraps the router. The shell handles layout. */
@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: '<router-outlet />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  /** Applies the saved colour scheme at start-up. */
  protected readonly theme = inject(ThemeService);
}
