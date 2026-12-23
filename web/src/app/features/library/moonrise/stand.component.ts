import { Component, computed, inject, output } from '@angular/core';
import {
  LucideBookOpen,
  LucideBrush,
  LucideChevronLeft,
  LucideChevronRight,
  LucideImage,
  LucideLibrary,
} from '@lucide/angular';
import { scenes } from '../../../core/appearance';
import { PieceSummary } from '../../../core/models';
import { keys, sceneImage, pieceSeed } from './edition';
import { StudioStore } from './studio.store';

@Component({
  selector: 'app-stand',
  imports: [
    LucideBookOpen,
    LucideBrush,
    LucideChevronLeft,
    LucideChevronRight,
    LucideImage,
    LucideLibrary,
  ],
  templateUrl: './stand.component.html',
  styleUrl: './stand.component.scss',
})
export class StandComponent {
  readonly opened = output<PieceSummary>();
  protected readonly studio = inject(StudioStore);
  protected readonly scenes = keys(scenes);
  protected readonly image = sceneImage;
  protected readonly scene = computed(() => this.studio.design()?.scene ?? 'moon');
  // Give two pieces sharing a panorama subtly different light.
  protected readonly tone = computed(() => (pieceSeed(this.studio.active().id) % 25) - 12 + 'deg');
  protected readonly title = computed(() => {
    const title = this.studio.active().title.trim();
    const space = title.indexOf(' ');
    return space < 0 ? [title, ''] : [title.slice(0, space), title.slice(space)];
  });
  protected readonly motes = Array.from({ length: 24 }, (_, i) => ({
    x: 40 + ((i * 37.41) % 48),
    y: 6 + ((i * 25.83) % 52),
    delay: -(i * 0.817) % 7,
  }));
}
