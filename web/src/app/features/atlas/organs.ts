export type Vec = [number, number, number];

/** A simple solid of the stylised body, in metres, the feet at y = 0 and the face towards +z. */
export type Part =
  | { shape: 'sphere'; at: Vec; radius: number; scale?: Vec; rotate?: Vec }
  | { shape: 'capsule'; at: Vec; radius: number; length: number; scale?: Vec; rotate?: Vec }
  | { shape: 'cylinder'; at: Vec; radius: number; length: number; rotate?: Vec }
  | { shape: 'tube'; points: Vec[]; radius: number };

export interface Organ {
  /** Translation key under atlas.organs. */
  key: string;
  /** Identifier of the Anatomy entity in Hetionet (Uberon). */
  id: string;
  color: string;
  parts: Part[];
}

/** The same part on both sides of the body. */
function pair(part: Part): Part[] {
  if (part.shape === 'tube') {
    return [part, { ...part, points: part.points.map(([x, y, z]): Vec => [-x, y, z]) }];
  }
  const [x, y, z] = part.at;
  const [rx, ry, rz] = part.rotate ?? [0, 0, 0];
  return [part, { ...part, at: [-x, y, z], rotate: [rx, -ry, -rz] }];
}

/** The surface of the body, drawn translucent so the organs show through. */
export const SKIN: Organ = {
  key: 'skin',
  id: 'UBERON:0002097',
  color: '#a5b4fc',
  parts: [
    { shape: 'sphere', at: [0, 1.665, 0], radius: 0.105, scale: [0.92, 1.12, 1] },
    { shape: 'cylinder', at: [0, 1.52, 0], radius: 0.048, length: 0.12 },
    { shape: 'capsule', at: [0, 1.16, 0], radius: 0.165, length: 0.44, scale: [1.12, 1, 0.66] },
    { shape: 'sphere', at: [0, 0.86, 0], radius: 0.16, scale: [1.12, 0.72, 0.7] },
    ...pair({
      shape: 'capsule',
      at: [0.245, 1.16, 0],
      radius: 0.042,
      length: 0.56,
      rotate: [0, 0, 0.1],
    }),
    ...pair({ shape: 'capsule', at: [0.095, 0.43, 0], radius: 0.062, length: 0.7 }),
  ],
};

/**
 * Organs of Hetionet's anatomy that a stylised body can place, from head to legs. Hetionet has
 * no stomach, colon or spleen of its own: the digestive tract is its "digestive system".
 */
export const ORGANS: Organ[] = [
  {
    key: 'brain',
    id: 'UBERON:0000955',
    color: '#f4a6b8',
    parts: [{ shape: 'sphere', at: [0, 1.69, -0.005], radius: 0.082, scale: [1, 0.82, 1.18] }],
  },
  {
    key: 'pituitaryGland',
    id: 'UBERON:0000007',
    color: '#a78bfa',
    parts: [{ shape: 'sphere', at: [0, 1.625, 0.015], radius: 0.013 }],
  },
  {
    key: 'eye',
    id: 'UBERON:0000970',
    color: '#60a5fa',
    parts: pair({ shape: 'sphere', at: [0.036, 1.662, 0.088], radius: 0.017 }),
  },
  {
    key: 'thyroidGland',
    id: 'UBERON:0002046',
    color: '#d946ef',
    parts: pair({
      shape: 'sphere',
      at: [0.019, 1.488, 0.036],
      radius: 0.02,
      scale: [0.8, 1.3, 0.6],
    }),
  },
  {
    key: 'trachea',
    id: 'UBERON:0003126',
    color: '#94a3b8',
    parts: [{ shape: 'cylinder', at: [0, 1.43, 0.025], radius: 0.011, length: 0.16 }],
  },
  {
    key: 'lymphNode',
    id: 'UBERON:0000029',
    color: '#10b981',
    parts: [
      ...pair({ shape: 'sphere', at: [0.05, 1.47, 0.02], radius: 0.013 }),
      ...pair({ shape: 'sphere', at: [0.17, 1.36, 0], radius: 0.014 }),
      ...pair({ shape: 'sphere', at: [0.085, 0.82, 0.07], radius: 0.013 }),
    ],
  },
  {
    key: 'lung',
    id: 'UBERON:0002048',
    color: '#fda4af',
    parts: pair({
      shape: 'sphere',
      at: [0.085, 1.29, -0.005],
      radius: 0.095,
      scale: [0.72, 1.38, 0.8],
    }),
  },
  {
    key: 'heart',
    id: 'UBERON:0000948',
    color: '#e11d48',
    parts: [
      {
        shape: 'sphere',
        at: [0.022, 1.235, 0.055],
        radius: 0.05,
        scale: [0.9, 1.08, 0.85],
        rotate: [0, 0, -0.45],
      },
    ],
  },
  {
    key: 'liver',
    id: 'UBERON:0002107',
    color: '#a1442b',
    parts: [
      {
        shape: 'sphere',
        at: [-0.055, 1.075, 0.03],
        radius: 0.1,
        scale: [1.2, 0.55, 0.72],
        rotate: [0, 0, 0.18],
      },
    ],
  },
  {
    key: 'gallBladder',
    id: 'UBERON:0002110',
    color: '#84cc16',
    parts: [
      { shape: 'sphere', at: [-0.035, 1.035, 0.085], radius: 0.017, scale: [0.8, 1.35, 0.8] },
    ],
  },
  {
    key: 'digestiveSystem',
    id: 'UBERON:0001007',
    color: '#fb923c',
    parts: [
      {
        shape: 'sphere',
        at: [0.085, 1.06, 0.045],
        radius: 0.055,
        scale: [1.05, 0.8, 0.75],
        rotate: [0, 0, -0.5],
      },
      {
        shape: 'tube',
        radius: 0.018,
        points: [
          [0.05, 0.99, 0.06],
          [-0.07, 0.97, 0.07],
          [-0.09, 0.92, 0.07],
          [0.08, 0.92, 0.07],
          [0.09, 0.87, 0.07],
          [-0.08, 0.87, 0.07],
          [-0.07, 0.83, 0.06],
          [0.05, 0.82, 0.06],
          [0, 0.79, 0.05],
        ],
      },
    ],
  },
  {
    key: 'pancreas',
    id: 'UBERON:0001264',
    color: '#fcd34d',
    parts: [
      { shape: 'capsule', at: [0.04, 1.005, 0], radius: 0.016, length: 0.11, rotate: [0, 0, 1.45] },
    ],
  },
  {
    key: 'adrenalGland',
    id: 'UBERON:0002369',
    color: '#f59e0b',
    parts: pair({
      shape: 'sphere',
      at: [0.072, 1.06, -0.055],
      radius: 0.014,
      scale: [1.2, 0.8, 0.8],
    }),
  },
  {
    key: 'kidney',
    id: 'UBERON:0002113',
    color: '#be123c',
    parts: pair({
      shape: 'sphere',
      at: [0.075, 1, -0.06],
      radius: 0.034,
      scale: [0.72, 1.25, 0.62],
    }),
  },
  {
    key: 'spinalCord',
    id: 'UBERON:0002240',
    color: '#eab308',
    parts: [{ shape: 'cylinder', at: [0, 1.2, -0.09], radius: 0.011, length: 0.66 }],
  },
  {
    key: 'boneMarrow',
    id: 'UBERON:0002371',
    color: '#a8a29e',
    parts: [
      ...pair({ shape: 'cylinder', at: [0.097, 0.6, 0], radius: 0.02, length: 0.36 }),
      ...pair({
        shape: 'cylinder',
        at: [0.236, 1.3, 0],
        radius: 0.016,
        length: 0.24,
        rotate: [0, 0, 0.1],
      }),
    ],
  },
  SKIN,
];
