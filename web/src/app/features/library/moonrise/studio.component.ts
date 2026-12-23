import { Component, computed, inject, linkedSignal } from '@angular/core';
import {
  LucideArrowUpRight,
  LucideCheck,
  LucideChevronRight,
  LucideRedo2,
  LucideRotateCcw,
  LucideShuffle,
  LucideUndo2,
} from '@lucide/angular';
import { Appearance, cloths, foils, layouts, motifs, scenes } from '../../../core/appearance';
import { CoverComponent } from './cover.component';
import { illustration, keys, original, sceneImage } from './edition';
import { StudioStore } from './studio.store';

@Component({
  selector: 'app-studio',
  templateUrl: './studio.component.html',
  styleUrl: './studio.component.scss',
  imports: [
    CoverComponent,
    LucideArrowUpRight,
    LucideCheck,
    LucideChevronRight,
    LucideRedo2,
    LucideRotateCcw,
    LucideShuffle,
    LucideUndo2,
  ],
})
export class StudioComponent {
  protected readonly studio = inject(StudioStore);
  protected readonly cloths = cloths;
  protected readonly foils = foils;
  protected readonly layouts = layouts;
  protected readonly motifs = motifs;
  protected readonly scenes = scenes;
  protected readonly keys = keys;
  protected readonly image = sceneImage;
  protected readonly defaults = computed(() => original(this.studio.active()));
  protected readonly page = linkedSignal(() =>
    Math.floor(keys(motifs).indexOf(this.studio.design()!.motif) / 5),
  );
  protected readonly options = computed(() =>
    keys(motifs).slice(this.page() * 5, this.page() * 5 + 5),
  );

  protected nextPage() {
    this.page.update((n) => (n + 1) % Math.ceil(keys(motifs).length / 5));
  }
  protected thumbnail(motif: Appearance['motif']) {
    return illustration({ ...this.studio.design()!, motif });
  }
  protected panorama() {
    this.studio.edit({ motif: 'panorama' });
    this.studio.show('studio');
  }
}
