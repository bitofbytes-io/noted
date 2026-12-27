import { ImportDraft } from './models';

export function hasDraftContent(d: ImportDraft): boolean {
  const m = d.metadata;
  return !!(
    d.pieceId ||
    d.sources?.length ||
    Object.keys(d.sourceKinds ?? {}).length ||
    d.manifest.pages.length ||
    d.imslpQuery?.trim() ||
    m.title ||
    m.composer ||
    m.notes ||
    m.sourceUrl ||
    m.listeningUrl ||
    m.favorite
  );
}

export function draftDescription(d: ImportDraft): string {
  const pages = d.manifest.pages;
  if (!pages.length)
    return d.imslpQuery && !d.metadata.sourceUrl
      ? `IMSLP search for “${d.imslpQuery}”`
      : 'No pages yet';
  const photos = pages.every((p) => d.sourceKinds?.[p.sourceId]?.startsWith('image/'));
  return `${pages.length} ${photos ? 'photo' : 'page'}${pages.length === 1 ? '' : 's'}`;
}
