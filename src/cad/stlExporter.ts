import * as THREE from 'three';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { BoxConfig, ExportTarget, StlFormat } from '../types/boxConfig';

export interface StlExportOptions {
  target: ExportTarget;
  format: StlFormat;
  flipLidForPrint: boolean;
  fileNameBase: string;
}

/**
 * Exports parametric Box / Lid geometries into a downloadable STL file
 * oriented for 3D printing slicers (+Z up, resting on Z=0 build plate).
 */
export function exportStlFile(
  boxGeometry: THREE.BufferGeometry,
  lidGeometry: THREE.BufferGeometry | null,
  poleMountGeometry: THREE.BufferGeometry | null,
  config: BoxConfig,
  options: StlExportOptions,
): { byteSize: number; fileName: string } {
  const exporter = new STLExporter();
  const exportGroup = new THREE.Group();
  const tempGeos: THREE.BufferGeometry[] = [];

  const includeBox = options.target === 'box' || options.target === 'both';
  const includeLid = (options.target === 'lid' || options.target === 'both') && lidGeometry !== null;
  const includePoleMount =
    (options.target === 'pole-mount' || options.target === 'both') && poleMountGeometry !== null;

  let hasPlacedPart = false;
  let curMaxX = 0;

  if (includeBox) {
    const boxClone = boxGeometry.clone();
    // Convert Three.js Y-up to Slicer Z-up
    boxClone.rotateX(Math.PI / 2);
    boxClone.computeBoundingBox();
    if (boxClone.boundingBox) {
      boxClone.translate(0, 0, -boxClone.boundingBox.min.z);
      curMaxX = boxClone.boundingBox.max.x;
      hasPlacedPart = true;
    }
    tempGeos.push(boxClone);
    exportGroup.add(new THREE.Mesh(boxClone));
  }

  if (includeLid && lidGeometry) {
    const lidClone = lidGeometry.clone();
    if (options.flipLidForPrint) {
      // Flip 180 deg so lid top plate lies flat on the print bed
      lidClone.rotateX(Math.PI);
    }
    // Convert Three.js Y-up to Slicer Z-up
    lidClone.rotateX(Math.PI / 2);
    lidClone.computeBoundingBox();

    if (lidClone.boundingBox) {
      const zShift = -lidClone.boundingBox.min.z;
      const xShift = hasPlacedPart ? curMaxX - lidClone.boundingBox.min.x + 18 : 0;
      lidClone.translate(xShift, 0, zShift);
      curMaxX = lidClone.boundingBox.max.x + xShift;
      hasPlacedPart = true;
    }
    tempGeos.push(lidClone);
    exportGroup.add(new THREE.Mesh(lidClone));
  }

  if (includePoleMount && poleMountGeometry) {
    const pmClone = poleMountGeometry.clone();
    if (config.poleMount?.placement === 'bottom') {
      // Bottom bracket: flip 180 deg so flat +Z end rests on build plate and 45-deg stop/tie peaks point up
      pmClone.rotateX(Math.PI);
    } else {
      // Wall bracket: stand upright (+Y up becomes +Z up) so dovetail + 45-deg zip-tie tunnels print support-free
      pmClone.rotateX(Math.PI / 2);
    }
    pmClone.computeBoundingBox();

    if (pmClone.boundingBox) {
      const zShift = -pmClone.boundingBox.min.z;
      const xShift = hasPlacedPart ? curMaxX - pmClone.boundingBox.min.x + 18 : 0;
      pmClone.translate(xShift, 0, zShift);
    }
    tempGeos.push(pmClone);
    exportGroup.add(new THREE.Mesh(pmClone));
  }

  exportGroup.updateMatrixWorld(true);

  let blob: Blob;
  if (options.format === 'binary') {
    const dataView = exporter.parse(exportGroup, { binary: true });
    const buffer = dataView.buffer.slice(
      dataView.byteOffset,
      dataView.byteOffset + dataView.byteLength,
    );
    blob = new Blob([buffer], { type: 'application/octet-stream' });
  } else {
    const ascii = exporter.parse(exportGroup, { binary: false });
    blob = new Blob([ascii], { type: 'text/plain;charset=utf-8' });
  }

  // Cleanup cloned geometries
  tempGeos.forEach((g) => g.dispose());

  const suffix =
    options.target === 'both'
      ? 'assembly'
      : options.target === 'box'
        ? 'box'
        : options.target === 'pole-mount'
          ? 'pole_mount'
          : 'lid';
  const safeBase = options.fileNameBase.trim() || `box_${config.width}x${config.depth}x${config.height}`;
  const fileName = `${safeBase}_${suffix}.stl`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { byteSize: blob.size, fileName };
}
