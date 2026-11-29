import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { fv } from '../../../core/ui/form-events';
import { PageHeaderComponent } from '../../../shared/components/page-header/page-header';

@Component({
  selector: 'tm-profile-page',
  imports: [MatButtonModule, MatCardModule, MatFormFieldModule, MatInputModule, PageHeaderComponent],
  templateUrl: './profile-page.html',
  styleUrl: './profile-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfilePageComponent {
  protected readonly fv = fv;
  readonly name  = signal('Max');
  readonly email = signal('max.rgbg@gmail.com');
  readonly role  = signal('Test Engineer');
  readonly saved = signal(false);

  readonly initials = computed(() =>
    this.name().trim().split(/\s+/).map(p => p[0] ?? '').join('').slice(0, 2).toUpperCase() || 'U',
  );

  save(): void {
    // TODO: PUT /me once authentication is wired up.
    this.saved.set(true);
    setTimeout(() => this.saved.set(false), 2000);
  }
}
