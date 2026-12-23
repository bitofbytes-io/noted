import { Component, computed, inject, output } from '@angular/core';
import {
  LucideBookOpen,
  LucideBrush,
  LucideChevronLeft,
  LucideChevronRight,
  LucideLibrary,
} from '@lucide/angular';
import { PieceSummary } from '../../../core/models';
import { illustration } from './edition';
import { StudioStore } from './studio.store';

@Component({
  selector: 'app-stand',
  imports: [LucideBookOpen, LucideBrush, LucideChevronLeft, LucideChevronRight, LucideLibrary],
  templateUrl: './stand.component.html',
  styleUrl: './stand.component.scss',
})
export class StandComponent {
  readonly opened = output<PieceSummary>();
  protected readonly studio = inject(StudioStore);
  protected readonly image = computed(() => illustration(this.studio.design()!));
  protected readonly title = computed(() => {
    const title = this.studio.active().title.trim();
    const space = title.indexOf(' ');
    return space < 0 ? [title, ''] : [title.slice(0, space), title.slice(space)];
  });
}
