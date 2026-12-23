import { Component, computed, input } from '@angular/core';
import { cloths, foils } from '../../../core/appearance';
import { PieceSummary } from '../../../core/models';
import { composerSurname } from '../library.utils';
import { edition, illustration } from './edition';

@Component({
  selector: 'app-cover',
  template: `
    <span
      class="binding"
      [class]="style().layout"
      [style.--cloth]="cloths[style().cloth][1]"
      [style.--foil]="foils[style().foil][1]"
      aria-hidden="true"
    >
      <span class="frame">
        <span class="artist">{{ byline() }}</span>
        <img [src]="image()" alt="" loading="lazy" draggable="false" />
        <span class="lettering">
          <span class="title" [style.font-size]="size()">{{ piece().title }}</span>
          @if (piece().opus || piece().musicKey) {
            <i>{{ piece().opus || piece().musicKey }}</i>
          }
        </span>
        <span class="star">· ✦ ·</span>
      </span>
    </span>
  `,
  styleUrl: './cover.component.scss',
})
export class CoverComponent {
  readonly piece = input.required<PieceSummary>();
  protected readonly style = computed(() => edition(this.piece()));
  protected readonly byline = computed(() => composerSurname(this.piece().composer) || 'Noted');
  protected readonly image = computed(() => illustration(this.style()));
  protected readonly size = computed(
    () => Math.min(13, Math.max(7, 145 / this.piece().title.length)) + 'cqi',
  );
  protected readonly cloths = cloths;
  protected readonly foils = foils;
}
