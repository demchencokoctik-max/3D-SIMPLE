import { BoxConfig } from '../types/boxConfig';

export interface CompartmentRect {
  index: number;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  width: number;
  depth: number;
  centerX: number;
  centerZ: number;
}

/**
 * Computes exact internal width and depth (without height) for every compartment
 * inside the box, accounting for wall thickness and all internal dividers.
 */
export function computeCompartments(config: BoxConfig): {
  innerW: number;
  innerD: number;
  compartments: CompartmentRect[];
} {
  const w = Math.max(20, config.width);
  const d = Math.max(20, config.depth);
  const wall = Math.max(0.8, Math.min(config.wallThickness, Math.min(w, d) / 3));
  const innerW = Math.max(4, w - 2 * wall);
  const innerD = Math.max(4, d - 2 * wall);

  interface RawCell {
    x0: number;
    x1: number;
    z0: number;
    z1: number;
  }

  let cells: RawCell[] = [
    {
      x0: -innerW / 2,
      x1: innerW / 2,
      z0: -innerD / 2,
      z1: innerD / 2,
    },
  ];

  for (const div of config.dividers) {
    const thick = Math.max(0.6, Math.min(div.thickness, 12));
    const perpLimit = (div.axis === 'x' ? innerW : innerD) / 2 - thick / 2 - 0.1;
    const pos = Math.max(-perpLimit, Math.min(perpLimit, div.position));

    const nextCells: RawCell[] = [];

    if (div.axis === 'x') {
      const dLeft = pos - thick / 2;
      const dRight = pos + thick / 2;
      const dBack =
        div.spanMode === 'custom' ? Math.min(div.spanStart, div.spanEnd) : -innerD / 2;
      const dFront =
        div.spanMode === 'custom' ? Math.max(div.spanStart, div.spanEnd) : innerD / 2;

      for (const cell of cells) {
        const overlapZ = Math.min(cell.z1, dFront) - Math.max(cell.z0, dBack);
        const cellD = cell.z1 - cell.z0;
        if (overlapZ > cellD * 0.5 && dLeft < cell.x1 - 0.2 && dRight > cell.x0 + 0.2) {
          if (dLeft - cell.x0 >= 0.8) {
            nextCells.push({ x0: cell.x0, x1: dLeft, z0: cell.z0, z1: cell.z1 });
          }
          if (cell.x1 - dRight >= 0.8) {
            nextCells.push({ x0: dRight, x1: cell.x1, z0: cell.z0, z1: cell.z1 });
          }
        } else {
          nextCells.push(cell);
        }
      }
    } else {
      const dBack = pos - thick / 2;
      const dFront = pos + thick / 2;
      const dLeft =
        div.spanMode === 'custom' ? Math.min(div.spanStart, div.spanEnd) : -innerW / 2;
      const dRight =
        div.spanMode === 'custom' ? Math.max(div.spanStart, div.spanEnd) : innerW / 2;

      for (const cell of cells) {
        const overlapX = Math.min(cell.x1, dRight) - Math.max(cell.x0, dLeft);
        const cellW = cell.x1 - cell.x0;
        if (overlapX > cellW * 0.5 && dBack < cell.z1 - 0.2 && dFront > cell.z0 + 0.2) {
          if (dBack - cell.z0 >= 0.8) {
            nextCells.push({ x0: cell.x0, x1: cell.x1, z0: cell.z0, z1: dBack });
          }
          if (cell.z1 - dFront >= 0.8) {
            nextCells.push({ x0: cell.x0, x1: cell.x1, z0: dFront, z1: cell.z1 });
          }
        } else {
          nextCells.push(cell);
        }
      }
    }

    cells = nextCells;
  }

  cells.sort((a, b) => {
    const czA = (a.z0 + a.z1) * 0.5;
    const czB = (b.z0 + b.z1) * 0.5;
    if (Math.abs(czA - czB) > 2) return czA - czB;
    return a.x0 - b.x0;
  });

  const compartments: CompartmentRect[] = cells.map((c, idx) => ({
    index: idx + 1,
    x0: c.x0,
    x1: c.x1,
    z0: c.z0,
    z1: c.z1,
    width: Number((c.x1 - c.x0).toFixed(1)),
    depth: Number((c.z1 - c.z0).toFixed(1)),
    centerX: (c.x0 + c.x1) * 0.5,
    centerZ: (c.z0 + c.z1) * 0.5,
  }));

  return { innerW, innerD, compartments };
}
