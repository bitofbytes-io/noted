import { Component, input } from '@angular/core';

/** The library's line icons share a 24px drawing grid. */
@Component({
  selector: 'svg[appLibraryIcon]',
  host: {
    viewBox: '0 0 24 24',
    width: '24',
    height: '24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  },
  template: `
    @switch (appLibraryIcon()) {
      @case ('search') {
        <svg:circle cx="10.5" cy="10.5" r="6.5" />
        <svg:path d="M15.5 15.5L21 21" />
      }
      @case ('heart') {
        <svg:path
          d="M12 20.5C5 15.5 2.8 12 2.8 8.8A5 5 0 0 1 12 6.2a5 5 0 0 1 9.2 2.6c0 3.2-2.2 6.7-9.2 11.7z"
        />
      }
      @case ('edit') {
        <svg:path
          d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3L8.5 19zM14.5 6l3.5 3.5"
        />
      }
      @case ('add') {
        <svg:path d="M12 5v14M5 12h14" />
      }
      @case ('camera') {
        <svg:path d="M3 8h4l2-3h6l2 3h4v11H3z" />
        <svg:circle cx="12" cy="13" r="3.5" />
      }
      @case ('file') {
        <svg:path d="M6 3h8l4 4v14H6zM14 3v4h4" />
      }
      @case ('next') {
        <svg:path d="M9 5l7 7-7 7" />
      }
      @case ('globe') {
        <svg:circle cx="12" cy="12" r="9" />
        <svg:path d="M3 12h18M12 3c5 5.5 5 12.5 0 18c-5-5.5-5-12.5 0-18" />
      }
    }
  `,
})
export class LibraryIconComponent {
  readonly appLibraryIcon = input.required<
    'search' | 'heart' | 'edit' | 'add' | 'globe' | 'camera' | 'file' | 'next'
  >();
}
