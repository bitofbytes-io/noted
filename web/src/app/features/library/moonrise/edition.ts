import { Appearance, cloths, motifs, layouts, foils, scenes } from '../../../core/appearance';
import { PieceSummary } from '../../../core/models';
import { fold } from '../../../core/search';

export function keys<T extends object>(catalogue: T) {
  return Object.keys(catalogue) as (keyof T)[];
}

export function pieceSeed(id: string) {
  let seed = 2166136261;
  for (const ch of id) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
  return seed;
}

export function sceneImage(scene: Appearance['scene']) {
  return '/moonrise/scene-' + scene + '.webp';
}

export function illustration({ motif, scene }: Appearance) {
  return motif === 'panorama' ? sceneImage(scene) : '/moonrise/' + motif + '.svg';
}

export function sameEdition(a: Appearance, b: Appearance) {
  return (
    a.cloth === b.cloth &&
    a.motif === b.motif &&
    a.layout === b.layout &&
    a.foil === b.foil &&
    a.scene === b.scene
  );
}

// Coordinate generated cover illustrations and their panoramas. A saved
// appearance can intentionally pair any cover and scene independently.
const motifScenes: Record<Exclude<Appearance['motif'], 'panorama'>, Appearance['scene']> = {
  lake: 'moon',
  crescent: 'moon',
  colonnade: 'satie',
  hills: 'satie',
  sunburst: 'satie',
  valley: 'satie',
  window: 'bach',
  rosette: 'bach',
  wildflowers: 'satie',
  daisies: 'bach',
  orbit: 'paris',
  ribbons: 'paris',
  waltz: 'satie',
};

// Use stable piece identity, never the row number, current filter or a device seed.
// The five signature editions follow their music even across different libraries.
export function original(
  piece: Pick<PieceSummary, 'id' | 'title' | 'composer' | 'aliases' | 'opus'>,
): Appearance {
  const title = fold([piece.title, piece.aliases, piece.opus].join(' '));
  const composer = fold(piece.composer);
  if (title.includes('clair de lune'))
    return { cloth: 'peacock', motif: 'lake', layout: 'classic', foil: 'champagne', scene: 'moon' };
  if (
    title.includes('moonlight sonata') ||
    title.includes('mondscheinsonate') ||
    (composer.includes('beethoven') && title.includes('moonlight'))
  )
    return {
      cloth: 'midnight',
      motif: 'crescent',
      layout: 'classic',
      foil: 'pewter',
      scene: 'storm',
    };
  if (/gymnopedie (no )?1\b/.test(title))
    return {
      cloth: 'terra',
      motif: 'colonnade',
      layout: 'classic',
      foil: 'champagne',
      scene: 'satie',
    };
  if (composer.includes('bach') && /prelude in c major|bwv ?846/.test(title))
    return { cloth: 'pine', motif: 'window', layout: 'cameo', foil: 'champagne', scene: 'bach' };
  if (composer.includes('chopin') && /nocturne.*(e flat major|op 9 no 2)/.test(title))
    return {
      cloth: 'claret',
      motif: 'panorama',
      layout: 'folio',
      foil: 'champagne',
      scene: 'paris',
    };

  let seed = pieceSeed(piece.id);
  const pick = <T extends object>(choices: T) => {
    const options = keys(choices);
    const result = options[seed % options.length];
    seed = Math.floor(seed / options.length);
    return result;
  };
  const scene = pick(scenes);
  const motif = pick(motifs);
  const automatic: Appearance = {
    scene,
    cloth: pick(cloths),
    motif,
    layout: pick(layouts),
    foil: pick(foils),
  };
  // Use musical cues when available. Other design choices still vary by piece.
  if (/\b(waltz|valse|walzer)\b/.test(title)) automatic.motif = 'waltz';
  if (automatic.motif !== 'panorama') automatic.scene = motifScenes[automatic.motif];
  if (/\b(fugue|fuga|chorale)\b/.test(title)) automatic.scene = 'bach';
  if (/\b(storm|tempest|thunder)\b/.test(title)) automatic.scene = 'storm';
  if (/\b(moon|lune|luna|night)\b/.test(title)) automatic.scene = 'moon';
  if (/\b(rain|raindrop|pluie)\b/.test(title)) automatic.scene = 'paris';
  if (/\b(sunset|evening|soleil)\b/.test(title)) automatic.scene = 'satie';
  return automatic;
}

export function edition(piece: PieceSummary) {
  return piece.appearance ?? original(piece);
}

export function generate(current: Appearance): Appearance {
  const choose = <T extends object>(options: T, exclude?: keyof T) => {
    const choices = keys(options).filter((key) => key !== exclude);
    return choices[Math.floor(Math.random() * choices.length)];
  };
  return {
    scene: current.scene,
    cloth: choose(cloths, current.cloth),
    motif: choose(motifs, current.motif),
    layout: choose(layouts),
    foil: choose(foils),
  };
}
