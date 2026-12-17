import * as THREE from 'three';
import { ADDITION, Brush, Evaluator, SUBTRACTION, computeMeshVolume } from 'three-bvh-csg';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BoxConfig,
  BoxSurface,
  DecorationItem,
  DividerItem,
  HoleItem,
  MeshStats,
} from '../types/boxConfig';
import { getBuiltinLogoById } from './logos';
import { getRasterLogoShapes, svgToShapes, textToShapes } from './contourTracer';
import { getFanGrilleMountMetrics } from './fanGrille';
import { repairManifoldGeometry } from './meshRepair';

export interface BuiltBoxResult {
  boxGeometry: THREE.BufferGeometry;
  lidGeometry: THREE.BufferGeometry | null;
  poleMountGeometry: THREE.BufferGeometry | null;
  lidClosedOffsetY: number;
  stats: MeshStats;
}

const csgEvaluator = new Evaluator();
csgEvaluator.attributes = ['position', 'normal'];
csgEvaluator.useGroups = false;

function prepGeometryForCSG(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  geo.clearGroups();
  if (geo.getAttribute('uv')) {
    geo.deleteAttribute('uv');
  }
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  return geo;
}

function makeBrush(geo: THREE.BufferGeometry): Brush {
  const prepped = prepGeometryForCSG(geo);
  const brush = new Brush(prepped);
  brush.updateMatrixWorld();
  return brush;
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const w = Math.max(0.2, width);
  const h = Math.max(0.2, height);
  const r = Math.max(0, Math.min(radius, w / 2 - 0.05, h / 2 - 0.05));
  const hw = w / 2;
  const hh = h / 2;

  const shape = new THREE.Shape();
  if (r <= 0.05) {
    shape.moveTo(-hw, -hh);
    shape.lineTo(hw, -hh);
    shape.lineTo(hw, hh);
    shape.lineTo(-hw, hh);
    shape.closePath();
    return shape;
  }

  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.absarc(hw - r, -hh + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(hw, hh - r);
  shape.absarc(hw - r, hh - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-hw + r, hh);
  shape.absarc(-hw + r, hh - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hh + r);
  shape.absarc(-hw + r, -hh + r, r, Math.PI, Math.PI * 1.5, false);
  shape.closePath();
  return shape;
}

function createExtrudedPlate(
  width: number,
  depth: number,
  height: number,
  radius: number,
  yStart: number,
  curveSegments = 12,
): THREE.BufferGeometry {
  const shape = createRoundedRectShape(width, depth, radius);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.2, height),
    bevelEnabled: false,
    curveSegments,
    steps: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, yStart, 0);
  return prepGeometryForCSG(geo);
}

function createHollowFrame(
  outerW: number,
  outerD: number,
  outerR: number,
  innerW: number,
  innerD: number,
  innerR: number,
  height: number,
  yStart: number,
  curveSegments = 12,
): THREE.BufferGeometry {
  const outer = createRoundedRectShape(outerW, outerD, outerR);

  const iw = Math.max(0.2, innerW);
  const ih = Math.max(0.2, innerD);
  const ir = Math.max(0, Math.min(innerR, iw / 2 - 0.05, ih / 2 - 0.05));
  const hw = iw / 2;
  const hh = ih / 2;

  const hole = new THREE.Path();
  if (ir <= 0.05) {
    // Clockwise rectangular hole
    hole.moveTo(-hw, -hh);
    hole.lineTo(-hw, hh);
    hole.lineTo(hw, hh);
    hole.lineTo(hw, -hh);
    hole.closePath();
  } else {
    // Clockwise rounded rectangular hole without over-sampled straight micro-segments
    hole.moveTo(-hw + ir, -hh);
    hole.absarc(-hw + ir, -hh + ir, ir, -Math.PI / 2, -Math.PI, true);
    hole.lineTo(-hw, hh - ir);
    hole.absarc(-hw + ir, hh - ir, ir, Math.PI, Math.PI / 2, true);
    hole.lineTo(hw - ir, hh);
    hole.absarc(hw - ir, hh - ir, ir, Math.PI / 2, 0, true);
    hole.lineTo(hw, -hh + ir);
    hole.absarc(hw - ir, -hh + ir, ir, 0, -Math.PI / 2, true);
    hole.closePath();
  }
  outer.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth: Math.max(0.2, height),
    bevelEnabled: false,
    curveSegments,
    steps: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, yStart, 0);
  return prepGeometryForCSG(geo);
}

/**
 * Computes the safe maximum half-span inside a rounded rectangle at a given offset along the perpendicular axis.
 */
function getSafeInnerHalfSpan(
  pos: number,
  perpInnerDim: number,
  spanInnerDim: number,
  innerR: number,
): number {
  const halfPerp = perpInnerDim / 2;
  const halfSpan = spanInnerDim / 2;
  const r = Math.min(innerR, halfPerp, halfSpan);
  const straightPerp = halfPerp - r;
  if (Math.abs(pos) <= straightPerp || r <= 0.05) {
    return halfSpan;
  }
  const dx = Math.min(r, Math.abs(pos) - straightPerp);
  const arcSpan = Math.sqrt(Math.max(0, r * r - dx * dx));
  return Math.max(1, halfSpan - r + arcSpan);
}

/**
 * Computes the world transform matrix for a face-local coordinate frame:
 * Local X = right along face, Local Y = up along face, Local Z = outward face normal.
 */
export function getSurfaceMatrix(
  surface: BoxSurface,
  config: BoxConfig,
  zPlaneOffset = 0,
): THREE.Matrix4 {
  const { width, depth, height, wallThickness, bottomThickness, lid } = config;
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();

  switch (surface) {
    case 'front':
      pos.set(0, height / 2, depth / 2 + zPlaneOffset);
      euler.set(0, 0, 0);
      break;
    case 'back':
      pos.set(0, height / 2, -(depth / 2 + zPlaneOffset));
      euler.set(0, Math.PI, 0);
      break;
    case 'right':
      pos.set(width / 2 + zPlaneOffset, height / 2, 0);
      euler.set(0, Math.PI / 2, 0);
      break;
    case 'left':
      pos.set(-(width / 2 + zPlaneOffset), height / 2, 0);
      euler.set(0, -Math.PI / 2, 0);
      break;
    case 'bottom':
      pos.set(0, 0 - zPlaneOffset, 0);
      euler.set(Math.PI / 2, 0, 0);
      break;
    case 'lid': {
      const lidTopY =
        lid.type === 'slip'
          ? height + lid.tolerance + lid.thickness
          : height + lid.thickness;
      pos.set(0, lidTopY + zPlaneOffset, 0);
      euler.set(-Math.PI / 2, 0, 0);
      break;
    }
    default:
      pos.set(0, bottomThickness / 2, 0);
  }

  quat.setFromEuler(euler);
  mat.compose(pos, quat, new THREE.Vector3(1, 1, 1));
  return mat;
}

type Point2 = [number, number];

function buildRoundedRectClipPoly(w: number, h: number, cornerRadius: number): Point2[] {
  const hw = w / 2;
  const hh = h / 2;
  const r = Math.max(0, Math.min(cornerRadius, hw - 0.1, hh - 0.1));
  if (r <= 0.1) {
    return [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ];
  }

  const pts: Point2[] = [];
  const arcSteps = 4;
  const corners: [number, number, number, number][] = [
    [hw - r, -hh + r, -Math.PI / 2, 0],
    [hw - r, hh - r, 0, Math.PI / 2],
    [-hw + r, hh - r, Math.PI / 2, Math.PI],
    [-hw + r, -hh + r, Math.PI, Math.PI * 1.5],
  ];

  for (const [cx, cy, aStart, aEnd] of corners) {
    for (let i = 0; i <= arcSteps; i++) {
      const a = aStart + ((aEnd - aStart) * i) / arcSteps;
      const px = cx + r * Math.cos(a);
      const py = cy + r * Math.sin(a);
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(px - prev[0], py - prev[1]) > 1e-3) {
        pts.push([px, py]);
      }
    }
  }
  if (pts.length > 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-3) {
      pts.pop();
    }
  }
  return pts;
}

function clipPolygonByConvexPoly(subject: Point2[], clip: Point2[]): Point2[] {
  let output = subject;
  for (let i = 0; i < clip.length; i++) {
    if (output.length < 3) return [];
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];

    const isInside = (p: Point2) => abx * (p[1] - a[1]) - aby * (p[0] - a[0]) >= -1e-6;
    const intersect = (p1: Point2, p2: Point2): Point2 => {
      const d1 = abx * (p1[1] - a[1]) - aby * (p1[0] - a[0]);
      const d2 = abx * (p2[1] - a[1]) - aby * (p2[0] - a[0]);
      const denom = d1 - d2;
      if (Math.abs(denom) < 1e-9) return p1;
      const t = d1 / denom;
      return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])];
    };

    const next: Point2[] = [];
    let s = output[output.length - 1];
    let sIn = isInside(s);
    for (let j = 0; j < output.length; j++) {
      const e = output[j];
      const eIn = isInside(e);
      if (eIn) {
        if (!sIn) next.push(intersect(s, e));
        next.push(e);
      } else if (sIn) {
        next.push(intersect(s, e));
      }
      s = e;
      sIn = eIn;
    }
    output = next;
  }

  // Deduplicate close vertices
  const cleaned: Point2[] = [];
  for (const pt of output) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.02) {
      cleaned.push(pt);
    }
  }
  if (cleaned.length > 2) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 0.02) {
      cleaned.pop();
    }
  }
  return cleaned.length >= 3 ? cleaned : [];
}

function getPolygonMetrics(poly: Point2[]): { area: number; spanX: number; spanY: number } {
  let area2 = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    area2 += x1 * y2 - x2 * y1;
    if (x1 < minX) minX = x1;
    if (x1 > maxX) maxX = x1;
    if (y1 < minY) minY = y1;
    if (y1 > maxY) maxY = y1;
  }
  return {
    area: Math.abs(area2) * 0.5,
    spanX: maxX - minX,
    spanY: maxY - minY,
  };
}

function extrudeNonIndexedShape(
  shape: THREE.Shape,
  cutDepth: number,
  curveSegments = 8,
): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: cutDepth,
    bevelEnabled: false,
    curveSegments,
    steps: 1,
  });
  g.translate(0, 0, -cutDepth / 2);
  const nonIdx = g.index ? g.toNonIndexed() : g;
  if (nonIdx !== g) g.dispose();
  return prepGeometryForCSG(nonIdx);
}

function buildHoleCutterGeometry(hole: HoleItem, config: BoxConfig): THREE.BufferGeometry {
  const { wallThickness, bottomThickness, lid } = config;
  let thickness = wallThickness;
  let planeOffset = -wallThickness / 2;

  if (hole.surface === 'bottom') {
    thickness = bottomThickness;
    planeOffset = -bottomThickness / 2;
  } else if (hole.surface === 'lid') {
    thickness = lid.thickness;
    planeOffset = -lid.thickness / 2;
  }

  const cutDepth = thickness + 5; // Cleanly pierces inner & outer surfaces

  let geo: THREE.BufferGeometry;
  if (hole.shape === 'circle') {
    const r = Math.max(0.4, hole.diameter / 2);
    geo = new THREE.CylinderGeometry(r, r, cutDepth, 32);
    geo.rotateX(Math.PI / 2);
  } else if (hole.shape === 'fan-grille') {
    const fanDia = Math.max(14, hole.diameter);
    const outerR = fanDia / 2;
    const rings = Math.max(2, Math.min(8, Math.round(hole.grilleRings ?? 3)));
    const spokes = Math.max(3, Math.min(10, Math.round(hole.grilleSpokes ?? 4)));
    const barW = Math.max(0.9, Math.min(5, hole.grilleBarWidth ?? 2.0));

    const hubR = Math.max(2.2, Math.min(outerR * 0.28, outerR * 0.18 + barW * 0.4));
    const usableSpan = Math.max(2, outerR - hubR - (rings - 1) * barW);
    const slotRadial = Math.max(1.2, usableSpan / rings);

    const parts: THREE.BufferGeometry[] = [];
    const angleStep = (Math.PI * 2) / spokes;

    for (let ringIdx = 0; ringIdx < rings; ringIdx++) {
      const rIn = hubR + ringIdx * (slotRadial + barW);
      const rOut = Math.min(outerR, rIn + slotRadial);
      if (rOut - rIn < 1.0) continue;

      const sinIn = Math.min(0.85, barW / (2 * rIn));
      const sinOut = Math.min(0.85, barW / (2 * rOut));
      const halfAngleIn = Math.asin(sinIn);
      const halfAngleOut = Math.asin(sinOut);

      for (let s = 0; s < spokes; s++) {
        const startSpoke = s * angleStep;
        const endSpoke = (s + 1) * angleStep;

        const a1In = startSpoke + halfAngleIn;
        const a2In = endSpoke - halfAngleIn;
        const a1Out = startSpoke + halfAngleOut;
        const a2Out = endSpoke - halfAngleOut;

        if (a2In <= a1In + 0.06 || a2Out <= a1Out + 0.06) continue;

        const slotShape = new THREE.Shape();
        slotShape.absarc(0, 0, rIn, a1In, a2In, false);
        slotShape.lineTo(rOut * Math.cos(a2Out), rOut * Math.sin(a2Out));
        slotShape.absarc(0, 0, rOut, a2Out, a1Out, true);
        slotShape.closePath();

        parts.push(extrudeNonIndexedShape(slotShape, cutDepth, 10));
      }
    }

    // Optional 4 corner mounting screw holes
    const mount = getFanGrilleMountMetrics(hole);
    if (mount.enabled) {
      const mountHalf = mount.halfPitch;
      const screwR = mount.screwDia / 2;

      for (const sx of [-1, 1] as const) {
        for (const sy of [-1, 1] as const) {
          const screwCyl = new THREE.CylinderGeometry(screwR, screwR, cutDepth, 16);
          screwCyl.rotateX(Math.PI / 2);
          screwCyl.translate(sx * mountHalf, sy * mountHalf, 0);
          const nonIdx = screwCyl.toNonIndexed();
          screwCyl.dispose();
          parts.push(prepGeometryForCSG(nonIdx));
        }
      }
    }

    if (parts.length > 0) {
      geo = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
      if (parts.length > 1) parts.forEach((p) => p.dispose());
    } else {
      geo = new THREE.CylinderGeometry(outerR, outerR, cutDepth, 24);
      geo.rotateX(Math.PI / 2);
    }
  } else if (hole.shape === 'vent-straight') {
    const w = Math.max(4, hole.width);
    const h = Math.max(4, hole.height);
    const slotW = Math.max(0.8, Math.min(24, hole.ventSlotWidth ?? 2.5));
    const barW = Math.max(0.8, Math.min(24, hole.ventBarWidth ?? 2.0));
    const isVertical = hole.ventOrientation === 'vertical';
    const spanTotal = isVertical ? w : h;
    const slotLen = isVertical ? h : w;

    const pitch = slotW + barW;
    const count = Math.max(1, Math.floor((spanTotal + barW + 1e-4) / pitch));
    const usedSpan = count * slotW + (count - 1) * barW;
    const slotR = Math.max(0, Math.min(hole.cornerRadius, slotW / 2 - 0.05, slotLen / 2 - 0.05));

    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < count; i++) {
      const offset = -usedSpan / 2 + slotW / 2 + i * pitch;
      const slotShape = createRoundedRectShape(
        isVertical ? slotW : slotLen,
        isVertical ? slotLen : slotW,
        slotR,
      );
      const slotGeo = extrudeNonIndexedShape(slotShape, cutDepth, 8);
      slotGeo.translate(isVertical ? offset : 0, isVertical ? 0 : offset, 0);
      parts.push(slotGeo);
    }

    geo = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
    if (parts.length > 1) parts.forEach((p) => p.dispose());
  } else if (hole.shape === 'vent-angled') {
    const w = Math.max(4, hole.width);
    const h = Math.max(4, hole.height);
    const slotW = Math.max(0.8, Math.min(24, hole.ventSlotWidth ?? 2.5));
    const barW = Math.max(0.8, Math.min(24, hole.ventBarWidth ?? 2.0));
    const angleDeg = THREE.MathUtils.clamp(hole.ventAngle ?? 45, -80, 80);
    const theta = (angleDeg * Math.PI) / 180;
    const ux = Math.cos(theta);
    const uy = Math.sin(theta);
    const nx = -uy;
    const ny = ux;

    const clipPoly = buildRoundedRectClipPoly(w, h, hole.cornerRadius);
    const halfExt = Math.hypot(w, h) * 0.75 + 2;
    const maxPerp = (w / 2) * Math.abs(nx) + (h / 2) * Math.abs(ny);
    const pitch = slotW + barW;
    const kMax = Math.ceil((maxPerp + slotW) / pitch);
    const parts: THREE.BufferGeometry[] = [];

    for (let k = -kMax; k <= kMax; k++) {
      const c = k * pitch;
      const cMin = c - slotW / 2;
      const cMax = c + slotW / 2;
      const quad: Point2[] = [
        [-halfExt * ux + cMin * nx, -halfExt * uy + cMin * ny],
        [halfExt * ux + cMin * nx, halfExt * uy + cMin * ny],
        [halfExt * ux + cMax * nx, halfExt * uy + cMax * ny],
        [-halfExt * ux + cMax * nx, -halfExt * uy + cMax * ny],
      ];
      const clipped = clipPolygonByConvexPoly(quad, clipPoly);
      if (clipped.length < 3) continue;
      const metrics = getPolygonMetrics(clipped);
      if (metrics.area < 0.9 || Math.max(metrics.spanX, metrics.spanY) < 1.0) continue;

      const shape = new THREE.Shape();
      shape.moveTo(clipped[0][0], clipped[0][1]);
      for (let idx = 1; idx < clipped.length; idx++) {
        shape.lineTo(clipped[idx][0], clipped[idx][1]);
      }
      shape.closePath();
      parts.push(extrudeNonIndexedShape(shape, cutDepth, 4));
    }

    if (parts.length > 0) {
      geo = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
      if (parts.length > 1) parts.forEach((p) => p.dispose());
    } else {
      const fallback = createRoundedRectShape(w, h, hole.cornerRadius);
      geo = extrudeNonIndexedShape(fallback, cutDepth, 6);
    }
  } else if (hole.shape === 'vent-brick') {
    const w = Math.max(6, hole.width);
    const h = Math.max(6, hole.height);
    const brickH = Math.max(1.0, Math.min(24, hole.ventSlotWidth ?? 3.5));
    const brickL = Math.max(2.0, Math.min(50, hole.ventBrickLength ?? 10));
    const mortar = Math.max(0.8, Math.min(20, hole.ventBarWidth ?? 2.0));

    const pitchY = brickH + mortar;
    const pitchX = brickL + mortar;
    const rows = Math.max(1, Math.floor((h + mortar + 1e-4) / pitchY));
    const usedH = rows * brickH + (rows - 1) * mortar;
    const colRange = Math.ceil(w / pitchX) + 1;

    const clipPoly = buildRoundedRectClipPoly(w, h, hole.cornerRadius);
    const parts: THREE.BufferGeometry[] = [];

    for (let row = 0; row < rows; row++) {
      const y0 = -usedH / 2 + row * pitchY;
      const y1 = y0 + brickH;
      const stagger = row % 2 === 1 ? pitchX / 2 : 0;

      for (let col = -colRange; col <= colRange; col++) {
        const cx = col * pitchX + stagger;
        const x0 = cx - brickL / 2;
        const x1 = cx + brickL / 2;
        if (x1 < -w / 2 + 0.5 || x0 > w / 2 - 0.5) continue;

        const quad: Point2[] = [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ];
        const clipped = clipPolygonByConvexPoly(quad, clipPoly);
        if (clipped.length < 3) continue;
        const metrics = getPolygonMetrics(clipped);
        if (metrics.area < 1.2 || metrics.spanX < 1.1 || metrics.spanY < 0.8) continue;

        const shape = new THREE.Shape();
        shape.moveTo(clipped[0][0], clipped[0][1]);
        for (let idx = 1; idx < clipped.length; idx++) {
          shape.lineTo(clipped[idx][0], clipped[idx][1]);
        }
        shape.closePath();
        parts.push(extrudeNonIndexedShape(shape, cutDepth, 4));
      }
    }

    if (parts.length > 0) {
      geo = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
      if (parts.length > 1) parts.forEach((p) => p.dispose());
    } else {
      const fallback = createRoundedRectShape(w, h, hole.cornerRadius);
      geo = extrudeNonIndexedShape(fallback, cutDepth, 6);
    }
  } else {
    const w = Math.max(0.8, hole.width);
    const h = Math.max(0.8, hole.height);
    const r =
      hole.shape === 'slot'
        ? Math.min(w, h) / 2
        : Math.max(0, Math.min(hole.cornerRadius, Math.min(w, h) / 2));
    const shape = createRoundedRectShape(w, h, r);
    geo = new THREE.ExtrudeGeometry(shape, {
      depth: cutDepth,
      bevelEnabled: false,
      curveSegments: 10,
      steps: 1,
    });
    geo.translate(0, 0, -cutDepth / 2);
  }

  // Offset in face-local XY
  geo.translate(hole.offsetX, hole.offsetY, 0);

  // Transform from face-local frame to world coordinates
  const surfaceMatrix = getSurfaceMatrix(hole.surface, config, planeOffset);
  geo.applyMatrix4(surfaceMatrix);

  return prepGeometryForCSG(geo);
}

function buildDividerGeometry(div: DividerItem, config: BoxConfig): THREE.BufferGeometry | null {
  const innerW = Math.max(4, config.width - 2 * config.wallThickness);
  const innerD = Math.max(4, config.depth - 2 * config.wallThickness);
  const innerH = Math.max(4, config.height - config.bottomThickness);
  const innerR = Math.max(0.1, config.cornerRadius - config.wallThickness);

  const thick = Math.max(0.6, Math.min(div.thickness, 12));
  const divH = Math.max(2, Math.min(div.height, innerH));

  const perpLimit = (div.axis === 'x' ? innerW : innerD) / 2 - thick / 2 - 0.1;
  const pos = THREE.MathUtils.clamp(div.position, -perpLimit, perpLimit);

  const safeHalfSpan = getSafeInnerHalfSpan(
    pos,
    div.axis === 'x' ? innerW : innerD,
    div.axis === 'x' ? innerD : innerW,
    innerR,
  );

  // Embed slightly (0.3mm) into inner walls so CSG union is 100% solid
  const embed = Math.min(0.35, config.wallThickness * 0.3);
  let start = -safeHalfSpan - embed;
  let end = safeHalfSpan + embed;

  if (div.spanMode === 'custom') {
    start = THREE.MathUtils.clamp(Math.min(div.spanStart, div.spanEnd), -safeHalfSpan - embed, safeHalfSpan + embed);
    end = THREE.MathUtils.clamp(Math.max(div.spanStart, div.spanEnd), -safeHalfSpan - embed, safeHalfSpan + embed);
  }

  const spanLen = end - start;
  if (spanLen < 1.5) return null;

  const spanCenter = (start + end) / 2;
  const bottomEmbed = Math.min(0.3, config.bottomThickness * 0.35);
  const totalH = divH + bottomEmbed;

  // Build side profile in XY: X = span [-spanLen/2, +spanLen/2], Y = height [0, totalH]
  const shape = new THREE.Shape();
  const hs = spanLen / 2;

  if (div.hasNotch && div.notchWidth > 1 && div.notchDepth > 0.5 && div.notchWidth < spanLen - 2 && div.notchDepth < divH - 1) {
    const nw = div.notchWidth / 2;
    const nd = div.notchDepth;
    shape.moveTo(-hs, 0);
    shape.lineTo(hs, 0);
    shape.lineTo(hs, totalH);
    shape.lineTo(nw, totalH);
    shape.lineTo(nw, totalH - nd);
    shape.lineTo(-nw, totalH - nd);
    shape.lineTo(-nw, totalH);
    shape.lineTo(-hs, totalH);
    shape.closePath();
  } else {
    shape.moveTo(-hs, 0);
    shape.lineTo(hs, 0);
    shape.lineTo(hs, totalH);
    shape.lineTo(-hs, totalH);
    shape.closePath();
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thick,
    bevelEnabled: false,
    curveSegments: 4,
    steps: 1,
  });
  // Center extrusion thickness around Z=0
  geo.translate(0, 0, -thick / 2);

  if (div.axis === 'x') {
    // Runs along Z (span is Z), thickness along X
    geo.rotateY(Math.PI / 2);
    geo.translate(pos, config.bottomThickness - bottomEmbed, spanCenter);
  } else {
    // Runs along X (span is X), thickness along Z
    geo.translate(spanCenter, config.bottomThickness - bottomEmbed, pos);
  }

  return prepGeometryForCSG(geo);
}

function getDecorationShapes(
  deco: DecorationItem,
  onAsyncAssetReady: () => void,
): THREE.Shape[] {
  if (deco.kind === 'text') {
    return textToShapes(
      deco.text,
      deco.fontFamily,
      deco.fontWeight,
      deco.fontSize,
      onAsyncAssetReady,
    );
  }
  if (deco.logoPresetId === 'custom-svg' && deco.customSvg) {
    return svgToShapes(deco.customSvg, deco.logoSize);
  }
  if (deco.logoPresetId === 'custom-raster' && deco.customRasterDataUrl) {
    return getRasterLogoShapes(deco.customRasterDataUrl, deco.logoSize, onAsyncAssetReady);
  }
  const preset = getBuiltinLogoById(deco.logoPresetId);
  return svgToShapes(preset.svg, deco.logoSize);
}

function buildDecorationBrushGeometry(
  deco: DecorationItem,
  config: BoxConfig,
  onAsyncAssetReady: () => void,
): { geometry: THREE.BufferGeometry; clampedWarning?: string } | null {
  const shapes = getDecorationShapes(deco, onAsyncAssetReady);
  if (shapes.length === 0) return null;

  const targetThickness = deco.surface === 'lid' ? config.lid.thickness : config.wallThickness;
  let warning: string | undefined;
  let effectiveDepth = Math.max(0.3, deco.depth);

  if (deco.mode === 'engrave') {
    const maxSafe = Math.max(0.3, targetThickness * 0.72);
    if (effectiveDepth > maxSafe) {
      effectiveDepth = maxSafe;
      warning = `Глибина гравіювання обмежена до ${maxSafe.toFixed(1)} мм (72% стінки)`;
    }
  }

  const embed = deco.mode === 'emboss' ? 0.35 : 0.45;
  const extrudeDepth = effectiveDepth + embed;

  const partGeos: { geo: THREE.BufferGeometry; box: THREE.Box2 }[] = [];
  for (const shape of shapes) {
    try {
      const g = new THREE.ExtrudeGeometry(shape, {
        depth: extrudeDepth,
        bevelEnabled: false,
        curveSegments: 4,
        steps: 1,
      });
      if (g.getAttribute('position')?.count > 0) {
        const prepped = prepGeometryForCSG(g);
        prepped.computeBoundingBox();
        const bb = prepped.boundingBox!;
        partGeos.push({
          geo: prepped,
          box: new THREE.Box2(
            new THREE.Vector2(bb.min.x, bb.min.y),
            new THREE.Vector2(bb.max.x, bb.max.y),
          ),
        });
      } else {
        g.dispose();
      }
    } catch {
      // Skip malformed glyph contour safely
    }
  }

  if (partGeos.length === 0) return null;

  let has2DOverlap = false;
  for (let i = 0; i < partGeos.length && !has2DOverlap; i++) {
    for (let j = i + 1; j < partGeos.length; j++) {
      if (partGeos[i].box.intersectsBox(partGeos[j].box)) {
        has2DOverlap = true;
        break;
      }
    }
  }

  let merged: THREE.BufferGeometry | null = null;
  if (partGeos.length === 1) {
    merged = partGeos[0].geo;
  } else if (has2DOverlap) {
    let accBrush = makeBrush(partGeos[0].geo);
    partGeos[0].geo.dispose();
    for (let i = 1; i < partGeos.length; i++) {
      try {
        const next: Brush = csgEvaluator.evaluate(accBrush, makeBrush(partGeos[i].geo), ADDITION);
        accBrush.geometry.dispose();
        accBrush = next;
      } catch {
        // Skip problematic contour safely
      } finally {
        partGeos[i].geo.dispose();
      }
    }
    merged = accBrush.geometry;
  } else {
    merged = mergeGeometries(
      partGeos.map((p) => p.geo),
      false,
    );
    partGeos.forEach((p) => p.geo.dispose());
  }
  if (!merged) return null;

  if (deco.mode === 'emboss') {
    // Embedded 0.35mm inside surface, protruding outward by effectiveDepth
    merged.translate(0, 0, -embed);
  } else {
    // Cuts effectiveDepth inward, overshoots 0.45mm outward
    merged.translate(0, 0, -effectiveDepth);
  }

  if (deco.rotation !== 0) {
    merged.rotateZ(THREE.MathUtils.degToRad(deco.rotation));
  }
  merged.translate(deco.offsetX, deco.offsetY, 0);

  const surfaceMatrix = getSurfaceMatrix(deco.surface, config, 0);
  merged.applyMatrix4(surfaceMatrix);

  return { geometry: prepGeometryForCSG(merged), clampedWarning: warning };
}

function countTriangles(geo: THREE.BufferGeometry | null): number {
  if (!geo) return 0;
  if (geo.index) return Math.floor(geo.index.count / 3);
  const pos = geo.getAttribute('position');
  return pos ? Math.floor(pos.count / 3) : 0;
}

export function getMountingLugMetrics(config: BoxConfig): {
  enabled: boolean;
  sides: 'left-right' | 'top-bottom';
  style: 'simple' | 'reinforced';
  holesPerSide: 1 | 2;
  holeDia: number;
  reach: number;
  thickness: number;
  totalWidth: number;
  totalDepth: number;
  boltPitch: number;
} {
  const lugs = config.mountingLugs;
  const w = Math.max(20, config.width);
  const d = Math.max(20, config.depth);
  const h = Math.max(10, config.height);
  if (!lugs || !lugs.enabled) {
    return {
      enabled: false,
      sides: lugs?.sides ?? 'left-right',
      style: lugs?.style ?? 'simple',
      holesPerSide: lugs?.holesPerSide === 1 ? 1 : 2,
      holeDia: lugs?.holeDiameter ?? 4.3,
      reach: lugs?.reach ?? 14,
      thickness: lugs?.thickness ?? 3.2,
      totalWidth: w,
      totalDepth: d,
      boltPitch: 0,
    };
  }
  const holeDia = THREE.MathUtils.clamp(lugs.holeDiameter || 4.3, 1.8, 16);
  const reach = THREE.MathUtils.clamp(Math.max(lugs.reach || 14, holeDia + 4.5), 6.5, 45);
  const thickness = THREE.MathUtils.clamp(lugs.thickness || 3.2, 1.2, Math.max(2, h - 1.5));
  const sides = lugs.sides === 'top-bottom' ? 'top-bottom' : 'left-right';
  const style = lugs.style === 'reinforced' ? 'reinforced' : 'simple';
  const holesPerSide: 1 | 2 = lugs.holesPerSide === 1 ? 1 : 2;
  const span = sides === 'left-right' ? d : w;
  const edgeMargin = Math.max(holeDia * 0.85 + 3.2, Math.min(18, span * 0.22));
  const halfBoltSpan = Math.max(0, span / 2 - edgeMargin);
  const twoHolesFit = holesPerSide === 2 && halfBoltSpan >= holeDia * 0.75 + 1.2;

  return {
    enabled: true,
    sides,
    style,
    holesPerSide: twoHolesFit ? 2 : 1,
    holeDia: Number(holeDia.toFixed(1)),
    reach: Number(reach.toFixed(1)),
    thickness: Number(thickness.toFixed(1)),
    totalWidth: Number((sides === 'left-right' ? w + 2 * reach : w).toFixed(1)),
    totalDepth: Number((sides === 'top-bottom' ? d + 2 * reach : d).toFixed(1)),
    boltPitch: twoHolesFit ? Number((halfBoltSpan * 2).toFixed(1)) : 0,
  };
}

function buildMountingLugsParts(config: BoxConfig): {
  plateGeo: THREE.BufferGeometry;
  gussetGeo: THREE.BufferGeometry | null;
  thickness: number;
} | null {
  const m = getMountingLugMetrics(config);
  if (!m.enabled) return null;

  const w = Math.max(20, config.width);
  const d = Math.max(20, config.depth);
  const h = Math.max(10, config.height);
  const cornerR = Math.max(0, Math.min(config.cornerRadius, Math.min(w, d) / 2 - 0.5));
  const isLR = m.sides === 'left-right';
  const span = isLR ? d : w;

  const plateCornerR = Math.max(0.5, Math.min(4.5, m.reach * 0.35, span * 0.18));
  const plateShape = createRoundedRectShape(m.totalWidth, m.totalDepth, plateCornerR);

  const perpOff = (isLR ? w : d) / 2 + m.reach * 0.52;
  const alongPositions = m.holesPerSide === 2 ? [-m.boltPitch / 2, m.boltPitch / 2] : [0];
  const holeR = m.holeDia / 2;

  for (const s of [-1, 1] as const) {
    for (const aPos of alongPositions) {
      const hx = isLR ? s * perpOff : aPos;
      const hz = isLR ? aPos : s * perpOff;
      const holePath = new THREE.Path();
      holePath.absarc(hx, -hz, holeR, 0, Math.PI * 2, true);
      plateShape.holes.push(holePath);
    }
  }

  const plateRaw = new THREE.ExtrudeGeometry(plateShape, {
    depth: m.thickness,
    bevelEnabled: false,
    curveSegments: 10,
    steps: 1,
  });
  plateRaw.rotateX(-Math.PI / 2);
  const plateNonIdx = plateRaw.index ? plateRaw.toNonIndexed() : plateRaw;
  if (plateNonIdx !== plateRaw) plateRaw.dispose();
  const plateGeo = prepGeometryForCSG(plateNonIdx);

  let gussetGeo: THREE.BufferGeometry | null = null;
  if (m.style === 'reinforced') {
    const ribH = Math.min(h - m.thickness - 1.2, Math.max(5.5, m.reach * 0.85));
    const ribReach = Math.max(3.5, Math.min(m.reach - 1.8, m.reach * 0.84));
    const ribThick = Math.max(2.0, Math.min(3.6, m.thickness * 0.88));

    if (ribH >= 3.0) {
      const straightHalf = Math.max(2, span / 2 - cornerR - ribThick / 2 - 1.0);
      const ribPositions: number[] = [];

      if (alongPositions.length === 1) {
        const p = Math.min(straightHalf, Math.max(holeR + ribThick / 2 + 3.0, straightHalf * 0.58));
        if (p <= straightHalf && p >= holeR + ribThick / 2 + 2.0) {
          ribPositions.push(-p, p);
        }
      } else {
        const b = Math.abs(alongPositions[0]);
        if (b >= holeR + ribThick / 2 + 2.0) {
          ribPositions.push(0);
        }
        const pOut = Math.min(
          straightHalf,
          Math.max(b + holeR + ribThick / 2 + 2.8, (b + straightHalf) * 0.55),
        );
        if (pOut <= straightHalf && pOut - b >= holeR + ribThick / 2 + 2.0) {
          ribPositions.push(-pOut, pOut);
        }
      }

      if (ribPositions.length > 0) {
        const topFlat = Math.min(1.6, ribReach * 0.2);
        const outerLip = Math.min(1.0, ribH * 0.16);
        const ribShape = new THREE.Shape();
        ribShape.moveTo(-0.45, -0.35);
        ribShape.lineTo(ribReach, -0.35);
        ribShape.lineTo(ribReach, outerLip);
        ribShape.lineTo(topFlat, ribH);
        ribShape.lineTo(-0.45, ribH);
        ribShape.closePath();

        const ribParts: THREE.BufferGeometry[] = [];
        for (const s of [-1, 1] as const) {
          for (const rPos of ribPositions) {
            const gRaw = new THREE.ExtrudeGeometry(ribShape, {
              depth: ribThick,
              bevelEnabled: false,
              curveSegments: 2,
              steps: 1,
            });
            gRaw.translate(0, 0, -ribThick / 2);
            const g = gRaw.index ? gRaw.toNonIndexed() : gRaw;
            if (g !== gRaw) gRaw.dispose();

            if (isLR) {
              if (s === -1) g.rotateY(Math.PI);
              g.translate((s * w) / 2, m.thickness, rPos);
            } else {
              g.rotateY(s === 1 ? -Math.PI / 2 : Math.PI / 2);
              g.translate(rPos, m.thickness, (s * d) / 2);
            }
            ribParts.push(prepGeometryForCSG(g));
          }
        }

        if (ribParts.length > 0) {
          gussetGeo = ribParts.length === 1 ? ribParts[0] : mergeGeometries(ribParts, false);
          if (ribParts.length > 1) ribParts.forEach((p) => p.dispose());
        }
      }
    }
  }

  return { plateGeo, gussetGeo, thickness: m.thickness };
}

export interface HingeMetrics {
  enabled: boolean;
  hingePositionsX: number[];
  hingeY: number;
  hingeZ: number;
  pinR: number;
  boreR: number;
  knuckleR: number;
  pocketW: number;
  cheekT: number;
  armW: number;
  latchW: number;
  claspGrooveY: number;
  claspGrooveDepth: number;
  claspTabT: number;
}

export function getHingeMetrics(config: BoxConfig): HingeMetrics {
  const w = Math.max(20, config.width);
  const d = Math.max(20, config.depth);
  const h = Math.max(10, config.height);
  const wall = Math.max(0.8, Math.min(config.wallThickness, Math.min(w, d) / 3));
  const cornerR = Math.max(0, Math.min(config.cornerRadius, Math.min(w, d) / 2 - 0.5));
  const tol = Math.max(0.12, Math.min(config.lid.tolerance, 1.0));
  const lidT = Math.max(1.4, config.lid.thickness);

  const pinR = 2.05;
  const boreR = pinR + Math.max(0.18, tol);
  const knuckleR = boreR + 2.2;
  const hingeY = Math.max(2.0, Math.min(h - 1.0, h + lidT - knuckleR - 0.15));
  const hingeZ = -d / 2 - (knuckleR + 1.5);

  const pocketW = 10.8;
  const cheekT = Math.max(2.6, Math.min(3.8, wall * 1.2));
  const armW = pocketW - 2 * Math.max(0.25, tol);

  const straightW = Math.max(12, w - 2 * cornerR);
  const hingePositionsX =
    straightW >= 54
      ? (() => {
          const hx = Math.min(
            straightW / 2 - (pocketW / 2 + cheekT + 1.5),
            Math.max(14, w * 0.25),
          );
          return [-Number(hx.toFixed(2)), Number(hx.toFixed(2))];
        })()
      : [0];

  const latchW = Number(Math.min(36, Math.max(16, straightW * 0.38)).toFixed(1));
  const grooveDrop = Math.min(13.2, Math.max(4.8, h * 0.3));
  const claspGrooveY = Math.max(2.4, h - grooveDrop);
  const maxSafeGroove = Math.max(0.55, wall - 0.78);
  const claspGrooveDepth = Math.min(1.25, maxSafeGroove, Math.max(0.6, wall * 0.48));
  const claspTabT = 2.35;

  return {
    enabled: config.lid.type === 'hinged',
    hingePositionsX,
    hingeY,
    hingeZ,
    pinR,
    boreR,
    knuckleR,
    pocketW,
    cheekT,
    armW,
    latchW,
    claspGrooveY,
    claspGrooveDepth,
    claspTabT,
  };
}

function extrudeZYProfileAlongX(
  shape: THREE.Shape,
  widthX: number,
  centerX: number,
  curveSegments = 12,
): THREE.BufferGeometry {
  const raw = new THREE.ExtrudeGeometry(shape, {
    depth: widthX,
    bevelEnabled: false,
    curveSegments,
    steps: 1,
  });
  raw.translate(0, 0, -widthX / 2);
  raw.rotateY(-Math.PI / 2);
  raw.translate(centerX, 0, 0);
  const nonIdx = raw.index ? raw.toNonIndexed() : raw;
  if (nonIdx !== raw) raw.dispose();
  return prepGeometryForCSG(nonIdx);
}

function buildHingedBoxFeatures(
  config: BoxConfig,
  m: HingeMetrics,
): { addGeo: THREE.BufferGeometry; cutGeo: THREE.BufferGeometry } {
  const w = Math.max(20, config.width);
  const d = Math.max(20, config.depth);
  const h = Math.max(10, config.height);
  const wall = Math.max(0.8, config.wallThickness);
  const bottom = Math.max(0.8, config.bottomThickness);
  const cornerR = Math.max(0, Math.min(config.cornerRadius, Math.min(w, d) / 2 - 0.5));
  const tol = Math.max(0.12, Math.min(config.lid.tolerance, 1.0));

  // 1. Rear hinge clevis cheeks + horizontal pivot pins
  const addParts: THREE.BufferGeometry[] = [];
  const zWallEmbed = -d / 2 + Math.min(wall * 0.65, 1.0);
  const rCheek = m.knuckleR + 0.4;
  const yTop = Math.min(h - 0.25, m.hingeY + rCheek);
  const gussetDrop = Math.max(5.0, Math.abs(m.hingeZ - rCheek - zWallEmbed) * 0.98);
  const yBot = Math.max(Math.min(bottom * 0.5, 0.6), m.hingeY - gussetDrop);

  const cheekShape = new THREE.Shape();
  cheekShape.moveTo(zWallEmbed, yBot);
  cheekShape.lineTo(zWallEmbed, yTop);
  cheekShape.lineTo(m.hingeZ, m.hingeY + rCheek);
  cheekShape.absarc(m.hingeZ, m.hingeY, rCheek, Math.PI / 2, Math.PI * 1.25, false);
  cheekShape.closePath();

  for (const hx of m.hingePositionsX) {
    for (const side of [-1, 1] as const) {
      const cx = hx + side * (m.pocketW / 2 + m.cheekT / 2);
      addParts.push(extrudeZYProfileAlongX(cheekShape, m.cheekT, cx, 10));
    }
    const pinRaw = new THREE.CylinderGeometry(m.pinR, m.pinR, m.pocketW + 1.0, 22);
    pinRaw.rotateZ(Math.PI / 2);
    pinRaw.translate(hx, m.hingeY, m.hingeZ);
    const pinNonIdx = pinRaw.index ? pinRaw.toNonIndexed() : pinRaw;
    if (pinNonIdx !== pinRaw) pinRaw.dispose();
    addParts.push(prepGeometryForCSG(pinNonIdx));
  }

  // 2. Protective side guard rails flanking the front latch (when front flat wall has room)
  const zFront = d / 2;
  const straightW = Math.max(8, w - 2 * cornerR);
  const guardW = 2.6;
  const guardGap = 1.1;
  if (straightW >= m.latchW + (guardGap + guardW) * 2 + 2) {
    const guardOutZ = zFront + tol + m.claspTabT + 0.15;
    const guardEmbedZ = zFront - Math.min(wall * 0.55, 0.9);
    const guardTopY = h - 0.35;
    const guardBotY = Math.max(Math.min(bottom * 0.5, 0.8), m.claspGrooveY - 2.8);
    const taperDrop = Math.min(guardBotY, (guardOutZ - zFront) * 1.05);

    const guardShape = new THREE.Shape();
    guardShape.moveTo(guardEmbedZ, Math.max(0.2, guardBotY - taperDrop));
    guardShape.lineTo(zFront, Math.max(0.2, guardBotY - taperDrop));
    guardShape.lineTo(guardOutZ, guardBotY);
    guardShape.lineTo(guardOutZ, guardTopY);
    guardShape.lineTo(guardEmbedZ, guardTopY);
    guardShape.closePath();

    for (const side of [-1, 1] as const) {
      const gx = side * (m.latchW / 2 + guardGap + guardW / 2);
      addParts.push(extrudeZYProfileAlongX(guardShape, guardW, gx, 1));
    }
  }

  const addGeo = addParts.length === 1 ? addParts[0] : mergeGeometries(addParts, false);
  if (addParts.length > 1) addParts.forEach((p) => p.dispose());

  // 3. Front clasp groove (deep 45-deg printable ramp groove + top-edge root-clearance chamfer)
  const zOuter = zFront + 1.6;
  const gHalfFlat = 0.85;
  const gHalfMouth = gHalfFlat + m.claspGrooveDepth;

  const grooveShape = new THREE.Shape();
  grooveShape.moveTo(zFront - m.claspGrooveDepth, m.claspGrooveY - gHalfFlat);
  grooveShape.lineTo(zOuter, m.claspGrooveY - gHalfMouth - 1.6);
  grooveShape.lineTo(zOuter, m.claspGrooveY + gHalfMouth + 1.6);
  grooveShape.lineTo(zFront - m.claspGrooveDepth, m.claspGrooveY + gHalfFlat);
  grooveShape.closePath();
  const grooveGeo = extrudeZYProfileAlongX(grooveShape, m.latchW + 0.8, 0, 1);

  const chamferDepth = Math.min(1.15, wall * 0.48);
  const chamferShape = new THREE.Shape();
  chamferShape.moveTo(zFront - chamferDepth - 0.6, h + 0.6);
  chamferShape.lineTo(zOuter, h + 0.6);
  chamferShape.lineTo(zOuter, h - chamferDepth - 1.6);
  chamferShape.closePath();
  const chamferGeo = extrudeZYProfileAlongX(chamferShape, m.latchW + 1.0, 0, 1);

  const cutGeo = mergeGeometries([grooveGeo, chamferGeo], false);
  grooveGeo.dispose();
  chamferGeo.dispose();

  return { addGeo: prepGeometryForCSG(addGeo), cutGeo: prepGeometryForCSG(cutGeo) };
}

function buildHingedLidFeatures(config: BoxConfig, m: HingeMetrics): THREE.BufferGeometry {
  const d = Math.max(20, config.depth);
  const h = Math.max(10, config.height);
  const wall = Math.max(0.8, config.wallThickness);
  const bottom = Math.max(0.8, config.bottomThickness);
  const tol = Math.max(0.12, Math.min(config.lid.tolerance, 1.0));
  const lidT = Math.max(1.4, config.lid.thickness);

  const parts: THREE.BufferGeometry[] = [];

  // 1. Rear 262-deg snap-on C-clip knuckles (U-cradle faces upward when flipped for support-free print)
  const zLidEmbed = -d / 2 + Math.min(2.4, wall * 0.85 + 0.7);
  const mouthCenter = (-125 * Math.PI) / 180;
  const sinHalf = Math.min(0.86, Math.max(0.55, (m.pinR - 0.3) / m.boreR));
  const halfMouth = Math.asin(sinHalf);
  const aStart = mouthCenter + halfMouth;
  const aEnd = mouthCenter - halfMouth + Math.PI * 2;
  const aTopJoin = (112 * Math.PI) / 180;
  const yTopFlat = h + lidT;

  const clipShape = new THREE.Shape();
  clipShape.moveTo(
    m.hingeZ + m.boreR * Math.cos(aStart),
    m.hingeY + m.boreR * Math.sin(aStart),
  );
  clipShape.lineTo(
    m.hingeZ + m.knuckleR * Math.cos(aStart + 0.06),
    m.hingeY + m.knuckleR * Math.sin(aStart + 0.06),
  );
  clipShape.absarc(m.hingeZ, m.hingeY, m.knuckleR, aStart + 0.06, -0.32, false);
  clipShape.lineTo(zLidEmbed, h);
  clipShape.lineTo(zLidEmbed, yTopFlat);
  clipShape.lineTo(m.hingeZ, yTopFlat);
  clipShape.absarc(m.hingeZ, m.hingeY, m.knuckleR, aTopJoin, aEnd - 0.06, false);
  clipShape.lineTo(
    m.hingeZ + m.boreR * Math.cos(aEnd),
    m.hingeY + m.boreR * Math.sin(aEnd),
  );
  clipShape.absarc(m.hingeZ, m.hingeY, m.boreR, aEnd, aStart, true);
  clipShape.closePath();

  for (const hx of m.hingePositionsX) {
    parts.push(extrudeZYProfileAlongX(clipShape, m.armW, hx, 14));
  }

  // 2. Heavy-duty front spring-clasp buckle (tapered thick root + 45-deg gusset + twin-arm flex slot + thumb grip)
  const zFront = d / 2;
  const zFrontEmbed = zFront - Math.min(2.8, wall * 0.9 + 0.9);
  const zTabIn = zFront + tol;
  const zRootOut = zTabIn + m.claspTabT + 0.45;
  const zNeckOut = zTabIn + m.claspTabT - 0.15;
  const zBarOut = zTabIn + m.claspTabT + 0.15;

  const toothDepth = Math.min(0.92, m.claspGrooveDepth * 0.78);
  const toothInZ = zFront - toothDepth;
  const toothHalfFlat = 0.65;
  const toothHalfBase = toothHalfFlat + (zTabIn - toothInZ);

  const chamferDepth = Math.min(1.15, wall * 0.48);
  const gussetInZ = zFront - Math.max(0.35, chamferDepth - 0.3);
  const gussetDrop = Math.min(1.15, Math.max(0.55, (h - (m.claspGrooveY + toothHalfBase)) * 0.32));

  const yBottom = Math.max(Math.min(bottom * 0.5, 0.6), m.claspGrooveY - 5.2);
  const yFlareStart = Math.min(m.claspGrooveY - 0.7, yBottom + 4.4);
  const yFlarePeak = yBottom + 1.8;
  const dyFlare = Math.max(1.2, yFlareStart - yFlarePeak);
  const thumbOutZ = zBarOut + Math.min(2.4, dyFlare * 0.9);

  const claspShape = new THREE.Shape();
  claspShape.moveTo(zFrontEmbed, h);
  claspShape.lineTo(gussetInZ, h);
  claspShape.lineTo(zTabIn, h - gussetDrop);
  claspShape.lineTo(zTabIn, m.claspGrooveY + toothHalfBase);
  claspShape.lineTo(toothInZ, m.claspGrooveY + toothHalfFlat);
  claspShape.lineTo(toothInZ, m.claspGrooveY - toothHalfFlat);
  claspShape.lineTo(zTabIn, m.claspGrooveY - toothHalfBase);
  claspShape.lineTo(zTabIn, yBottom);
  claspShape.lineTo(zBarOut + 0.7, yBottom);
  claspShape.lineTo(thumbOutZ, yFlarePeak);
  claspShape.lineTo(zBarOut, yFlareStart);
  claspShape.lineTo(zNeckOut, m.claspGrooveY + toothHalfBase + 0.5);
  claspShape.lineTo(zRootOut, h);
  claspShape.lineTo(zRootOut, yTopFlat);
  claspShape.lineTo(zFrontEmbed, yTopFlat);
  claspShape.closePath();

  let claspGeo = extrudeZYProfileAlongX(claspShape, m.latchW, 0, 2);

  // Carve a 45-deg self-supporting twin-arm flex window on standard-height boxes
  const yWinTop = h - gussetDrop - 0.35;
  const yPeak = m.claspGrooveY + toothHalfBase + 2.1;
  const slotHalfW = Math.min(7.2, Math.max(3.4, m.latchW * 0.21));
  if (yWinTop - yPeak >= 4.0 && m.latchW >= 18) {
    const archH = Math.min(yWinTop - yPeak - 1.6, Math.max(1.2, slotHalfW - 0.9));
    const yArchBase = yPeak + archH;
    const slotShape = new THREE.Shape();
    slotShape.moveTo(-slotHalfW, yWinTop);
    slotShape.lineTo(slotHalfW, yWinTop);
    slotShape.lineTo(slotHalfW, yArchBase);
    slotShape.lineTo(0.9, yPeak);
    slotShape.lineTo(-0.9, yPeak);
    slotShape.lineTo(-slotHalfW, yArchBase);
    slotShape.closePath();

    const cutDepth = thumbOutZ - toothInZ + 4;
    const slotRaw = new THREE.ExtrudeGeometry(slotShape, {
      depth: cutDepth,
      bevelEnabled: false,
      curveSegments: 1,
      steps: 1,
    });
    slotRaw.translate(0, 0, toothInZ - 2);
    const slotNonIdx = slotRaw.index ? slotRaw.toNonIndexed() : slotRaw;
    if (slotNonIdx !== slotRaw) slotRaw.dispose();
    const slotGeo = prepGeometryForCSG(slotNonIdx);
    try {
      const slotted: Brush = csgEvaluator.evaluate(
        makeBrush(claspGeo),
        makeBrush(slotGeo),
        SUBTRACTION,
      );
      claspGeo.dispose();
      const nonIdx = slotted.geometry.index ? slotted.geometry.toNonIndexed() : slotted.geometry;
      if (nonIdx !== slotted.geometry) slotted.geometry.dispose();
      claspGeo = prepGeometryForCSG(nonIdx);
    } catch {
      // Keep solid clasp blade if slot CSG skips
    } finally {
      slotGeo.dispose();
    }
  }

  parts.push(claspGeo);

  const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
  if (parts.length > 1) parts.forEach((p) => p.dispose());
  return prepGeometryForCSG(merged);
}

export interface PoleMountMetrics {
  enabled: boolean;
  placement: 'back' | 'left' | 'right' | 'bottom';
  pipeDiameter: number;
  tolerance: number;
  bossW: number;
  bossDepth: number;
  backWebT: number;
  slotDepth: number;
  rootW: number;
  mouthW: number;
  undercut: number;
  railBotY: number;
  shoulderY: number;
  peakY: number;
  apexHalf: number;
  bossTopY: number;
  zFloor: number;
  zMouth: number;
  neckLen: number;
  zCradleFront: number;
  cradleCoreT: number;
  halfArcX: number;
  saddleHalfW: number;
  saddleWidth: number;
  cradleBotY: number;
  cradleTopY: number;
  cradleMinY: number;
  wallSpan: number;
  wallHalfDepth: number;
  bottomStopPeakZ: number;
  bottomStopShoulderZ: number;
  bottomOpenZ: number;
  bottomCradleStartZ: number;
  bottomCradleEndZ: number;
  tieSlotWidthMm: number;
  tieSlotCount: number;
}

export function getPoleMountMetrics(config: BoxConfig): PoleMountMetrics {
  const pm = config.poleMount;
  const placement: 'back' | 'left' | 'right' | 'bottom' =
    pm?.placement === 'left' || pm?.placement === 'right' || pm?.placement === 'bottom'
      ? pm.placement
      : 'back';

  const w = Math.max(20, config.width);
  const d = Math.max(20, config.depth);
  const h = Math.max(10, config.height);
  const wall = Math.max(0.8, Math.min(config.wallThickness, Math.min(w, d) / 3));
  const bottom = Math.max(0.8, Math.min(config.bottomThickness, h - 2));
  const cornerR = Math.max(0, Math.min(config.cornerRadius, Math.min(w, d) / 2 - 0.5));

  const pipeDiameter = Number(THREE.MathUtils.clamp(pm?.pipeDiameter ?? 40, 16, 120).toFixed(1));
  const pipeR = pipeDiameter / 2;
  const tolerance = Number(THREE.MathUtils.clamp(pm?.tolerance ?? 0.25, 0.1, 0.6).toFixed(2));

  const isSideWall = placement === 'left' || placement === 'right';
  const wallSpan = isSideWall ? d : w;
  const wallHalfDepth = isSideWall ? w / 2 : d / 2;
  const straightW = Math.max(16, wallSpan - 2 * cornerR - 2);

  const hingeM = getHingeMetrics(config);
  let maxBossW = straightW;
  if (
    placement === 'back' &&
    config.lid.type === 'hinged' &&
    hingeM.hingePositionsX.length === 2
  ) {
    const gap = 2 * (Math.abs(hingeM.hingePositionsX[0]) - hingeM.pocketW / 2 - hingeM.cheekT) - 2.4;
    if (gap >= 22) {
      maxBossW = Math.min(maxBossW, gap);
    }
  }

  const maxBossCap = placement === 'bottom' ? 40 : 44;
  const bossW = Number(
    Math.min(maxBossW, Math.max(20, Math.min(maxBossCap, straightW * 0.62))).toFixed(1),
  );
  const sideCheekW = Math.max(4.0, Math.min(6.4, bossW * 0.145));
  const rootW = Number((bossW - 2 * sideCheekW).toFixed(2));
  const bossDepth = placement === 'bottom' ? Math.min(5.6, Math.max(4.2, h - 2.5)) : 6.2;
  const backWebT = 1.2;
  const slotDepth = bossDepth - backWebT;
  const undercut = Number(Math.min(placement === 'bottom' ? 3.8 : 4.2, rootW * 0.14).toFixed(2));
  const mouthW = Number((rootW - 2 * undercut).toFixed(2));

  const lugM = getMountingLugMetrics(config);
  const lugsBlockThisWall =
    lugM.enabled &&
    ((placement === 'back' && lugM.sides === 'top-bottom') ||
      (isSideWall && lugM.sides === 'left-right'));
  const railBotY = lugsBlockThisWall ? Math.min(h * 0.25, lugM.thickness) : 0;

  let maxPeakY = h - 3.6;
  if (config.lid.type === 'slip') {
    const lipH = Math.max(2.0, Math.min(config.lid.lipHeight, h - bottom - 1));
    maxPeakY = Math.min(maxPeakY, h - lipH - 4.0);
  } else if (
    placement === 'back' &&
    config.lid.type === 'hinged' &&
    hingeM.hingePositionsX.length === 1
  ) {
    maxPeakY = Math.min(maxPeakY, hingeM.hingeY - 12.0);
  } else if (isSideWall && config.lid.type === 'snap') {
    const lipH = Math.max(2.0, Math.min(config.lid.lipHeight, h - bottom - 1));
    const latchY = h - lipH * 0.55;
    const lugHeight = Math.min(2.0, Math.max(1.2, lipH * 0.28));
    maxPeakY = Math.min(maxPeakY, latchY - lugHeight / 2 - config.lid.tolerance - 4.0);
  }

  const peakY = Number(Math.max(railBotY + 8.0, maxPeakY).toFixed(2));
  const apexHalf = 1.3;
  const fullChevronRise = rootW / 2 - apexHalf;
  const chevronRise = Number(
    Math.min(fullChevronRise, Math.max(3.0, (peakY - railBotY) * 0.44)).toFixed(2),
  );
  const shoulderY = Number(Math.max(railBotY + 2.0, peakY - chevronRise).toFixed(2));
  const bossTopY = Number(Math.min(h - 0.2, peakY + 3.4).toFixed(2));

  const zFloor = -wallHalfDepth - backWebT;
  const zMouth = -wallHalfDepth - bossDepth;
  const neckLen = placement === 'back' && config.lid.type === 'hinged' ? 5.6 : 2.2;
  const zCradleFront = zMouth - neckLen;
  const cradleCoreT = 7.4;

  const slope = undercut / slotDepth;
  const shrinkX = tolerance * Math.hypot(1, slope);
  const neckHalfW = mouthW / 2 - shrinkX;

  const halfArcX = Number(Math.min(28, Math.max(6.8, pipeR * 0.86)).toFixed(2));
  const saddleHalfW = Number(Math.max(halfArcX + 2.8, neckHalfW + 3.2).toFixed(2));
  const saddleWidth = Number((saddleHalfW * 2).toFixed(1));

  const minCradleH = 31.6;
  const cradleTopY = Number((peakY - 0.4).toFixed(2));
  const cradleBotY = Number(
    Math.min(railBotY, cradleTopY - Math.max(minCradleH, peakY - railBotY - 0.4)).toFixed(2),
  );

  // Bottom placement coordinates (along Z, stop at -Z, open at +Z)
  const bottomStopPeakZ = Number((-d / 2 + Math.max(3.6, wall + 1.2)).toFixed(2));
  const bottomOpenZ = Number((d / 2).toFixed(2));
  const bottomChevRise = Number(
    Math.min(fullChevronRise, Math.max(3.0, (bottomOpenZ - bottomStopPeakZ) * 0.42)).toFixed(2),
  );
  const bottomStopShoulderZ = Number((bottomStopPeakZ + bottomChevRise).toFixed(2));
  const bottomCradleEndZ = bottomOpenZ;
  const bottomCradleStartZ = Number(
    Math.min(bottomStopPeakZ + 0.4, bottomCradleEndZ - 32.0).toFixed(2),
  );

  const arcDrop = pipeR - Math.sqrt(Math.max(0.25, pipeR * pipeR - halfArcX * halfArcX));
  const cradleMinY =
    placement === 'bottom'
      ? Number((-neckLen - cradleCoreT - arcDrop).toFixed(2))
      : Math.min(0, cradleBotY);

  return {
    enabled: Boolean(pm?.enabled),
    placement,
    pipeDiameter,
    tolerance,
    bossW,
    bossDepth,
    backWebT,
    slotDepth,
    rootW,
    mouthW,
    undercut,
    railBotY,
    shoulderY,
    peakY,
    apexHalf,
    bossTopY,
    zFloor,
    zMouth,
    neckLen,
    zCradleFront,
    cradleCoreT,
    halfArcX,
    saddleHalfW,
    saddleWidth,
    cradleBotY,
    cradleTopY,
    cradleMinY,
    wallSpan,
    wallHalfDepth,
    bottomStopPeakZ,
    bottomStopShoulderZ,
    bottomOpenZ,
    bottomCradleStartZ,
    bottomCradleEndZ,
    tieSlotWidthMm: 5,
    tieSlotCount: 3,
  };
}

function buildWallBoxPolePocket(config: BoxConfig, pm: PoleMountMetrics): THREE.BufferGeometry {
  const wall = Math.max(0.8, config.wallThickness);
  const zEmbed = -pm.wallHalfDepth + Math.min(wall * 0.55, 0.9);
  const bossChamfer = Math.min(3.4, (pm.bossW - pm.rootW) * 0.42);
  const bossOuterHalf = pm.bossW / 2 - bossChamfer;

  // 1. Solid outer boss in -Z local wall frame
  const bossShape = new THREE.Shape();
  bossShape.moveTo(-pm.bossW / 2, -zEmbed);
  bossShape.lineTo(pm.bossW / 2, -zEmbed);
  bossShape.lineTo(bossOuterHalf, -pm.zMouth);
  bossShape.lineTo(-bossOuterHalf, -pm.zMouth);
  bossShape.closePath();

  const bossH = pm.bossTopY - pm.railBotY;
  const bossRaw = new THREE.ExtrudeGeometry(bossShape, {
    depth: bossH,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1,
  });
  bossRaw.rotateX(-Math.PI / 2);
  bossRaw.translate(0, pm.railBotY, 0);
  const bossNonIdx = bossRaw.index ? bossRaw.toNonIndexed() : bossRaw;
  if (bossNonIdx !== bossRaw) bossRaw.dispose();
  let bossBrush = makeBrush(prepGeometryForCSG(bossNonIdx));

  // 2. Subtract vertical dovetail channel from railBotY - 1 up to peakY
  const slope = pm.undercut / pm.slotDepth;
  const zCutBack = pm.zMouth - 1.5;
  const mouthCutHalf = Math.max(2.0, pm.mouthW / 2 - 1.5 * slope);

  const slotShape = new THREE.Shape();
  slotShape.moveTo(-pm.rootW / 2, -pm.zFloor);
  slotShape.lineTo(pm.rootW / 2, -pm.zFloor);
  slotShape.lineTo(mouthCutHalf, -zCutBack);
  slotShape.lineTo(-mouthCutHalf, -zCutBack);
  slotShape.closePath();

  const slotH = pm.peakY - (pm.railBotY - 1.0);
  const slotRaw = new THREE.ExtrudeGeometry(slotShape, {
    depth: slotH,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1,
  });
  slotRaw.rotateX(-Math.PI / 2);
  slotRaw.translate(0, pm.railBotY - 1.0, 0);
  const slotNonIdx = slotRaw.index ? slotRaw.toNonIndexed() : slotRaw;
  if (slotNonIdx !== slotRaw) slotRaw.dispose();
  const slotGeo = prepGeometryForCSG(slotNonIdx);
  try {
    const next: Brush = csgEvaluator.evaluate(bossBrush, makeBrush(slotGeo), SUBTRACTION);
    bossBrush.geometry.dispose();
    bossBrush = next;
  } finally {
    slotGeo.dispose();
  }

  // 3. Add 45-deg self-supporting chevron top stop wedges inside the pocket ceiling
  const halfRoot = pm.rootW / 2 + 0.15;
  const topClip = pm.peakY + 0.8;
  const wedgeParts: THREE.BufferGeometry[] = [];
  const wedgeDepth = pm.zFloor + 0.4 - pm.zMouth;

  for (const side of [-1, 1] as const) {
    const wShape = new THREE.Shape();
    if (side === 1) {
      wShape.moveTo(pm.apexHalf, pm.peakY);
      wShape.lineTo(halfRoot, pm.shoulderY - 0.15);
      wShape.lineTo(halfRoot, topClip);
      wShape.lineTo(pm.apexHalf, topClip);
    } else {
      wShape.moveTo(-pm.apexHalf, pm.peakY);
      wShape.lineTo(-pm.apexHalf, topClip);
      wShape.lineTo(-halfRoot, topClip);
      wShape.lineTo(-halfRoot, pm.shoulderY - 0.15);
    }
    wShape.closePath();

    const wRaw = new THREE.ExtrudeGeometry(wShape, {
      depth: wedgeDepth,
      bevelEnabled: false,
      curveSegments: 1,
      steps: 1,
    });
    wRaw.translate(0, 0, pm.zMouth);
    const wNonIdx = wRaw.index ? wRaw.toNonIndexed() : wRaw;
    if (wNonIdx !== wRaw) wRaw.dispose();
    wedgeParts.push(prepGeometryForCSG(wNonIdx));
  }

  const wedgesGeo = mergeGeometries(wedgeParts, false);
  wedgeParts.forEach((p) => p.dispose());
  try {
    const withStop: Brush = csgEvaluator.evaluate(bossBrush, makeBrush(wedgesGeo), ADDITION);
    bossBrush.geometry.dispose();
    bossBrush = withStop;
  } finally {
    wedgesGeo.dispose();
  }

  const out = bossBrush.geometry.index ? bossBrush.geometry.toNonIndexed() : bossBrush.geometry;
  if (out !== bossBrush.geometry) bossBrush.geometry.dispose();
  if (pm.placement === 'left') out.rotateY(Math.PI / 2);
  else if (pm.placement === 'right') out.rotateY(-Math.PI / 2);
  return prepGeometryForCSG(out);
}

function buildBottomBoxPoleParts(
  config: BoxConfig,
  pm: PoleMountMetrics,
): { addGeo: THREE.BufferGeometry; cutGeo: THREE.BufferGeometry } {
  const d = Math.max(20, config.depth);
  const padStartZ = -d / 2 + 0.5;
  const padEndZ = pm.bottomOpenZ - 0.15;
  const padLen = Math.max(6, padEndZ - padStartZ);
  const bevel = Math.min(2.8, (pm.bossW - pm.rootW) * 0.42);

  // 1. Internal thickened floor pad embedded slightly above y = 0 (avoids coplanar CSG seam with base/lugs)
  const padBaseY = Math.min(0.35, Math.max(0.15, config.bottomThickness * 0.2));
  const padShape = new THREE.Shape();
  padShape.moveTo(-pm.bossW / 2, padBaseY);
  padShape.lineTo(pm.bossW / 2, padBaseY);
  padShape.lineTo(pm.bossW / 2, padBaseY + 0.45);
  padShape.lineTo(pm.bossW / 2 - bevel, pm.bossDepth);
  padShape.lineTo(-pm.bossW / 2 + bevel, pm.bossDepth);
  padShape.lineTo(-pm.bossW / 2, padBaseY + 0.45);
  padShape.closePath();

  const padRaw = new THREE.ExtrudeGeometry(padShape, {
    depth: padLen,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1,
  });
  padRaw.translate(0, 0, padStartZ);
  const padNonIdx = padRaw.index ? padRaw.toNonIndexed() : padRaw;
  if (padNonIdx !== padRaw) padRaw.dispose();

  // 2. Dovetail channel cutter (subtracted after dividers) with 45-deg chevron stop at -Z
  const slope = pm.undercut / pm.slotDepth;
  const mouthCutHalf = Math.max(2.0, pm.mouthW / 2 - 1.0 * slope);
  const roofBevel = Math.min(1.1, pm.slotDepth * 0.25);

  const slotShape = new THREE.Shape();
  slotShape.moveTo(-mouthCutHalf, -1.0);
  slotShape.lineTo(mouthCutHalf, -1.0);
  slotShape.lineTo(pm.rootW / 2, pm.slotDepth - roofBevel);
  slotShape.lineTo(pm.rootW / 2 - roofBevel, pm.slotDepth);
  slotShape.lineTo(-pm.rootW / 2 + roofBevel, pm.slotDepth);
  slotShape.lineTo(-pm.rootW / 2, pm.slotDepth - roofBevel);
  slotShape.closePath();

  const lugM = getMountingLugMetrics(config);
  const slotEndZ = Math.max(pm.bottomOpenZ + 1.5, lugM.totalDepth / 2 + 2.0);
  const slotLen = slotEndZ - pm.bottomStopPeakZ;
  const slotRaw = new THREE.ExtrudeGeometry(slotShape, {
    depth: slotLen,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1,
  });
  slotRaw.translate(0, 0, pm.bottomStopPeakZ);
  const slotNonIdx = slotRaw.index ? slotRaw.toNonIndexed() : slotRaw;
  if (slotNonIdx !== slotRaw) slotRaw.dispose();
  let slotBrush = makeBrush(prepGeometryForCSG(slotNonIdx));

  // Trim -Z stop end of cutter into a 45-deg chevron nose
  const cutHalf = pm.rootW / 2 + 1.0;
  const wedgeParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1] as const) {
    const wShape = new THREE.Shape();
    if (side === 1) {
      wShape.moveTo(pm.apexHalf, -pm.bottomStopPeakZ);
      wShape.lineTo(cutHalf, -(pm.bottomStopShoulderZ + (cutHalf - pm.rootW / 2)));
      wShape.lineTo(cutHalf, -(pm.bottomStopPeakZ - 1.5));
      wShape.lineTo(pm.apexHalf, -(pm.bottomStopPeakZ - 1.5));
    } else {
      wShape.moveTo(-pm.apexHalf, -pm.bottomStopPeakZ);
      wShape.lineTo(-pm.apexHalf, -(pm.bottomStopPeakZ - 1.5));
      wShape.lineTo(-cutHalf, -(pm.bottomStopPeakZ - 1.5));
      wShape.lineTo(-cutHalf, -(pm.bottomStopShoulderZ + (cutHalf - pm.rootW / 2)));
    }
    wShape.closePath();
    const wRaw = new THREE.ExtrudeGeometry(wShape, {
      depth: pm.slotDepth + 2.5,
      bevelEnabled: false,
      curveSegments: 1,
      steps: 1,
    });
    wRaw.rotateX(-Math.PI / 2);
    wRaw.translate(0, -1.5, 0);
    const wNonIdx = wRaw.index ? wRaw.toNonIndexed() : wRaw;
    if (wNonIdx !== wRaw) wRaw.dispose();
    wedgeParts.push(prepGeometryForCSG(wNonIdx));
  }
  const wedgesGeo = mergeGeometries(wedgeParts, false);
  wedgeParts.forEach((p) => p.dispose());
  try {
    const trimmedSlot: Brush = csgEvaluator.evaluate(slotBrush, makeBrush(wedgesGeo), SUBTRACTION);
    slotBrush.geometry.dispose();
    slotBrush = trimmedSlot;
  } finally {
    wedgesGeo.dispose();
  }

  const cutOut = slotBrush.geometry.index
    ? slotBrush.geometry.toNonIndexed()
    : slotBrush.geometry;
  if (cutOut !== slotBrush.geometry) slotBrush.geometry.dispose();

  return {
    addGeo: prepGeometryForCSG(padNonIdx),
    cutGeo: prepGeometryForCSG(cutOut),
  };
}

function buildWallPoleMountBracket(pm: PoleMountMetrics): THREE.BufferGeometry {
  const pipeR = pm.pipeDiameter / 2;
  const zApex = pm.zCradleFront - pm.cradleCoreT;
  const zPipeCenter = zApex - pipeR;
  const sinTheta = Math.min(0.92, pm.halfArcX / pipeR);
  const theta = Math.asin(sinTheta);
  const zWingTip = zPipeCenter + Math.sqrt(Math.max(0.25, pipeR * pipeR - pm.halfArcX * pm.halfArcX));
  const zSideBack = pm.zCradleFront - 6.2;

  // 1. Rear pole cradle with circular pipe saddle matching pipeDiameter
  const cradleShape = new THREE.Shape();
  cradleShape.moveTo(-pm.saddleHalfW, -pm.zCradleFront);
  cradleShape.lineTo(pm.saddleHalfW, -pm.zCradleFront);
  cradleShape.lineTo(pm.saddleHalfW, -zSideBack);
  cradleShape.lineTo(pm.halfArcX, -zWingTip);
  cradleShape.absarc(0, -zPipeCenter, pipeR, -Math.PI / 2 + theta, -Math.PI / 2 - theta, true);
  cradleShape.lineTo(-pm.saddleHalfW, -zSideBack);
  cradleShape.closePath();

  const cradleH = pm.cradleTopY - pm.cradleBotY;
  const cradleRaw = new THREE.ExtrudeGeometry(cradleShape, {
    depth: cradleH,
    bevelEnabled: false,
    curveSegments: 22,
    steps: 1,
  });
  cradleRaw.rotateX(-Math.PI / 2);
  cradleRaw.translate(0, pm.cradleBotY, 0);
  const cradleNonIdx = cradleRaw.index ? cradleRaw.toNonIndexed() : cradleRaw;
  if (cradleNonIdx !== cradleRaw) cradleRaw.dispose();
  let bracketBrush = makeBrush(prepGeometryForCSG(cradleNonIdx));

  // 2. Subtract 3 horizontal 5mm zip-tie pass-through tunnels (45-deg self-supporting roofs)
  const slotH = 5.6;
  const zSlotFront = pm.zCradleFront - 2.0;
  const zSlotBack = pm.zCradleFront - 4.6;
  const zSlotMid = (zSlotFront + zSlotBack) / 2;
  const roofRise = 1.0;
  const margin = Math.max(3.2, (cradleH - pm.tieSlotCount * slotH) / (pm.tieSlotCount + 1));

  const tieParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < pm.tieSlotCount; i++) {
    const cy = pm.cradleBotY + margin * (i + 1) + slotH * (i + 0.5);
    const tShape = new THREE.Shape();
    tShape.moveTo(zSlotBack, cy - slotH / 2);
    tShape.lineTo(zSlotFront, cy - slotH / 2);
    tShape.lineTo(zSlotFront, cy + slotH / 2 - 0.25);
    tShape.lineTo(zSlotMid, cy + slotH / 2 + roofRise);
    tShape.lineTo(zSlotBack, cy + slotH / 2 - 0.25);
    tShape.closePath();
    tieParts.push(extrudeZYProfileAlongX(tShape, pm.saddleWidth + 4, 0, 1));
  }
  const tieCutsGeo = mergeGeometries(tieParts, false);
  tieParts.forEach((p) => p.dispose());
  try {
    const withSlots: Brush = csgEvaluator.evaluate(
      bracketBrush,
      makeBrush(tieCutsGeo),
      SUBTRACTION,
    );
    bracketBrush.geometry.dispose();
    bracketBrush = withSlots;
  } finally {
    tieCutsGeo.dispose();
  }

  // 3. Build matching male dovetail tongue + neck with 45-deg chevron top stop
  const slope = pm.undercut / pm.slotDepth;
  const shrinkX = pm.tolerance * Math.hypot(1, slope);
  const zTip = pm.zFloor - pm.tolerance;
  const tipHalfW = Math.max(2.0, pm.rootW / 2 - pm.tolerance * slope - shrinkX);
  const neckHalfW = Math.max(1.5, pm.mouthW / 2 - shrinkX);
  const zNeckIntoCradle = pm.zCradleFront - 0.45;

  const tongueShape = new THREE.Shape();
  tongueShape.moveTo(-tipHalfW, -zTip);
  tongueShape.lineTo(tipHalfW, -zTip);
  tongueShape.lineTo(neckHalfW, -pm.zMouth);
  tongueShape.lineTo(neckHalfW, -zNeckIntoCradle);
  tongueShape.lineTo(-neckHalfW, -zNeckIntoCradle);
  tongueShape.lineTo(-neckHalfW, -pm.zMouth);
  tongueShape.closePath();

  const tongueBotY = pm.railBotY + 0.25;
  const tonguePeakY = pm.peakY - pm.tolerance * 1.4;
  const tongueShoulderY = pm.shoulderY - pm.tolerance * 1.4;
  const tongueH = Math.max(4.0, tonguePeakY - tongueBotY);

  const tongueRaw = new THREE.ExtrudeGeometry(tongueShape, {
    depth: tongueH,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1,
  });
  tongueRaw.rotateX(-Math.PI / 2);
  tongueRaw.translate(0, tongueBotY, 0);
  const tongueNonIdx = tongueRaw.index ? tongueRaw.toNonIndexed() : tongueRaw;
  if (tongueNonIdx !== tongueRaw) tongueRaw.dispose();
  let tongueBrush = makeBrush(prepGeometryForCSG(tongueNonIdx));

  // Trim tongue top into matching 45-deg chevron
  const cutHalf = tipHalfW + 1.5;
  const cutTopY = tonguePeakY + 1.5;
  const trimDepth = zTip + 1.0 - (zNeckIntoCradle - 0.5);
  const trimParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1] as const) {
    const cShape = new THREE.Shape();
    if (side === 1) {
      cShape.moveTo(pm.apexHalf, tonguePeakY);
      cShape.lineTo(cutHalf, tongueShoulderY - (cutHalf - pm.rootW / 2));
      cShape.lineTo(cutHalf, cutTopY);
      cShape.lineTo(pm.apexHalf, cutTopY);
    } else {
      cShape.moveTo(-pm.apexHalf, tonguePeakY);
      cShape.lineTo(-pm.apexHalf, cutTopY);
      cShape.lineTo(-cutHalf, cutTopY);
      cShape.lineTo(-cutHalf, tongueShoulderY - (cutHalf - pm.rootW / 2));
    }
    cShape.closePath();
    const cRaw = new THREE.ExtrudeGeometry(cShape, {
      depth: trimDepth,
      bevelEnabled: false,
      curveSegments: 1,
      steps: 1,
    });
    cRaw.translate(0, 0, zNeckIntoCradle - 0.5);
    const cNonIdx = cRaw.index ? cRaw.toNonIndexed() : cRaw;
    if (cNonIdx !== cRaw) cRaw.dispose();
    trimParts.push(prepGeometryForCSG(cNonIdx));
  }
  const trimGeo = mergeGeometries(trimParts, false);
  trimParts.forEach((p) => p.dispose());
  try {
    const shapedTongue: Brush = csgEvaluator.evaluate(tongueBrush, makeBrush(trimGeo), SUBTRACTION);
    tongueBrush.geometry.dispose();
    tongueBrush = shapedTongue;
  } finally {
    trimGeo.dispose();
  }

  try {
    const fullBracket: Brush = csgEvaluator.evaluate(bracketBrush, tongueBrush, ADDITION);
    bracketBrush.geometry.dispose();
    bracketBrush = fullBracket;
  } finally {
    tongueBrush.geometry.dispose();
  }

  const out = bracketBrush.geometry.index
    ? bracketBrush.geometry.toNonIndexed()
    : bracketBrush.geometry;
  if (out !== bracketBrush.geometry) bracketBrush.geometry.dispose();
  if (pm.placement === 'left') out.rotateY(Math.PI / 2);
  else if (pm.placement === 'right') out.rotateY(-Math.PI / 2);
  return prepGeometryForCSG(out);
}

function buildBottomPoleMountBracket(pm: PoleMountMetrics): THREE.BufferGeometry {
  const pipeR = pm.pipeDiameter / 2;
  const cradleTopY = -pm.neckLen;
  const cradleApexY = cradleTopY - pm.cradleCoreT;
  const pipeCenterY = cradleApexY - pipeR;
  const sinTheta = Math.min(0.92, pm.halfArcX / pipeR);
  const theta = Math.asin(sinTheta);
  const yWingTip = pipeCenterY + Math.sqrt(Math.max(0.25, pipeR * pipeR - pm.halfArcX * pm.halfArcX));
  const ySideBottom = cradleTopY - 6.2;

  // 1. Lower pole cradle with circular saddle facing -Y
  const cradleShape = new THREE.Shape();
  cradleShape.moveTo(-pm.saddleHalfW, cradleTopY);
  cradleShape.lineTo(pm.saddleHalfW, cradleTopY);
  cradleShape.lineTo(pm.saddleHalfW, ySideBottom);
  cradleShape.lineTo(pm.halfArcX, yWingTip);
  cradleShape.absarc(0, pipeCenterY, pipeR, Math.PI / 2 - theta, Math.PI / 2 + theta, false);
  cradleShape.lineTo(-pm.saddleHalfW, ySideBottom);
  cradleShape.closePath();

  const cradleLenZ = pm.bottomCradleEndZ - pm.bottomCradleStartZ;
  const cradleRaw = new THREE.ExtrudeGeometry(cradleShape, {
    depth: cradleLenZ,
    bevelEnabled: false,
    curveSegments: 22,
    steps: 1,
  });
  cradleRaw.translate(0, 0, pm.bottomCradleStartZ);
  const cradleNonIdx = cradleRaw.index ? cradleRaw.toNonIndexed() : cradleRaw;
  if (cradleNonIdx !== cradleRaw) cradleRaw.dispose();
  let bracketBrush = makeBrush(prepGeometryForCSG(cradleNonIdx));

  // 2. Subtract 3 horizontal 5mm zip-tie tunnels along X (45-deg roofs pointing -Z so rotateX(PI) prints support-free)
  const slotLenZ = 5.6;
  const ySlotTop = cradleTopY - 2.0;
  const ySlotBot = cradleTopY - 4.6;
  const ySlotMid = (ySlotTop + ySlotBot) / 2;
  const roofRise = 1.0;
  const margin = Math.max(3.2, (cradleLenZ - pm.tieSlotCount * slotLenZ) / (pm.tieSlotCount + 1));

  const tieParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < pm.tieSlotCount; i++) {
    const cz = pm.bottomCradleStartZ + margin * (i + 1) + slotLenZ * (i + 0.5);
    const tShape = new THREE.Shape();
    tShape.moveTo(cz + slotLenZ / 2, ySlotBot);
    tShape.lineTo(cz + slotLenZ / 2, ySlotTop);
    tShape.lineTo(cz - slotLenZ / 2 + 0.25, ySlotTop);
    tShape.lineTo(cz - slotLenZ / 2 - roofRise, ySlotMid);
    tShape.lineTo(cz - slotLenZ / 2 + 0.25, ySlotBot);
    tShape.closePath();
    tieParts.push(extrudeZYProfileAlongX(tShape, pm.saddleWidth + 4, 0, 1));
  }
  const tieCutsGeo = mergeGeometries(tieParts, false);
  tieParts.forEach((p) => p.dispose());
  try {
    const withSlots: Brush = csgEvaluator.evaluate(
      bracketBrush,
      makeBrush(tieCutsGeo),
      SUBTRACTION,
    );
    bracketBrush.geometry.dispose();
    bracketBrush = withSlots;
  } finally {
    tieCutsGeo.dispose();
  }

  // 3. Matching male dovetail tongue pointing +Y with 45-deg chevron stop at -Z
  const slope = pm.undercut / pm.slotDepth;
  const shrinkX = pm.tolerance * Math.hypot(1, slope);
  const yTip = pm.slotDepth - pm.tolerance;
  const tipHalfW = Math.max(2.0, pm.rootW / 2 - pm.tolerance * slope - shrinkX);
  const neckHalfW = Math.max(1.5, pm.mouthW / 2 - shrinkX);
  const yNeckIntoCradle = cradleTopY - 0.45;
  const roofBevel = Math.min(1.1, pm.slotDepth * 0.25);

  const tongueShape = new THREE.Shape();
  tongueShape.moveTo(-neckHalfW, yNeckIntoCradle);
  tongueShape.lineTo(neckHalfW, yNeckIntoCradle);
  tongueShape.lineTo(neckHalfW, 0);
  tongueShape.lineTo(tipHalfW, yTip - roofBevel);
  tongueShape.lineTo(tipHalfW - roofBevel, yTip);
  tongueShape.lineTo(-tipHalfW + roofBevel, yTip);
  tongueShape.lineTo(-tipHalfW, yTip - roofBevel);
  tongueShape.lineTo(-neckHalfW, 0);
  tongueShape.closePath();

  const tongueStartZ = pm.bottomStopPeakZ + pm.tolerance * 1.4;
  const tongueShoulderZ = pm.bottomStopShoulderZ + pm.tolerance * 1.4;
  const tongueEndZ = pm.bottomOpenZ - 0.25;
  const tongueLen = Math.max(4.0, tongueEndZ - tongueStartZ);

  const tongueRaw = new THREE.ExtrudeGeometry(tongueShape, {
    depth: tongueLen,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1,
  });
  tongueRaw.translate(0, 0, tongueStartZ);
  const tongueNonIdx = tongueRaw.index ? tongueRaw.toNonIndexed() : tongueRaw;
  if (tongueNonIdx !== tongueRaw) tongueRaw.dispose();
  let tongueBrush = makeBrush(prepGeometryForCSG(tongueNonIdx));

  // Trim -Z end of tongue into matching 45-deg chevron nose
  const cutHalf = tipHalfW + 1.5;
  const trimParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1] as const) {
    const cShape = new THREE.Shape();
    if (side === 1) {
      cShape.moveTo(pm.apexHalf, -tongueStartZ);
      cShape.lineTo(cutHalf, -(tongueShoulderZ + (cutHalf - pm.rootW / 2)));
      cShape.lineTo(cutHalf, -(tongueStartZ - 1.5));
      cShape.lineTo(pm.apexHalf, -(tongueStartZ - 1.5));
    } else {
      cShape.moveTo(-pm.apexHalf, -tongueStartZ);
      cShape.lineTo(-pm.apexHalf, -(tongueStartZ - 1.5));
      cShape.lineTo(-cutHalf, -(tongueStartZ - 1.5));
      cShape.lineTo(-cutHalf, -(tongueShoulderZ + (cutHalf - pm.rootW / 2)));
    }
    cShape.closePath();
    const cRaw = new THREE.ExtrudeGeometry(cShape, {
      depth: yTip - yNeckIntoCradle + 2.0,
      bevelEnabled: false,
      curveSegments: 1,
      steps: 1,
    });
    cRaw.rotateX(-Math.PI / 2);
    cRaw.translate(0, yNeckIntoCradle - 0.5, 0);
    const cNonIdx = cRaw.index ? cRaw.toNonIndexed() : cRaw;
    if (cNonIdx !== cRaw) cRaw.dispose();
    trimParts.push(prepGeometryForCSG(cNonIdx));
  }
  const trimGeo = mergeGeometries(trimParts, false);
  trimParts.forEach((p) => p.dispose());
  try {
    const shapedTongue: Brush = csgEvaluator.evaluate(tongueBrush, makeBrush(trimGeo), SUBTRACTION);
    tongueBrush.geometry.dispose();
    tongueBrush = shapedTongue;
  } finally {
    trimGeo.dispose();
  }

  try {
    const fullBracket: Brush = csgEvaluator.evaluate(bracketBrush, tongueBrush, ADDITION);
    bracketBrush.geometry.dispose();
    bracketBrush = fullBracket;
  } finally {
    tongueBrush.geometry.dispose();
  }

  const out = bracketBrush.geometry.index
    ? bracketBrush.geometry.toNonIndexed()
    : bracketBrush.geometry;
  if (out !== bracketBrush.geometry) bracketBrush.geometry.dispose();
  return prepGeometryForCSG(out);
}

function buildPoleMountBracket(pm: PoleMountMetrics): THREE.BufferGeometry {
  if (pm.placement === 'bottom') {
    return buildBottomPoleMountBracket(pm);
  }
  return buildWallPoleMountBracket(pm);
}

/**
 * Builds the complete parametric Box + Lid CSG geometries synchronously.
 */
export function buildParametricBox(
  config: BoxConfig,
  onAsyncAssetReady: () => void,
): BuiltBoxResult {
  const t0 = performance.now();
  const csgWarnings: string[] = [];

  const w = Math.max(20, config.width);
  const d = Math.max(20, config.depth);
  const h = Math.max(10, config.height);
  const wall = Math.max(0.8, Math.min(config.wallThickness, Math.min(w, d) / 3));
  const bottom = Math.max(0.8, Math.min(config.bottomThickness, h - 2));
  const cornerR = Math.max(0, Math.min(config.cornerRadius, Math.min(w, d) / 2 - 0.5));

  const safeConfig: BoxConfig = {
    ...config,
    width: w,
    depth: d,
    height: h,
    wallThickness: wall,
    bottomThickness: bottom,
    cornerRadius: cornerR,
  };

  // 1. Box outer shell (+ optional bottom mounting flanges) minus inner cavity
  const lugParts = buildMountingLugsParts(safeConfig);
  const outerYStart = lugParts ? Math.min(lugParts.thickness * 0.5, bottom * 0.5) : 0;
  const outerGeo = createExtrudedPlate(w, d, h - outerYStart, cornerR, outerYStart, 12);
  let outerBrush = makeBrush(outerGeo);
  outerGeo.dispose();

  if (lugParts) {
    try {
      const withPlate: Brush = csgEvaluator.evaluate(
        outerBrush,
        makeBrush(lugParts.plateGeo),
        ADDITION,
      );
      outerBrush.geometry.dispose();
      outerBrush = withPlate;
    } catch {
      csgWarnings.push('Не вдалося додати монтажні провушини');
    } finally {
      lugParts.plateGeo.dispose();
    }

    if (lugParts.gussetGeo) {
      try {
        const withGussets: Brush = csgEvaluator.evaluate(
          outerBrush,
          makeBrush(lugParts.gussetGeo),
          ADDITION,
        );
        outerBrush.geometry.dispose();
        outerBrush = withGussets;
      } catch {
        csgWarnings.push('Не вдалося додати ребра посилення провушин');
      } finally {
        lugParts.gussetGeo.dispose();
      }
    }
  }

  const innerW = Math.max(4, w - 2 * wall);
  const innerD = Math.max(4, d - 2 * wall);
  const innerR = Math.max(0.1, cornerR - wall);
  const cavityGeo = createExtrudedPlate(innerW, innerD, h - bottom + 4, innerR, bottom, 12);

  let boxBrush = csgEvaluator.evaluate(outerBrush, makeBrush(cavityGeo), SUBTRACTION);
  outerBrush.geometry.dispose();
  cavityGeo.dispose();

  const tol = Math.max(0.05, Math.min(safeConfig.lid.tolerance, 1.5));
  const lipH = Math.max(2.0, Math.min(safeConfig.lid.lipHeight, h - bottom - 1));
  const lipWall = Math.min(2.0, Math.max(1.0, wall * 0.75));
  const lipOutW = Math.max(4, innerW - 2 * tol);
  const lipOutD = Math.max(4, innerD - 2 * tol);
  const lipOutR = Math.max(0.1, innerR - tol);

  // Snap-latch geometry specs (shared by both box windows and lid tabs)
  const straightZ = Math.max(8, d - 2 * cornerR - 4);
  const latchZPositions =
    straightZ >= 52 ? [-straightZ * 0.28, straightZ * 0.28] : [0];
  const latchLen =
    straightZ >= 52
      ? Math.min(14, straightZ * 0.22)
      : Math.min(14, straightZ * 0.55);
  const latchY = h - lipH * 0.55;
  const lugHeight = Math.min(2.0, Math.max(1.2, lipH * 0.28));
  const lugDepth = Math.min(1.15, Math.max(0.6, wall * 0.48));

  // Optional finger notch on front top rim for inset/snap lids
  if (
    (safeConfig.lid.type === 'inset' || safeConfig.lid.type === 'snap') &&
    safeConfig.lid.fingerNotch
  ) {
    const notchW = Math.min(18, innerW * 0.35);
    const notchH = Math.min(3.5, Math.max(2, safeConfig.lid.thickness));
    const notchGeo = new THREE.BoxGeometry(notchW, notchH * 2, wall + 4);
    notchGeo.translate(0, h, d / 2 - wall / 2);
    const next: Brush = csgEvaluator.evaluate(boxBrush, makeBrush(notchGeo), SUBTRACTION);
    boxBrush.geometry.dispose();
    notchGeo.dispose();
    boxBrush = next;
  }

  // Matching snap-latch windows on Left & Right box walls when lid type is 'snap'
  if (safeConfig.lid.type === 'snap') {
    const winW = wall + 2.4;
    const winH = lugHeight + tol * 2;
    const winL = latchLen + tol * 2;
    for (const side of [-1, 1] as const) {
      for (const zPos of latchZPositions) {
        const winGeo = new THREE.BoxGeometry(winW, winH, winL);
        winGeo.translate(side * (w / 2 - wall / 2), latchY, zPos);
        try {
          const next: Brush = csgEvaluator.evaluate(boxBrush, makeBrush(winGeo), SUBTRACTION);
          boxBrush.geometry.dispose();
          boxBrush = next;
        } catch {
          csgWarnings.push('Не вдалося вирізати паз защіпки у стінці');
        } finally {
          winGeo.dispose();
        }
      }
    }
  }

  // Rear clevis hinges + front clasp groove when lid type is 'hinged'
  const hingeMetrics = getHingeMetrics(safeConfig);
  if (hingeMetrics.enabled) {
    const hingedBox = buildHingedBoxFeatures(safeConfig, hingeMetrics);
    try {
      const withHinges: Brush = csgEvaluator.evaluate(
        boxBrush,
        makeBrush(hingedBox.addGeo),
        ADDITION,
      );
      boxBrush.geometry.dispose();
      boxBrush = withHinges;
    } catch {
      csgWarnings.push('Не вдалося додати петлі шарніра на корпус');
    } finally {
      hingedBox.addGeo.dispose();
    }

    try {
      const withGroove: Brush = csgEvaluator.evaluate(
        boxBrush,
        makeBrush(hingedBox.cutGeo),
        SUBTRACTION,
      );
      boxBrush.geometry.dispose();
      boxBrush = withGroove;
    } catch {
      csgWarnings.push('Не вдалося вирізати передній паз замка');
    } finally {
      hingedBox.cutGeo.dispose();
    }
  }

  // Rear/Side/Bottom slide-on dovetail pocket when Pole / Mast Mount is enabled
  const poleMetrics = getPoleMountMetrics(safeConfig);
  let bottomSlotCutGeo: THREE.BufferGeometry | null = null;
  if (poleMetrics.enabled) {
    if (poleMetrics.placement === 'bottom') {
      const bottomParts = buildBottomBoxPoleParts(safeConfig, poleMetrics);
      bottomSlotCutGeo = bottomParts.cutGeo;
      try {
        const withPad: Brush = csgEvaluator.evaluate(
          boxBrush,
          makeBrush(bottomParts.addGeo),
          ADDITION,
        );
        boxBrush.geometry.dispose();
        boxBrush = withPad;
      } catch {
        csgWarnings.push('Не вдалося додати основу паза кріплення на дно');
      } finally {
        bottomParts.addGeo.dispose();
      }
    } else {
      const pocketGeo = buildWallBoxPolePocket(safeConfig, poleMetrics);
      try {
        const withPocket: Brush = csgEvaluator.evaluate(boxBrush, makeBrush(pocketGeo), ADDITION);
        boxBrush.geometry.dispose();
        boxBrush = withPocket;
      } catch {
        csgWarnings.push('Не вдалося додати паз кріплення на щоглу');
      } finally {
        pocketGeo.dispose();
      }
    }
  }

  // Lid-lip clearance ring used to carve stepped slots in dividers for inset/snap/hinged lids
  let lipClearanceBrush: Brush | null = null;
  const effectiveLipH =
    safeConfig.lid.type === 'hinged' ? Math.min(2.2, Math.max(1.4, lipH * 0.45)) : lipH;
  if (
    safeConfig.lid.type === 'inset' ||
    safeConfig.lid.type === 'snap' ||
    safeConfig.lid.type === 'hinged'
  ) {
    const clearInW = lipOutW - 2 * lipWall - 2 * tol;
    const clearInD = lipOutD - 2 * lipWall - 2 * tol;
    const clearInR = Math.max(0.1, lipOutR - lipWall - tol);
    if (clearInW >= 2 && clearInD >= 2) {
      const ringGeo = createHollowFrame(
        innerW + 2,
        innerD + 2,
        Math.max(0.1, innerR),
        clearInW,
        clearInD,
        clearInR,
        effectiveLipH + tol + 2.5,
        h - effectiveLipH - tol,
        12,
      );
      lipClearanceBrush = makeBrush(ringGeo);
    }
  }

  // 2. Internal Dividers (with automatic cutouts for inset/snap/hinged lid lips)
  for (const div of safeConfig.dividers) {
    let divGeo = buildDividerGeometry(div, safeConfig);
    if (!divGeo) continue;

    if (lipClearanceBrush && bottom + div.height > h - effectiveLipH - tol) {
      try {
        const divBrush = makeBrush(divGeo);
        const slotted: Brush = csgEvaluator.evaluate(divBrush, lipClearanceBrush, SUBTRACTION);
        divGeo.dispose();
        divGeo = slotted.geometry;
      } catch {
        // Fallback to unslotted divider if CSG fails on edge case
      }
    }

    try {
      const next: Brush = csgEvaluator.evaluate(boxBrush, makeBrush(divGeo), ADDITION);
      boxBrush.geometry.dispose();
      boxBrush = next;
    } catch {
      csgWarnings.push(`Не вдалося об'єднати перегородку «${div.label}»`);
    } finally {
      divGeo.dispose();
    }
  }

  if (lipClearanceBrush) {
    lipClearanceBrush.geometry.dispose();
  }

  // Carve bottom pole-mount dovetail slot after dividers so central dividers never fill the slot
  if (bottomSlotCutGeo) {
    try {
      const withSlot: Brush = csgEvaluator.evaluate(
        boxBrush,
        makeBrush(bottomSlotCutGeo),
        SUBTRACTION,
      );
      boxBrush.geometry.dispose();
      boxBrush = withSlot;
    } catch {
      csgWarnings.push('Не вдалося вирізати паз кріплення на дні');
    } finally {
      bottomSlotCutGeo.dispose();
    }
  }

  // 3. Box Holes (front, back, left, right, bottom)
  for (const hole of safeConfig.holes) {
    if (hole.surface === 'lid') continue;
    const cutterGeo = buildHoleCutterGeometry(hole, safeConfig);
    try {
      const next: Brush = csgEvaluator.evaluate(boxBrush, makeBrush(cutterGeo), SUBTRACTION);
      boxBrush.geometry.dispose();
      boxBrush = next;
    } catch {
      csgWarnings.push(`Не вдалося вирізати отвір «${hole.label}»`);
    } finally {
      cutterGeo.dispose();
    }
  }

  // 4. Box Wall Decorations (front, back, left, right)
  for (const deco of safeConfig.decorations) {
    if (deco.surface === 'lid') continue;
    const built = buildDecorationBrushGeometry(deco, safeConfig, onAsyncAssetReady);
    if (!built) continue;
    if (built.clampedWarning) csgWarnings.push(built.clampedWarning);
    try {
      const op = deco.mode === 'emboss' ? ADDITION : SUBTRACTION;
      const next: Brush = csgEvaluator.evaluate(boxBrush, makeBrush(built.geometry), op);
      boxBrush.geometry.dispose();
      boxBrush = next;
    } catch {
      csgWarnings.push(`Проблема CSG з елементом на стінці «${deco.surface}»`);
    } finally {
      built.geometry.dispose();
    }
  }

  // 5. Lid Geometry
  let lidBrush: Brush | null = null;
  let lidClosedOffsetY = 0;

  if (safeConfig.lid.type !== 'none') {
    const lidT = Math.max(1.0, safeConfig.lid.thickness);

    if (safeConfig.lid.type === 'slip') {
      const slipOutW = w + 2 * wall + 2 * tol;
      const slipOutD = d + 2 * wall + 2 * tol;
      const slipOutR = cornerR + wall + tol;
      const slipInW = w + 2 * tol;
      const slipInD = d + 2 * tol;
      const slipInR = cornerR + tol;

      const topY = h + tol;
      const topPlate = createExtrudedPlate(slipOutW, slipOutD, lidT, slipOutR, topY, 12);
      const skirtEmbed = Math.min(0.6, lidT * 0.4);
      const skirtGeo = createHollowFrame(
        slipOutW,
        slipOutD,
        slipOutR,
        slipInW,
        slipInD,
        slipInR,
        lipH + tol + skirtEmbed,
        h - lipH,
        12,
      );

      lidBrush = csgEvaluator.evaluate(makeBrush(topPlate), makeBrush(skirtGeo), ADDITION);
      topPlate.dispose();
      skirtGeo.dispose();
      lidClosedOffsetY = h + tol;
    } else if (safeConfig.lid.type === 'hinged') {
      const topPlate = createExtrudedPlate(w, d, lidT, cornerR, h, 12);
      lidBrush = makeBrush(topPlate);
      topPlate.dispose();

      // Shallow alignment rim inside lid with extra rear arc-swing clearance
      const alignH = Math.min(2.2, Math.max(1.4, lipH * 0.45));
      const alignOutW = Math.max(4, lipOutW - 0.3);
      const alignOutD = Math.max(4, lipOutD - 0.7);
      const alignOutR = Math.max(0.1, lipOutR - 0.35);
      const alignInW = Math.max(2, alignOutW - 2 * lipWall);
      const alignInD = Math.max(2, alignOutD - 2 * lipWall);
      const alignInR = Math.max(0.1, alignOutR - lipWall);
      const alignEmbed = Math.min(0.6, lidT * 0.4);

      if (alignInW >= 2 && alignInD >= 2) {
        const alignGeo = createHollowFrame(
          alignOutW,
          alignOutD,
          alignOutR,
          alignInW,
          alignInD,
          alignInR,
          alignH + alignEmbed,
          h - alignH,
          12,
        );
        alignGeo.translate(0, 0, 0.25);
        try {
          const withAlign: Brush = csgEvaluator.evaluate(lidBrush, makeBrush(alignGeo), ADDITION);
          lidBrush.geometry.dispose();
          lidBrush = withAlign;
        } catch {
          // Keep flat lid plate if alignment rim fails on tiny sizes
        } finally {
          alignGeo.dispose();
        }
      }

      const hingedLidGeo = buildHingedLidFeatures(safeConfig, hingeMetrics);
      try {
        const withHingeLid: Brush = csgEvaluator.evaluate(
          lidBrush,
          makeBrush(hingedLidGeo),
          ADDITION,
        );
        lidBrush.geometry.dispose();
        lidBrush = withHingeLid;
      } catch {
        csgWarnings.push('Не вдалося додати шарнір і защіпку на кришку');
      } finally {
        hingedLidGeo.dispose();
      }
      lidClosedOffsetY = h;
    } else {
      // 'inset' or 'snap'
      const topPlate = createExtrudedPlate(w, d, lidT, cornerR, h, 12);
      const lipInW = Math.max(2, lipOutW - 2 * lipWall);
      const lipInD = Math.max(2, lipOutD - 2 * lipWall);
      const lipInR = Math.max(0.1, lipOutR - lipWall);
      const lipEmbed = Math.min(0.6, lidT * 0.4);

      const lipGeo = createHollowFrame(
        lipOutW,
        lipOutD,
        lipOutR,
        lipInW,
        lipInD,
        lipInR,
        lipH + lipEmbed,
        h - lipH,
        12,
      );
      lidBrush = csgEvaluator.evaluate(makeBrush(topPlate), makeBrush(lipGeo), ADDITION);
      topPlate.dispose();
      lipGeo.dispose();

      // Add tapered snap-latch hooks on left and right sides of the inner lip
      if (safeConfig.lid.type === 'snap') {
        const embedX = 0.35;
        for (const side of [-1, 1] as const) {
          for (const zPos of latchZPositions) {
            // Trapezoidal snap hook profile: 90° top lock shelf, 45° bottom lead-in ramp
            const hookShape = new THREE.Shape();
            const halfH = lugHeight / 2;
            const rampBase = halfH + lugDepth * 0.9;
            if (side === 1) {
              hookShape.moveTo(-embedX, -rampBase);
              hookShape.lineTo(0, -rampBase);
              hookShape.lineTo(lugDepth, -halfH * 0.4);
              hookShape.lineTo(lugDepth, halfH);
              hookShape.lineTo(-embedX, halfH);
            } else {
              hookShape.moveTo(embedX, -rampBase);
              hookShape.lineTo(embedX, halfH);
              hookShape.lineTo(-lugDepth, halfH);
              hookShape.lineTo(-lugDepth, -halfH * 0.4);
              hookShape.lineTo(0, -rampBase);
            }
            hookShape.closePath();

            const hookGeo = new THREE.ExtrudeGeometry(hookShape, {
              depth: latchLen,
              bevelEnabled: false,
              curveSegments: 1,
              steps: 1,
            });
            hookGeo.translate(side * (lipOutW / 2), latchY, zPos - latchLen / 2);

            try {
              const next: Brush = csgEvaluator.evaluate(
                lidBrush,
                makeBrush(prepGeometryForCSG(hookGeo)),
                ADDITION,
              );
              lidBrush.geometry.dispose();
              lidBrush = next;
            } catch {
              csgWarnings.push('Не вдалося додати язичок защіпки на кришку');
            } finally {
              hookGeo.dispose();
            }
          }
        }
      }
      lidClosedOffsetY = h;
    }

    // Lid holes
    for (const hole of safeConfig.holes) {
      if (hole.surface !== 'lid' || !lidBrush) continue;
      const cutterGeo = buildHoleCutterGeometry(hole, safeConfig);
      try {
        const next: Brush = csgEvaluator.evaluate(lidBrush, makeBrush(cutterGeo), SUBTRACTION);
        lidBrush.geometry.dispose();
        lidBrush = next;
      } catch {
        csgWarnings.push(`Не вдалося вирізати отвір у кришці «${hole.label}»`);
      } finally {
        cutterGeo.dispose();
      }
    }

    // Lid text & logos
    for (const deco of safeConfig.decorations) {
      if (deco.surface !== 'lid' || !lidBrush) continue;
      const built = buildDecorationBrushGeometry(deco, safeConfig, onAsyncAssetReady);
      if (!built) continue;
      if (built.clampedWarning) csgWarnings.push(built.clampedWarning);
      try {
        const op = deco.mode === 'emboss' ? ADDITION : SUBTRACTION;
        const next: Brush = csgEvaluator.evaluate(lidBrush, makeBrush(built.geometry), op);
        lidBrush.geometry.dispose();
        lidBrush = next;
      } catch {
        csgWarnings.push(`Проблема CSG з текстом/логотипом на кришці`);
      } finally {
        built.geometry.dispose();
      }
    }
  }

  // Build detachable pole/mast mount bracket if enabled
  let poleMountRawGeo: THREE.BufferGeometry | null = null;
  if (poleMetrics.enabled) {
    try {
      poleMountRawGeo = buildPoleMountBracket(poleMetrics);
    } catch {
      csgWarnings.push('Не вдалося згенерувати зйомне кріплення на щоглу');
    }
  }

  // Repair CSG meshes into strictly watertight 2-manifold geometry before volume & STL export
  const repairedBoxGeo = repairManifoldGeometry(boxBrush.geometry);
  boxBrush.geometry.dispose();

  let repairedLidGeo: THREE.BufferGeometry | null = null;
  if (lidBrush) {
    repairedLidGeo = repairManifoldGeometry(lidBrush.geometry);
    lidBrush.geometry.dispose();
  }

  let repairedPoleMountGeo: THREE.BufferGeometry | null = null;
  if (poleMountRawGeo) {
    repairedPoleMountGeo = repairManifoldGeometry(poleMountRawGeo);
    poleMountRawGeo.dispose();
  }

  // Compute physical volume (mm³ -> cm³) before creasing
  let volMm3 = 0;
  try {
    volMm3 += Math.abs(computeMeshVolume(repairedBoxGeo));
    if (repairedLidGeo) {
      volMm3 += Math.abs(computeMeshVolume(repairedLidGeo));
    }
    if (repairedPoleMountGeo) {
      volMm3 += Math.abs(computeMeshVolume(repairedPoleMountGeo));
    }
  } catch {
    volMm3 = 0;
  }

  // Apply crisp creased normals for studio PBR lighting & STL export
  const finalBoxGeo = toCreasedNormals(repairedBoxGeo, Math.PI / 5);
  repairedBoxGeo.dispose();
  finalBoxGeo.computeBoundingBox();
  finalBoxGeo.computeBoundingSphere();

  let finalLidGeo: THREE.BufferGeometry | null = null;
  if (repairedLidGeo) {
    finalLidGeo = toCreasedNormals(repairedLidGeo, Math.PI / 5);
    repairedLidGeo.dispose();
    finalLidGeo.computeBoundingBox();
    finalLidGeo.computeBoundingSphere();
  }

  let finalPoleMountGeo: THREE.BufferGeometry | null = null;
  if (repairedPoleMountGeo) {
    finalPoleMountGeo = toCreasedNormals(repairedPoleMountGeo, Math.PI / 5);
    repairedPoleMountGeo.dispose();
    finalPoleMountGeo.computeBoundingBox();
    finalPoleMountGeo.computeBoundingSphere();
  }

  const boxTriangles = countTriangles(finalBoxGeo);
  const lidTriangles = countTriangles(finalLidGeo);
  const poleMountTriangles = countTriangles(finalPoleMountGeo);
  const volumeCm3 = volMm3 / 1000;
  const estimatedGrams = volumeCm3 * 1.24; // Standard PLA density ~1.24 g/cm³

  return {
    boxGeometry: finalBoxGeo,
    lidGeometry: finalLidGeo,
    poleMountGeometry: finalPoleMountGeo,
    lidClosedOffsetY,
    stats: {
      boxTriangles,
      lidTriangles,
      poleMountTriangles,
      totalTriangles: boxTriangles + lidTriangles + poleMountTriangles,
      volumeCm3,
      estimatedGrams,
      buildTimeMs: Math.round(performance.now() - t0),
      csgWarnings,
    },
  };
}
