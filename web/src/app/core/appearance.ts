// Keys also form the API contract. Only local, bundled artwork is selectable.
export const cloths = {
  peacock: ['Peacock', '#0c4048'],
  claret: ['Claret', '#632537'],
  terra: ['Terra cotta', '#a6462c'],
  pine: ['Pine', '#154b3e'],
  midnight: ['Midnight', '#172841'],
  amethyst: ['Amethyst', '#413659'],
  chestnut: ['Chestnut', '#71361e'],
  slate: ['Slate', '#314456'],
};
export const foils = {
  champagne: ['Champagne', '#f8d796'],
  pewter: ['Pewter', '#edf0e4'],
  rose: ['Rose gold', '#ffbeaa'],
};
export const layouts = { classic: 'Classic', cameo: 'Cameo', folio: 'Folio' };
export const motifs = {
  lake: 'Moonlit lake',
  panorama: 'Panorama',
  colonnade: 'Colonnade',
  window: 'Rose window',
  crescent: 'Crescent',
  wildflowers: 'Wildflowers',
  ribbons: 'Ribbons',
  orbit: 'Orbit',
  sunburst: 'Sunburst',
  daisies: 'Daisies',
  hills: 'Hills',
  rosette: 'Rosette',
  valley: 'Valley',
  waltz: 'Waltz',
};
export const scenes = {
  moon: ['Moonlit lake', '#03252c'],
  paris: ['Paris in the rain', '#28131f'],
  satie: ['Evening loggia', '#341b0e'],
  bach: ['Rose window', '#022a24'],
  storm: ['Alpine mist', '#0e2539'],
};

export interface Appearance {
  cloth: keyof typeof cloths;
  motif: keyof typeof motifs;
  layout: keyof typeof layouts;
  foil: keyof typeof foils;
  scene: keyof typeof scenes;
}

export interface AppearanceChange {
  pieceId: string;
  before: Appearance | null;
  after: Appearance | null;
}
