/** The library page that owns the search, the rows and the dialogs. */
export function libraryElement(from: HTMLElement): HTMLElement {
  const root = from.closest('.library-page');
  return root instanceof HTMLElement ? root : from;
}

/** The rows that open a piece, in display order. */
export function libraryPieceRows(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('.results .piece-row .open-piece')];
}

export function librarySearchInput(root: ParentNode): HTMLInputElement | null {
  return root.querySelector<HTMLInputElement>('.search input');
}

/** Similar matches shown when the search itself has no row to open. */
export function librarySuggestionButtons(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('.suggestions .suggestion')];
}

export interface ListPosition {
  top: number;
  id?: string;
  offset?: number;
}

// Rows wrap differently in Split View. Keep the first fully visible title in
// place, even when the masthead, drafts or Recent change height above it.
export function listPosition(list: HTMLElement): ListPosition {
  const top = list.scrollTop;
  const rows = list.getElementsByClassName('piece-row') as HTMLCollectionOf<HTMLElement>;
  if (!top || !rows.length || top < rows[0].offsetTop) return { top };
  let low = 0,
    high = rows.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (rows[mid].offsetTop < top) low = mid + 1;
    else high = mid;
  }
  const row = rows[low];
  return { top, id: row.dataset['row'], offset: row.offsetTop - top };
}

export function restorePosition(list: HTMLElement, position: ListPosition) {
  const row =
    position.id && list.querySelector<HTMLElement>('[data-row="' + CSS.escape(position.id) + '"]');
  list.scrollTop = row ? row.offsetTop - (position.offset ?? 0) : position.top;
}
