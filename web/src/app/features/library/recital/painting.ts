export const STROKES = 24;
const SIZE = 240,
  TAU = 6.2832,
  palettes = [
    ['#f3ead9', '#d8352a', '#1d3f8f', '#f2b01e', '#171717', '#7fa9c4'],
    ['#ece6da', '#0f5b57', '#e07a3f', '#f4c95d', '#23304a', '#d9a5a0'],
    ['#f1efe8', '#24408e', '#e4572e', '#8fb8a8', '#111827', '#f0c94b'],
    ['#efe4d4', '#7b2d43', '#d98e73', '#2f4b3c', '#e6b655', '#334a7d'],
    ['#f4f1ea', '#111111', '#c9301f', '#b7b2a6', '#4a6fa5', '#e9d8a6'],
    ['#e9e4ee', '#3b2a6d', '#e2603f', '#f3b74f', '#2a8c82', '#c7b8e0'],
    ['#eef0ea', '#1c4a35', '#a9c25d', '#e88b2d', '#22313f', '#dcd0b0'],
    ['#f5e9e2', '#b3264a', '#f08a5d', '#26547c', '#ffd166', '#1b1b2a'],
  ];

export function progress(count: number) {
  const index = Math.max(0, Math.ceil(count / STROKES) - 1);
  return { index, strokes: count - index * STROKES };
}
function hash(id: string) {
  let h = 7;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}
interface Stroke {
  path: string;
  color: string;
  bounds: [number, number, number, number, number?];
  width?: number;
}
// Generation order is part of saved artwork. Never seed from mutable metadata.
export function painting(id: string, index = 0) {
  let h = hash(id + (index || ''));
  const random = (a = 1, b = 0) => (
      (h = (h * 1664525 + 1013904223) >>> 0),
      b + ((a - b) * h) / 4294967296
    ),
    integer = (n: number) => random(n) | 0,
    palette = palettes[integer(8)],
    style = integer(7),
    S = SIZE,
    strokes: Stroke[] = [],
    add = (path: string, color: string, bounds: Stroke['bounds'], width?: number) =>
      strokes.push({ path, color, bounds, width }),
    circle = (x: number, y: number, r: number) =>
      `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`,
    color = () => palette[1 + integer(5)];
  let last: string | undefined;
  const differentColor = () => {
    let c;
    do c = color();
    while (c === last);
    return (last = c);
  };
  /* Stripes */ if (style === 0) {
    const H = Array.from({ length: STROKES }, () => random(3, 0.35)),
      t = H.reduce((a, b) => a + b);
    let y = 0,
      v = random() < 0.5;
    H.forEach((a) => {
      const w = (a / t) * S;
      add(
        v ? `M${y} 0h${w + 0.4}v${S}h${-w - 0.4}z` : `M0 ${y}h${S}v${w + 0.4}h${-S}z`,
        differentColor(),
        v ? [y, 0, w + 0.4, S, 1] : [0, y, S, w + 0.4],
      );
      y += w;
    });
  } else /* Quarter circles */ if (style === 1) {
    for (let t = 0; t < 4; t++) {
      const X = (t % 2) * 120,
        Y = (t >> 1) * 120,
        k = integer(4),
        cx = X + (k % 2) * 120,
        cy = Y + (k >> 1) * 120,
        sx = k % 2 ? -1 : 1,
        sy = k >> 1 ? -1 : 1;
      for (let i = 0; i < 6; i++) {
        const r = i ? 120 * (1 - i / 6) : 0;
        add(
          i
            ? `M${cx} ${cy}h${sx * r}A${r} ${r} 0 0 ${sx * sy > 0 ? 1 : 0} ${cx} ${cy + sy * r}z`
            : `M${X} ${Y}h120v120h-120z`,
          differentColor(),
          [X, Y, 120, 120],
        );
      }
    }
  } else /* Wobbly grid */ if (style === 2) {
    const o = [];
    for (let i = 0; i < STROKES; i++) o.push(i);
    for (let i = o.length - 1; i > 0; i--) {
      const j = integer(i + 1);
      [o[i], o[j]] = [o[j], o[i]];
    }
    o.forEach((i) => {
      const w = S / 4,
        H = S / 6,
        X = (i % 4) * w,
        Y = (i >> 2) * H,
        j = () => random(3, -3);
      add(
        `M${X + j()} ${Y + j()}L${X + w + j()} ${Y + j()}L${X + w + j()} ${Y + H + j()}L${X + j()} ${Y + H + j()}z`,
        differentColor(),
        [X - 4, Y - 4, w + 8, H + 8],
      );
    });
  } else /* Circles and bars */ if (style === 3) {
    for (let i = 0; i < STROKES; i++) {
      const r = i < 3 ? random(78, 48) : i < 10 ? random(36, 18) : random(15, 5),
        x = random(S - 10, 10),
        y = random(S - 10, 10);
      if (i % 5 === 4) {
        const a = random(TAU),
          l = random(120, 60),
          dx = Number((Math.cos(a) * l).toFixed(8)),
          dy = Number((Math.sin(a) * l).toFixed(8));
        add(`M${x - dx} ${y - dy}L${x + dx} ${y + dy}`, color(), [0, 0, S, S], random(7, 2));
      } else add(circle(x, y, r), differentColor(), [x - r, y - r, 2 * r, 2 * r]);
    }
  } else /* Brush strokes */ if (style === 4) {
    for (let i = 0; i < STROKES; i++) {
      const w = random(34, i < 10 ? 17 : 7),
        y = i < 10 ? i * 24 + 12 : random(S),
        v = random(26, -26);
      add(
        `M${random(30, -20)} ${y}C${S * 0.3} ${y + v} ${S * 0.65} ${y - v} ${i < 10 ? S + 20 : random(S, 120)} ${y + random(16, -16)}`,
        differentColor(),
        [0, 0, S, S],
        w,
      );
    }
  } else /* Leaf cutouts */ if (style === 5) {
    for (let i = 0; i < 6; i++) {
      const X = (i % 2) * 120,
        Y = (i >> 1) * 80;
      add(`M${X} ${Y}h120v80h-120z`, differentColor(), [X, Y, 120, 80]);
    }
    for (let i = 0; i < 18; i++) {
      const j = i % 6,
        cx = (j % 2) * 120 + random(92, 28),
        cy = (j >> 1) * 80 + random(58, 22),
        a = random(TAU),
        l = random(36, 18),
        w = l * random(0.6, 0.3),
        q = (u: number, v: number) =>
          `${(cx + u * Math.cos(a) - v * Math.sin(a)).toFixed(1)} ${(cy + u * Math.sin(a) + v * Math.cos(a)).toFixed(1)}`;
      add(
        `M${q(-l, 0)}C${q(-l * 0.3, -w * 1.5)} ${q(l * 0.5, -w)} ${q(l, 0)}C${q(l * 0.4, w * 0.5)} ${q(-l * 0.2, w * 1.5)} ${q(-l, 0)}z`,
        i < 9 ? palette[0] : color(),
        [cx - l - 4, cy - l - 4, 2 * l + 8, 2 * l + 8],
      );
    }
  } else
    /* Triangles */ for (let i = 0; i < STROKES; i++) {
      const j = i >> 1,
        w = S / 3,
        H = S / 4,
        X = (j % 3) * w,
        Y = ((j / 3) | 0) * H,
        f = (j * 7 + hash(id)) % 3 === 0;
      add(
        f
          ? i % 2
            ? `M${X} ${Y}h${w}v${H}z`
            : `M${X} ${Y}v${H}h${w}z`
          : i % 2
            ? `M${X + w} ${Y}v${H}h${-w}z`
            : `M${X} ${Y}h${w}l${-w} ${H}z`,
        differentColor(),
        [X, Y, w, H],
      );
    }
  return { paper: palette[0], style, strokes };
}
