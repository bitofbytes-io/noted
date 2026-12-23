import { Component, inject } from '@angular/core';
import { LucideRedo2, LucideRotateCcw, LucideShuffle, LucideUndo2 } from '@lucide/angular';
import { CoverComponent } from './cover.component';
import { StudioStore } from './studio.store';

@Component({
  selector: 'app-studio',
  templateUrl: './studio.component.html',
  styleUrl: './studio.component.scss',
  imports: [CoverComponent, LucideRedo2, LucideRotateCcw, LucideShuffle, LucideUndo2],
})
export class StudioComponent {
  protected readonly studio = inject(StudioStore);
}
