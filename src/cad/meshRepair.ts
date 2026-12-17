import * as THREE from 'three';

export interface ManifoldAuditReport {
  triCount: number;
  openEdges: number;
  multiEdges: number;
  dupDir: number;
  degenerate: number;
  zeroEdge: number;
  volumeMm3: number;
}

const QUANT = 10000; // 0.0001 mm vertex snap grid (Float32-safe for binary STL)
const EDGE_STRIDE = 1048576; // 2^20: supports >1M unique vertices in a single 53-bit safe integer key

function packEdge(u: number, v: number): number {
  return u * EDGE_STRIDE + v;
}

/**
 * Repairs CSG output BufferGeometry into a watertight 2-manifold triangle mesh:
 * 1. Snaps and welds coincident vertices to a 0.0001 mm grid (safe under Float32 STL export).
 * 2. Collapses micro-edges (< 0.0008 mm) topologically instead of deleting faces.
 * 3. Cancels duplicate and opposite-winding coplanar triangles.
 * 4. Flips/splits flat needle triangles across their opposite edge neighbor.
 * 5. Iteratively splits T-junction edges created by BSP booleans (via X-sorted sweep).
 * 6. Caps any tiny remaining micro-boundary loops and ensures positive outward volume.
 */
export function repairManifoldGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  const posAttr = nonIdx.getAttribute('position');
  if (!posAttr || posAttr.count < 3) {
    return nonIdx === geo ? geo.clone() : nonIdx;
  }

  const verts: number[] = [];
  const vMap = new Map<string, number>();

  const getOrAddVert = (x: number, y: number, z: number): number => {
    const qx = Math.round(x * QUANT);
    const qy = Math.round(y * QUANT);
    const qz = Math.round(z * QUANT);
    const key = `${qx},${qy},${qz}`;
    let id = vMap.get(key);
    if (id === undefined) {
      id = verts.length / 3;
      verts.push(qx / QUANT, qy / QUANT, qz / QUANT);
      vMap.set(key, id);
    }
    return id;
  };

  let tris: [number, number, number][] = [];
  const rawTriCount = Math.floor(posAttr.count / 3);
  for (let i = 0; i < rawTriCount; i++) {
    const i0 = i * 3;
    const i1 = i * 3 + 1;
    const i2 = i * 3 + 2;
    const v0 = getOrAddVert(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0));
    const v1 = getOrAddVert(posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1));
    const v2 = getOrAddVert(posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2));
    if (v0 !== v1 && v1 !== v2 && v2 !== v0) {
      tris.push([v0, v1, v2]);
    }
  }
  if (nonIdx !== geo) nonIdx.dispose();

  if (tris.length === 0) {
    const empty = new THREE.BufferGeometry();
    empty.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
    return empty;
  }

  const distSq = (u: number, v: number): number => {
    const dx = verts[u * 3] - verts[v * 3];
    const dy = verts[u * 3 + 1] - verts[v * 3 + 1];
    const dz = verts[u * 3 + 2] - verts[v * 3 + 2];
    return dx * dx + dy * dy + dz * dz;
  };

  const triMetrics = (a: number, b: number, c: number) => {
    const ax = verts[a * 3];
    const ay = verts[a * 3 + 1];
    const az = verts[a * 3 + 2];
    const bx = verts[b * 3];
    const by = verts[b * 3 + 1];
    const bz = verts[b * 3 + 2];
    const cx = verts[c * 3];
    const cy = verts[c * 3 + 1];
    const cz = verts[c * 3 + 2];
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;
    const bcx = cx - bx;
    const bcy = cy - by;
    const bcz = cz - bz;
    const lab = abx * abx + aby * aby + abz * abz;
    const lac = acx * acx + acy * acy + acz * acz;
    const lbc = bcx * bcx + bcy * bcy + bcz * bcz;
    const crx = aby * acz - abz * acy;
    const cry = abz * acx - abx * acz;
    const crz = abx * acy - aby * acx;
    const area2 = Math.sqrt(crx * crx + cry * cry + crz * crz);
    const maxLen = Math.sqrt(Math.max(lab, lac, lbc));
    const minH = maxLen > 1e-12 ? area2 / maxLen : 0;
    return { lab, lac, lbc, area2, minH };
  };

  const cancelDuplicateFaces = () => {
    const map = new Map<string, [number, number, number][]>();
    for (const t of tris) {
      if (t[0] === t[1] || t[1] === t[2] || t[2] === t[0]) continue;
      let s0 = t[0];
      let s1 = t[1];
      let s2 = t[2];
      if (s0 > s1) { const tmp = s0; s0 = s1; s1 = tmp; }
      if (s1 > s2) { const tmp = s1; s1 = s2; s2 = tmp; }
      if (s0 > s1) { const tmp = s0; s0 = s1; s1 = tmp; }
      const k = `${s0}:${s1}:${s2}`;
      let arr = map.get(k);
      if (!arr) {
        arr = [];
        map.set(k, arr);
      }
      arr.push(t);
    }
    const out: [number, number, number][] = [];
    for (const arr of map.values()) {
      if (arr.length === 1) {
        out.push(arr[0]);
        continue;
      }
      const ref = arr[0];
      let net = 0;
      for (const f of arr) {
        const same =
          (f[0] === ref[0] && f[1] === ref[1] && f[2] === ref[2]) ||
          (f[0] === ref[1] && f[1] === ref[2] && f[2] === ref[0]) ||
          (f[0] === ref[2] && f[1] === ref[0] && f[2] === ref[1]);
        net += same ? 1 : -1;
      }
      if (net > 0) out.push(ref);
      else if (net < 0) out.push([ref[0], ref[2], ref[1]]);
    }
    tris = out;
  };

  // Step 1: Collapse micro-edges (< 0.0008 mm) consistently across all triangles
  {
    const threshSq = 8e-4 * 8e-4;
    const vCount = verts.length / 3;
    const parent = new Int32Array(vCount);
    for (let i = 0; i < vCount; i++) parent[i] = i;
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    let merged = false;
    for (const t of tris) {
      const a = find(t[0]);
      const b = find(t[1]);
      const c = find(t[2]);
      if (a !== b && distSq(a, b) < threshSq) {
        parent[Math.max(a, b)] = Math.min(a, b);
        merged = true;
      }
      const b1 = find(b);
      const c1 = find(c);
      if (b1 !== c1 && distSq(b1, c1) < threshSq) {
        parent[Math.max(b1, c1)] = Math.min(b1, c1);
        merged = true;
      }
      const c2 = find(c1);
      const a2 = find(a);
      if (c2 !== a2 && distSq(c2, a2) < threshSq) {
        parent[Math.max(c2, a2)] = Math.min(c2, a2);
        merged = true;
      }
    }
    if (merged) {
      const next: [number, number, number][] = [];
      for (const [a, b, c] of tris) {
        const fa = find(a);
        const fb = find(b);
        const fc = find(c);
        if (fa !== fb && fb !== fc && fc !== fa) {
          next.push([fa, fb, fc]);
        }
      }
      tris = next;
    }
  }

  cancelDuplicateFaces();

  const getDirectedEdges = () => {
    const edgeTris = new Map<number, number[]>();
    for (let ti = 0; ti < tris.length; ti++) {
      const [a, b, c] = tris[ti];
      const k1 = packEdge(a, b);
      let l1 = edgeTris.get(k1);
      if (!l1) { l1 = []; edgeTris.set(k1, l1); }
      l1.push(ti);

      const k2 = packEdge(b, c);
      let l2 = edgeTris.get(k2);
      if (!l2) { l2 = []; edgeTris.set(k2, l2); }
      l2.push(ti);

      const k3 = packEdge(c, a);
      let l3 = edgeTris.get(k3);
      if (!l3) { l3 = []; edgeTris.set(k3, l3); }
      l3.push(ti);
    }
    return edgeTris;
  };

  // Step 2: Eliminate truly collinear/zero-area needle triangles cleanly by flipping across their longest edge
  const fixNeedleTriangles = () => {
    for (let pass = 0; pass < 6; pass++) {
      const edgeTris = getDirectedEdges();
      const removeSet = new Set<number>();
      const splitOps = new Map<number, { u: number; v: number; w: number }>();

      for (let ti = 0; ti < tris.length; ti++) {
        if (removeSet.has(ti) || splitOps.has(ti)) continue;
        const t = tris[ti];
        const m = triMetrics(t[0], t[1], t[2]);
        if (m.minH >= 2e-4 && m.area2 >= 1e-6) continue;

        let u: number;
        let v: number;
        let w: number;
        if (m.lab >= m.lac && m.lab >= m.lbc) {
          u = t[0];
          v = t[1];
          w = t[2];
        } else if (m.lbc >= m.lab && m.lbc >= m.lac) {
          u = t[1];
          v = t[2];
          w = t[0];
        } else {
          u = t[2];
          v = t[0];
          w = t[1];
        }

        const oppList = edgeTris.get(packEdge(v, u));
        if (
          oppList &&
          oppList.length === 1 &&
          !removeSet.has(oppList[0]) &&
          !splitOps.has(oppList[0])
        ) {
          const oppTi = oppList[0];
          const oppTri = tris[oppTi];
          const oppVert = oppTri.find((x) => x !== u && x !== v);
          if (oppVert !== undefined && oppVert !== w) {
            removeSet.add(ti);
            splitOps.set(oppTi, { u: v, v: u, w });
          }
        }
      }

      if (removeSet.size === 0) break;

      const next: [number, number, number][] = [];
      for (let ti = 0; ti < tris.length; ti++) {
        if (removeSet.has(ti)) continue;
        const op = splitOps.get(ti);
        if (!op) {
          next.push(tris[ti]);
          continue;
        }
        const oppVert = tris[ti].find((x) => x !== op.u && x !== op.v);
        if (oppVert !== undefined) {
          next.push([op.u, op.w, oppVert]);
          next.push([op.w, op.v, oppVert]);
        }
      }
      tris = next;
      cancelDuplicateFaces();
    }
  };

  fixNeedleTriangles();

  // Step 3: Iterative T-junction edge splitting (X-sorted binary sweep)
  const TJUNC_TOL = 2.5e-4;
  const TJUNC_TOL_SQ = TJUNC_TOL * TJUNC_TOL;

  for (let pass = 0; pass < 12; pass++) {
    const edgeTris = getDirectedEdges();
    const openEdges: { u: number; v: number; ti: number }[] = [];
    const openVertsSet = new Set<number>();

    for (const [k, list] of edgeTris) {
      const v = k % EDGE_STRIDE;
      const u = (k - v) / EDGE_STRIDE;
      const rev = edgeTris.get(packEdge(v, u));
      if (!rev || rev.length < list.length) {
        for (const ti of list) {
          openEdges.push({ u, v, ti });
        }
        openVertsSet.add(u);
        openVertsSet.add(v);
      }
    }

    if (openEdges.length === 0) break;

    const openVerts = Array.from(openVertsSet);
    openVerts.sort((a, b) => verts[a * 3] - verts[b * 3]);

    const lowerBoundX = (targetX: number): number => {
      let lo = 0;
      let hi = openVerts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (verts[openVerts[mid] * 3] < targetX) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };

    const splitsByTri = new Map<
      number,
      { edgeIdx: number; pts: { vid: number; t: number }[] }[]
    >();
    let anySplit = false;

    for (const oe of openEdges) {
      const { u, v, ti } = oe;
      const ux = verts[u * 3];
      const uy = verts[u * 3 + 1];
      const uz = verts[u * 3 + 2];
      const vx = verts[v * 3];
      const vy = verts[v * 3 + 1];
      const vz = verts[v * 3 + 2];
      const dx = vx - ux;
      const dy = vy - uy;
      const dz = vz - uz;
      const lenSq = dx * dx + dy * dy + dz * dz;
      if (lenSq < 1e-10) continue;
      const len = Math.sqrt(lenSq);

      const minX = Math.min(ux, vx) - TJUNC_TOL;
      const maxX = Math.max(ux, vx) + TJUNC_TOL;
      const minY = Math.min(uy, vy) - TJUNC_TOL;
      const maxY = Math.max(uy, vy) + TJUNC_TOL;
      const minZ = Math.min(uz, vz) - TJUNC_TOL;
      const maxZ = Math.max(uz, vz) + TJUNC_TOL;

      const hits: { vid: number; t: number }[] = [];
      const startIdx = lowerBoundX(minX);
      for (let wi = startIdx; wi < openVerts.length; wi++) {
        const w = openVerts[wi];
        const wx = verts[w * 3];
        if (wx > maxX) break;
        if (w === u || w === v) continue;
        const wy = verts[w * 3 + 1];
        if (wy < minY || wy > maxY) continue;
        const wz = verts[w * 3 + 2];
        if (wz < minZ || wz > maxZ) continue;
        const t = ((wx - ux) * dx + (wy - uy) * dy + (wz - uz) * dz) / lenSq;
        if (t <= 1e-5 || t >= 1 - 1e-5) continue;
        const px = ux + t * dx - wx;
        const py = uy + t * dy - wy;
        const pz = uz + t * dz - wz;
        const dSq = px * px + py * py + pz * pz;
        if (dSq < TJUNC_TOL_SQ && t * len > 1e-4 && (1 - t) * len > 1e-4) {
          if (edgeTris.has(packEdge(u, w)) || edgeTris.has(packEdge(w, v))) {
            continue;
          }
          hits.push({ vid: w, t });
        }
      }

      if (hits.length > 0) {
        hits.sort((a, b) => a.t - b.t);
        const tri = tris[ti];
        const edgeIdx =
          tri[0] === u && tri[1] === v
            ? 0
            : tri[1] === u && tri[2] === v
              ? 1
              : tri[2] === u && tri[0] === v
                ? 2
                : -1;
        if (edgeIdx >= 0) {
          let arr = splitsByTri.get(ti);
          if (!arr) {
            arr = [];
            splitsByTri.set(ti, arr);
          }
          arr.push({ edgeIdx, pts: hits });
          anySplit = true;
        }
      }
    }

    if (!anySplit) break;

    const newTris: [number, number, number][] = [];
    for (let ti = 0; ti < tris.length; ti++) {
      const splits = splitsByTri.get(ti);
      if (!splits) {
        newTris.push(tris[ti]);
        continue;
      }
      const tri = tris[ti];
      const s = splits[0];
      const a = tri[s.edgeIdx];
      const b = tri[(s.edgeIdx + 1) % 3];
      const opp = tri[(s.edgeIdx + 2) % 3];
      let prev = a;
      for (const h of s.pts) {
        if (h.vid !== prev && h.vid !== opp) {
          newTris.push([prev, h.vid, opp]);
          prev = h.vid;
        }
      }
      if (prev !== b && prev !== opp && b !== opp) {
        newTris.push([prev, b, opp]);
      }
    }
    tris = newTris;
    cancelDuplicateFaces();
    fixNeedleTriangles();
  }

  // Step 4: Cap small residual boundary loops (e.g. missing 3..16-edge BSP micro-holes)
  for (let pass = 0; pass < 4; pass++) {
    const edgeTris = getDirectedEdges();
    const nextMap = new Map<number, number[]>();
    let missingCount = 0;

    for (const [k, list] of edgeTris) {
      const v = k % EDGE_STRIDE;
      const u = (k - v) / EDGE_STRIDE;
      const rev = edgeTris.get(packEdge(v, u));
      const revLen = rev ? rev.length : 0;
      if (revLen < list.length) {
        for (let c = 0; c < list.length - revLen; c++) {
          missingCount++;
          let arr = nextMap.get(v);
          if (!arr) {
            arr = [];
            nextMap.set(v, arr);
          }
          arr.push(u);
        }
      }
    }

    if (missingCount === 0) break;

    const usedEdges = new Map<number, number>();
    let added = 0;

    for (const [startU, targets] of nextMap) {
      for (const startV of targets) {
        const k0 = packEdge(startU, startV);
        const avail0 = targets.filter((x) => x === startV).length;
        if ((usedEdges.get(k0) ?? 0) >= avail0) continue;

        const loop: number[] = [startU];
        let curr = startV;
        let prev = startU;
        let closed = false;

        for (let step = 0; step < 24; step++) {
          const ek = packEdge(prev, curr);
          usedEdges.set(ek, (usedEdges.get(ek) ?? 0) + 1);
          if (curr === startU) {
            closed = true;
            break;
          }
          loop.push(curr);
          const nxts = nextMap.get(curr);
          if (!nxts) break;
          const nextV = nxts.find((n) => {
            const nk = packEdge(curr, n);
            const tot = nxts.filter((x) => x === n).length;
            return (usedEdges.get(nk) ?? 0) < tot;
          });
          if (nextV === undefined) break;
          prev = curr;
          curr = nextV;
        }

        if (closed && loop.length >= 3 && loop.length <= 16) {
          const n = loop.length;
          let bestBase = 0;
          if (n > 3) {
            for (let bIdx = 0; bIdx < n; bIdx++) {
              const base = loop[bIdx];
              let ok = true;
              for (let i = 2; i < n - 1; i++) {
                const target = loop[(bIdx + i) % n];
                if (edgeTris.has(packEdge(base, target)) || edgeTris.has(packEdge(target, base))) {
                  ok = false;
                  break;
                }
              }
              if (ok) {
                bestBase = bIdx;
                break;
              }
            }
          }
          const a = loop[bestBase];
          for (let i = 1; i < n - 1; i++) {
            const b = loop[(bestBase + i) % n];
            const c = loop[(bestBase + i + 1) % n];
            if (a !== b && b !== c && c !== a) {
              tris.push([a, b, c]);
              added++;
            }
          }
        }
      }
    }

    if (added === 0) break;
    cancelDuplicateFaces();
    fixNeedleTriangles();
  }

  fixNeedleTriangles();

  // Step 5: Ensure positive outward signed volume
  let vol6 = 0;
  for (const [a, b, c] of tris) {
    const ax = verts[a * 3];
    const ay = verts[a * 3 + 1];
    const az = verts[a * 3 + 2];
    const bx = verts[b * 3];
    const by = verts[b * 3 + 1];
    const bz = verts[b * 3 + 2];
    const cx = verts[c * 3];
    const cy = verts[c * 3 + 1];
    const cz = verts[c * 3 + 2];
    vol6 +=
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);
  }
  if (vol6 < 0) {
    for (const t of tris) {
      const tmp = t[1];
      t[1] = t[2];
      t[2] = tmp;
    }
  }

  const outPos = new Float32Array(tris.length * 9);
  for (let i = 0; i < tris.length; i++) {
    const [a, b, c] = tris[i];
    outPos[i * 9] = verts[a * 3];
    outPos[i * 9 + 1] = verts[a * 3 + 1];
    outPos[i * 9 + 2] = verts[a * 3 + 2];
    outPos[i * 9 + 3] = verts[b * 3];
    outPos[i * 9 + 4] = verts[b * 3 + 1];
    outPos[i * 9 + 5] = verts[b * 3 + 2];
    outPos[i * 9 + 6] = verts[c * 3];
    outPos[i * 9 + 7] = verts[c * 3 + 1];
    outPos[i * 9 + 8] = verts[c * 3 + 2];
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  out.computeVertexNormals();
  return out;
}

/**
 * Audits a BufferGeometry at exact Float32 precision (matching binary STL output)
 * for open boundary edges, non-manifold multi-edges, duplicate directed edges, and degenerates.
 */
export function auditManifoldMesh(geo: THREE.BufferGeometry): ManifoldAuditReport {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  const pos = nonIdx.getAttribute('position');
  const triCount = pos ? Math.floor(pos.count / 3) : 0;

  const vMap = new Map<string, number>();
  let nextVid = 0;
  const getVid = (x: number, y: number, z: number): number => {
    const fx = Math.fround(x);
    const fy = Math.fround(y);
    const fz = Math.fround(z);
    const k = `${fx},${fy},${fz}`;
    let id = vMap.get(k);
    if (id === undefined) {
      id = nextVid++;
      vMap.set(k, id);
    }
    return id;
  };

  const undir = new Map<number, number>();
  const dir = new Map<number, number>();
  let degenerate = 0;
  let zeroEdge = 0;
  let vol6 = 0;

  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cr = new THREE.Vector3();

  for (let i = 0; i < triCount; i++) {
    const i0 = i * 3;
    const i1 = i * 3 + 1;
    const i2 = i * 3 + 2;
    const ax = Math.fround(pos.getX(i0));
    const ay = Math.fround(pos.getY(i0));
    const az = Math.fround(pos.getZ(i0));
    const bx = Math.fround(pos.getX(i1));
    const by = Math.fround(pos.getY(i1));
    const bz = Math.fround(pos.getZ(i1));
    const cx = Math.fround(pos.getX(i2));
    const cy = Math.fround(pos.getY(i2));
    const cz = Math.fround(pos.getZ(i2));

    const v0 = getVid(ax, ay, az);
    const v1 = getVid(bx, by, bz);
    const v2 = getVid(cx, cy, cz);
    if (v0 === v1 || v1 === v2 || v2 === v0) {
      zeroEdge++;
      degenerate++;
      continue;
    }

    va.set(ax, ay, az);
    vb.set(bx, by, bz);
    vc.set(cx, cy, cz);
    ab.subVectors(vb, va);
    ac.subVectors(vc, va);
    cr.crossVectors(ab, ac);
    if (cr.length() < 1e-7) degenerate++;

    vol6 +=
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);

    for (const [u, v] of [
      [v0, v1],
      [v1, v2],
      [v2, v0],
    ] as [number, number][]) {
      const dk = packEdge(u, v);
      dir.set(dk, (dir.get(dk) ?? 0) + 1);
      const uk = u < v ? packEdge(u, v) : packEdge(v, u);
      undir.set(uk, (undir.get(uk) ?? 0) + 1);
    }
  }

  if (nonIdx !== geo) nonIdx.dispose();

  let openEdges = 0;
  let multiEdges = 0;
  let dupDir = 0;
  for (const cnt of undir.values()) {
    if (cnt === 1) openEdges++;
    else if (cnt > 2) multiEdges++;
  }
  for (const cnt of dir.values()) {
    if (cnt > 1) dupDir++;
  }

  return {
    triCount,
    openEdges,
    multiEdges,
    dupDir,
    degenerate,
    zeroEdge,
    volumeMm3: vol6 / 6,
  };
}
