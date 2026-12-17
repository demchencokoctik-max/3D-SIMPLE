import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { resolveCanvasFontSpec } from './fonts';

interface Point2D {
  x: number;
  y: number;
}

const textCache = new Map<string, THREE.Shape[]>();
const svgCache = new Map<string, THREE.Shape[]>();
const rasterCache = new Map<string, THREE.Shape[]>();
const rasterPending = new Set<string>();
const fontLoadingPending = new Set<string>();

function signedArea(pts: Point2D[]): number {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    area += p1.x * p2.y - p2.x * p1.y;
  }
  return area * 0.5;
}

function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function removeCollinear(pts: Point2D[]): Point2D[] {
  if (pts.length < 3) return pts;
  const out: Point2D[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    if (Math.abs(dx1 * dy2 - dy1 * dx2) > 1e-6) {
      out.push(curr);
    }
  }
  return out.length >= 3 ? out : pts;
}

function chaikinClosed(pts: Point2D[], iterations = 1): Point2D[] {
  let current = pts;
  for (let iter = 0; iter < iterations; iter++) {
    const next: Point2D[] = [];
    const n = current.length;
    for (let i = 0; i < n; i++) {
      const p0 = current[i];
      const p1 = current[(i + 1) % n];
      next.push({
        x: p0.x * 0.75 + p1.x * 0.25,
        y: p0.y * 0.75 + p1.y * 0.25,
      });
      next.push({
        x: p0.x * 0.25 + p1.x * 0.75,
        y: p0.y * 0.25 + p1.y * 0.75,
      });
    }
    current = next;
  }
  return current;
}

function perpDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function douglasPeuckerOpen(pts: Point2D[], epsilon: number): Point2D[] {
  if (pts.length <= 2) return pts;
  let maxDist = 0;
  let maxIdx = 0;
  const end = pts.length - 1;
  for (let i = 1; i < end; i++) {
    const d = perpDist(pts[i], pts[0], pts[end]);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = douglasPeuckerOpen(pts.slice(0, maxIdx + 1), epsilon);
    const right = douglasPeuckerOpen(pts.slice(maxIdx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[end]];
}

function simplifyClosedPolygon(pts: Point2D[], epsilon: number): Point2D[] {
  if (pts.length <= 4) return pts;
  const half = Math.floor(pts.length / 2);
  const firstHalf = douglasPeuckerOpen(pts.slice(0, half + 1), epsilon);
  const secondHalf = douglasPeuckerOpen(pts.slice(half).concat([pts[0]]), epsilon);
  const combined = firstHalf.slice(0, -1).concat(secondHalf.slice(0, -1));
  return combined.length >= 3 ? combined : pts;
}

/**
 * Extracts closed contours in Y-up coordinates from a binary pixel grid.
 * Outer loops have positive signed area (CCW); hole loops have negative signed area (CW).
 */
function traceBinaryGridContours(
  grid: Uint8Array,
  width: number,
  height: number,
): Point2D[][] {
  // Directed edges stored by start vertex key -> array of end vertex coords & directions
  // Direction: 0=right(+x), 1=up(+y), 2=left(-x), 3=down(-y)
  interface DirEdge {
    sx: number;
    sy: number;
    ex: number;
    ey: number;
    dir: number;
    used: boolean;
  }

  const edges: DirEdge[] = [];
  const byStart = new Map<number, DirEdge[]>();

  const stride = width + 2;
  const keyOf = (vx: number, vy: number) => vy * stride + vx;

  const addEdge = (sx: number, sy: number, ex: number, ey: number, dir: number) => {
    const edge: DirEdge = { sx, sy, ex, ey, dir, used: false };
    edges.push(edge);
    const k = keyOf(sx, sy);
    let list = byStart.get(k);
    if (!list) {
      list = [];
      byStart.set(k, list);
    }
    list.push(edge);
  };

  // Scan pixels in canvas order (cy down), convert to Y-up vertex coords (vy = height - cy)
  const isSolid = (cx: number, cy: number): boolean => {
    if (cx < 0 || cx >= width || cy < 0 || cy >= height) return false;
    return grid[cy * width + cx] === 1;
  };

  for (let cy = 0; cy < height; cy++) {
    for (let cx = 0; cx < width; cx++) {
      if (!isSolid(cx, cy)) continue;
      // Pixel occupies [cx, cx+1] x [vyBottom, vyTop] in Y-up
      const vyTop = height - cy;
      const vyBottom = vyTop - 1;
      // Bottom neighbor in Y-up is cy + 1 in Y-down
      if (!isSolid(cx, cy + 1)) {
        addEdge(cx, vyBottom, cx + 1, vyBottom, 0); // right
      }
      // Right neighbor
      if (!isSolid(cx + 1, cy)) {
        addEdge(cx + 1, vyBottom, cx + 1, vyTop, 1); // up
      }
      // Top neighbor in Y-up is cy - 1 in Y-down
      if (!isSolid(cx, cy - 1)) {
        addEdge(cx + 1, vyTop, cx, vyTop, 2); // left
      }
      // Left neighbor
      if (!isSolid(cx - 1, cy)) {
        addEdge(cx, vyTop, cx, vyBottom, 3); // down
      }
    }
  }

  const loops: Point2D[][] = [];

  for (const startEdge of edges) {
    if (startEdge.used) continue;
    const loop: Point2D[] = [];
    let curr: DirEdge | undefined = startEdge;
    let guard = 0;

    while (curr && !curr.used && guard < edges.length + 10) {
      guard++;
      curr.used = true;
      loop.push({ x: curr.sx, y: curr.sy });

      if (curr.ex === startEdge.sx && curr.ey === startEdge.sy && loop.length >= 3) {
        break;
      }

      const candidates = byStart.get(keyOf(curr.ex, curr.ey));
      if (!candidates || candidates.length === 0) {
        curr = undefined;
        break;
      }

      const unused = candidates.filter((e) => !e.used);
      if (unused.length === 0) {
        curr = undefined;
        break;
      }

      if (unused.length === 1) {
        curr = unused[0];
      } else {
        // Resolve diagonal pinch consistently by preferring right-most turn
        // (keeps solid interior strictly to the left of each directed edge)
        const rightTurnDir: number = (curr.dir + 3) % 4;
        const straightDir: number = curr.dir;
        curr =
          unused.find((e) => e.dir === rightTurnDir) ||
          unused.find((e) => e.dir === straightDir) ||
          unused[0];
      }
    }

    if (loop.length >= 4) {
      const cleaned = removeCollinear(loop);
      const smoothed = chaikinClosed(cleaned, 1);
      const simplified = simplifyClosedPolygon(smoothed, 0.35);
      if (simplified.length >= 3 && Math.abs(signedArea(simplified)) > 2.5) {
        loops.push(simplified);
      }
    }
  }

  return loops;
}

function loopsToCenteredShapes(loops: Point2D[][], targetHeight: number, fitWidthOnly = false): THREE.Shape[] {
  if (loops.length === 0) return [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const loop of loops) {
    for (const p of loop) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  const rawW = Math.max(1e-3, maxX - minX);
  const rawH = Math.max(1e-3, maxY - minY);
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const scale = fitWidthOnly
    ? targetHeight / Math.max(rawW, rawH)
    : targetHeight / rawH;

  const outers: { pts: Point2D[]; area: number; shape: THREE.Shape }[] = [];
  const holes: { pts: Point2D[]; area: number }[] = [];

  for (const rawLoop of loops) {
    const scaled = rawLoop.map((p) => ({
      x: (p.x - cx) * scale,
      y: (p.y - cy) * scale,
    }));
    const area = signedArea(scaled);
    if (area > 0) {
      const shape = new THREE.Shape();
      shape.moveTo(scaled[0].x, scaled[0].y);
      for (let i = 1; i < scaled.length; i++) {
        shape.lineTo(scaled[i].x, scaled[i].y);
      }
      shape.closePath();
      outers.push({ pts: scaled, area, shape });
    } else if (area < 0) {
      holes.push({ pts: scaled, area });
    }
  }

  // Sort outer shapes ascending by area so each hole binds to its tightest enclosing outer shape
  outers.sort((a, b) => a.area - b.area);

  for (const hole of holes) {
    const testPt = hole.pts[0];
    for (const outer of outers) {
      if (Math.abs(hole.area) < outer.area && pointInPolygon(testPt, outer.pts)) {
        const path = new THREE.Path();
        path.moveTo(hole.pts[0].x, hole.pts[0].y);
        for (let i = 1; i < hole.pts.length; i++) {
          path.lineTo(hole.pts[i].x, hole.pts[i].y);
        }
        path.closePath();
        outer.shape.holes.push(path);
        break;
      }
    }
  }

  return outers.map((o) => o.shape);
}

/**
 * Generates centered 3D-extrudable THREE.Shape[] for arbitrary Unicode/Cyrillic text.
 */
export function textToShapes(
  text: string,
  fontFamily: string,
  fontWeight: string,
  targetHeightMm: number,
  onReady?: () => void,
): THREE.Shape[] {
  const clean = text.trim();
  if (!clean) return [];

  const pxSize = 110;
  const { cssFont, effectiveWeight } = resolveCanvasFontSpec(fontFamily, fontWeight, pxSize);
  const cacheKey = `${clean}|${fontFamily}|${effectiveWeight}|${targetHeightMm.toFixed(2)}`;
  const cached = textCache.get(cacheKey);
  if (cached) return cached;

  if (typeof document !== 'undefined' && document.fonts) {
    const checkSpec = `${effectiveWeight} 24px "${fontFamily}"`;
    const fontKey = `${fontFamily}:${effectiveWeight}`;
    if (!document.fonts.check(checkSpec) && !fontLoadingPending.has(fontKey)) {
      fontLoadingPending.add(fontKey);
      document.fonts
        .load(checkSpec)
        .then(() => {
          fontLoadingPending.delete(fontKey);
          for (const key of Array.from(textCache.keys())) {
            if (key.includes(`|${fontFamily}|`)) {
              textCache.delete(key);
            }
          }
          onReady?.();
        })
        .catch(() => {
          fontLoadingPending.delete(fontKey);
        });
    }
  }

  const fontSpec = cssFont;

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) return [];
  mCtx.font = fontSpec;

  const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];

  const lineMetrics = lines.map((l) => mCtx.measureText(l));
  const maxTextW = Math.max(...lineMetrics.map((m) => m.width), pxSize);
  const lineHeightPx = Math.round(pxSize * 1.18);

  const pad = 16;
  const cw = Math.min(2048, Math.ceil(maxTextW + pad * 2));
  const ch = Math.min(1024, Math.ceil(lines.length * lineHeightPx + pad * 2));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = '#ffffff';
  ctx.font = fontSpec;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';

  lines.forEach((line, idx) => {
    ctx.fillText(line, cw / 2, pad + idx * lineHeightPx);
  });

  const img = ctx.getImageData(0, 0, cw, ch);
  const data = img.data;

  // Find tight bounding box
  let minX = cw;
  let maxX = 0;
  let minY = ch;
  let maxY = 0;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (data[(y * cw + x) * 4 + 3] >= 112) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) return [];

  const cropW = maxX - minX + 3;
  const cropH = maxY - minY + 3;
  const grid = new Uint8Array(cropW * cropH);

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (data[(y * cw + x) * 4 + 3] >= 112) {
        grid[(y - minY + 1) * cropW + (x - minX + 1)] = 1;
      }
    }
  }

  const loops = traceBinaryGridContours(grid, cropW, cropH);
  const shapes = loopsToCenteredShapes(loops, targetHeightMm, false);

  if (textCache.size > 80) textCache.clear();
  textCache.set(cacheKey, shapes);
  return shapes;
}

/**
 * Parses an SVG markup string into centered THREE.Shape[] scaled to targetSizeMm.
 */
export function svgToShapes(svgMarkup: string, targetSizeMm: number): THREE.Shape[] {
  const key = `${svgMarkup.length}:${svgMarkup.slice(0, 120)}:${targetSizeMm.toFixed(2)}`;
  const cached = svgCache.get(key);
  if (cached) return cached;

  const loader = new SVGLoader();
  const parsed = loader.parse(svgMarkup);

  const rawShapes: THREE.Shape[] = [];
  for (const path of parsed.paths) {
    const shapes = SVGLoader.createShapes(path);
    for (const s of shapes) {
      rawShapes.push(s);
    }
  }

  if (rawShapes.length === 0) return [];

  // Compute bounds after Y-flip (SVG is Y-down, Three.js is Y-up)
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const sampled = rawShapes.map((s) => {
    const outerPts = s.getPoints(16).map((p) => ({ x: p.x, y: -p.y }));
    const holePts = s.holes.map((h) => h.getPoints(12).map((p) => ({ x: p.x, y: -p.y })));
    for (const p of outerPts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return { outerPts, holePts };
  });

  const w = Math.max(1e-3, maxX - minX);
  const h = Math.max(1e-3, maxY - minY);
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const scale = targetSizeMm / Math.max(w, h);

  const dedupeScaled = (pts: THREE.Vector2[]): THREE.Vector2[] => {
    const clean: THREE.Vector2[] = [];
    for (const p of pts) {
      const prev = clean[clean.length - 1];
      if (!prev || prev.distanceToSquared(p) > 1e-6) {
        clean.push(p);
      }
    }
    if (clean.length > 2 && clean[0].distanceToSquared(clean[clean.length - 1]) <= 1e-6) {
      clean.pop();
    }
    return clean;
  };

  const result: THREE.Shape[] = [];
  for (const item of sampled) {
    const outerScaled = dedupeScaled(
      item.outerPts.map((p) => new THREE.Vector2((p.x - cx) * scale, (p.y - cy) * scale)),
    );
    if (outerScaled.length < 3) continue;
    if (THREE.ShapeUtils.isClockWise(outerScaled)) {
      outerScaled.reverse();
    }
    const shape = new THREE.Shape(outerScaled);
    for (const hPts of item.holePts) {
      const holeScaled = dedupeScaled(
        hPts.map((p) => new THREE.Vector2((p.x - cx) * scale, (p.y - cy) * scale)),
      );
      if (holeScaled.length < 3) continue;
      if (!THREE.ShapeUtils.isClockWise(holeScaled)) {
        holeScaled.reverse();
      }
      shape.holes.push(new THREE.Path(holeScaled));
    }
    result.push(shape);
  }

  if (svgCache.size > 60) svgCache.clear();
  svgCache.set(key, result);
  return result;
}

/**
 * Vectorizes an uploaded raster PNG/JPG logo into 3D shapes asynchronously and notifies callback.
 */
export function getRasterLogoShapes(
  dataUrl: string,
  targetSizeMm: number,
  onReady: () => void,
): THREE.Shape[] {
  const key = `${dataUrl.slice(0, 64)}:${dataUrl.length}:${targetSizeMm.toFixed(2)}`;
  const cached = rasterCache.get(key);
  if (cached) return cached;

  if (rasterPending.has(key)) return [];
  rasterPending.add(key);

  const img = new Image();
  img.onload = () => {
    const maxDim = 160;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const cw = Math.max(16, Math.round(img.width * scale));
    const ch = Math.max(16, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      rasterPending.delete(key);
      return;
    }

    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
    const pixels = ctx.getImageData(0, 0, cw, ch).data;

    let hasTransparency = false;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] < 240) {
        hasTransparency = true;
        break;
      }
    }

    const grid = new Uint8Array((cw + 2) * (ch + 2));
    const gw = cw + 2;
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const idx = (y * cw + x) * 4;
        const a = pixels[idx + 3];
        if (hasTransparency) {
          if (a >= 110) grid[(y + 1) * gw + (x + 1)] = 1;
        } else {
          // Dark foreground on light background
          const lum = 0.299 * pixels[idx] + 0.587 * pixels[idx + 1] + 0.114 * pixels[idx + 2];
          if (lum < 145) grid[(y + 1) * gw + (x + 1)] = 1;
        }
      }
    }

    const loops = traceBinaryGridContours(grid, gw, ch + 2);
    const shapes = loopsToCenteredShapes(loops, targetSizeMm, true);
    rasterCache.set(key, shapes);
    rasterPending.delete(key);
    onReady();
  };
  img.onerror = () => {
    rasterPending.delete(key);
  };
  img.src = dataUrl;

  return [];
}
