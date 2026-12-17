import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  Grid3x3,
  Layers,
  Ruler,
  Sun,
  Moon,
} from 'lucide-react';
import { BoxConfig, CameraPreset, FilamentFinish, HoleItem, MeshStats } from '../types/boxConfig';
import { FILAMENT_FINISHES } from '../cad/presets';
import { CompartmentRect, computeCompartments } from '../cad/compartments';
import { getHingeMetrics, getMountingLugMetrics, getPoleMountMetrics, getSurfaceMatrix } from '../cad/boxBuilder';
import { getFanGrilleMountMetrics } from '../cad/fanGrille';

interface StudioViewportProps {
  config: BoxConfig;
  boxGeometry: THREE.BufferGeometry | null;
  lidGeometry: THREE.BufferGeometry | null;
  poleMountGeometry: THREE.BufferGeometry | null;
  stats: MeshStats;
  finish: FilamentFinish;
  onFinishChange: (finish: FilamentFinish) => void;
  lidExplode: number;
  onLidExplodeChange: (val: number) => void;
  isBuilding: boolean;
}

const _projVec = new THREE.Vector3();
const _grilleVec = new THREE.Vector3();
const _targetCamPos = new THREE.Vector3();
const _targetCtrlPos = new THREE.Vector3();

function createBuildPlateTexture(darkMode: boolean): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = darkMode ? '#141B26' : '#A89A78';
  ctx.fillRect(0, 0, size, size);

  // 10 cells across 1024px -> represents 100mm tile (10mm minor, 50mm/100mm major)
  const cells = 10;
  const step = size / cells;

  ctx.lineWidth = 1;
  ctx.strokeStyle = darkMode ? 'rgba(148, 163, 184, 0.14)' : 'rgba(28, 25, 16, 0.34)';
  for (let i = 0; i <= cells; i++) {
    const p = Math.round(i * step) + 0.5;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  ctx.lineWidth = 2;
  ctx.strokeStyle = darkMode ? 'rgba(148, 163, 184, 0.28)' : 'rgba(28, 25, 16, 0.62)';
  ctx.strokeRect(1, 1, size - 2, size - 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16); // 1600mm x 1600mm floor
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.08,
    size / 2,
    size / 2,
    size * 0.5,
  );
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.42)');
  grad.addColorStop(0.6, 'rgba(15, 23, 42, 0.16)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const StudioViewport: React.FC<StudioViewportProps> = ({
  config,
  boxGeometry,
  lidGeometry,
  poleMountGeometry,
  stats,
  finish,
  onFinishChange,
  lidExplode,
  onLidExplodeChange,
  isBuilding,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [showWireframe, setShowWireframe] = useState(false);
  const [showXray, setShowXray] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [showDimensions, setShowDimensions] = useState(true);
  const [darkStudio, setDarkStudio] = useState(true);

  const dimWRef = useRef<HTMLDivElement>(null);
  const dimDRef = useRef<HTMLDivElement>(null);
  const dimHRef = useRef<HTMLDivElement>(null);
  const compRefs = useRef<(HTMLDivElement | null)[]>([]);
  const grilleRefs = useRef<(HTMLDivElement | null)[]>([]);

  const { compartments } = computeCompartments(config);
  compRefs.current.length = compartments.length;

  const fanGrilles = config.holes.filter(
    (h) => h.shape === 'fan-grille' && (h.grilleMountHoles ?? true),
  );
  grilleRefs.current.length = fanGrilles.length;

  // Mutable scene handles preserved across React re-renders
  const engineRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    boxMesh: THREE.Mesh;
    lidMesh: THREE.Mesh;
    poleMountMesh: THREE.Mesh;
    boxWire: THREE.Mesh;
    lidWire: THREE.Mesh;
    poleMountWire: THREE.Mesh;
    boxMaterial: THREE.MeshPhysicalMaterial;
    lidMaterial: THREE.MeshPhysicalMaterial;
    wireMaterial: THREE.MeshBasicMaterial;
    floorMesh: THREE.Mesh;
    shadowPlane: THREE.Mesh;
    dimLines: THREE.LineSegments;
    boxGrilleDimLines: THREE.LineSegments;
    lidGrilleDimLines: THREE.LineSegments;
    requestRender: () => void;
    cameraGoalActive: boolean;
    explodeCurrent: number;
    explodeTarget: number;
    configSnapshot: BoxConfig;
    compartmentsSnapshot: CompartmentRect[];
    fanGrillesSnapshot: HoleItem[];
    showDimensions: boolean;
    showXray: boolean;
    lightTex: THREE.CanvasTexture;
    darkTex: THREE.CanvasTexture;
    isSoftwareGl: boolean;
  } | null>(null);

  // Keyboard shortcut 'H' to hide/show bottom viewport dock
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key.toLowerCase() === 'h' &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)
      ) {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // Software WebGL probe
    const isSoftwareGl = (() => {
      try {
        const probeCanvas = document.createElement('canvas');
        const gl = probeCanvas.getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param) || '');
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('WebGL недоступний у поточному браузері. Спробуйте ввімкнути апаратне прискорення.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglError('Контекст 3D-рендерингу тимчасово втрачено.');
    };
    const onContextRestored = () => {
      setWebglError(null);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    const initialBg = darkStudio ? '#11161F' : '#D4CCB8';
    scene.background = new THREE.Color(initialBg);
    scene.fog = new THREE.Fog(initialBg, 580, 1450);

    // Mandatory procedural RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    scene.environment = pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();
    pmrem.dispose();

    const rect = container.getBoundingClientRect();
    const w = Math.max(100, rect.width);
    const h = Math.max(100, rect.height);
    renderer.setSize(w, h, false);

    const camera = new THREE.PerspectiveCamera(38, w / h, 1, 3500);
    camera.position.set(175, 145, 195);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 45;
    controls.maxDistance = 850;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.target.set(0, 24, 0);
    controls.update();

    // 3-point studio lighting rig
    const keyLight = new THREE.DirectionalLight(0xfff8ef, 1.85);
    keyLight.position.set(180, 290, 170);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 20;
    keyLight.shadow.camera.far = 800;
    keyLight.shadow.camera.left = -240;
    keyLight.shadow.camera.right = 240;
    keyLight.shadow.camera.top = 240;
    keyLight.shadow.camera.bottom = -240;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const hemiLight = new THREE.HemisphereLight(0xdce9ff, 0x94a3b8, 0.78);
    scene.add(hemiLight);

    const rimLight = new THREE.DirectionalLight(0xe0f2fe, 0.9);
    rimLight.position.set(-190, 160, -180);
    scene.add(rimLight);

    // Build plate grid floor
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const lightTex = createBuildPlateTexture(false);
    lightTex.anisotropy = maxAniso;
    const darkTex = createBuildPlateTexture(true);
    darkTex.anisotropy = maxAniso;

    const floorGeo = new THREE.PlaneGeometry(1600, 1600);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      map: darkStudio ? darkTex : lightTex,
      roughness: 0.92,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.receiveShadow = !isSoftwareGl;
    floorMesh.position.y = -0.05;
    scene.add(floorMesh);

    // Contact shadow plane
    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.75,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.position.y = 0.02;
    scene.add(shadowPlane);

    // Parametric Box & Lid Meshes
    const boxMaterial = new THREE.MeshPhysicalMaterial({
      color: finish.color,
      roughness: finish.roughness,
      metalness: finish.metalness,
      clearcoat: finish.clearcoat ?? 0,
      clearcoatRoughness: 0.25,
    });
    const lidMaterial = new THREE.MeshPhysicalMaterial({
      color: finish.lidColor,
      roughness: finish.roughness,
      metalness: finish.metalness,
      clearcoat: finish.clearcoat ?? 0,
      clearcoatRoughness: 0.25,
    });
    const wireMaterial = new THREE.MeshBasicMaterial({
      color: 0x2563eb,
      wireframe: true,
      transparent: true,
      opacity: 0.35,
    });

    const boxMesh = new THREE.Mesh(new THREE.BufferGeometry(), boxMaterial);
    boxMesh.castShadow = !isSoftwareGl;
    boxMesh.receiveShadow = !isSoftwareGl;
    scene.add(boxMesh);

    const lidMesh = new THREE.Mesh(new THREE.BufferGeometry(), lidMaterial);
    lidMesh.castShadow = !isSoftwareGl;
    lidMesh.receiveShadow = !isSoftwareGl;
    scene.add(lidMesh);

    const poleMountMesh = new THREE.Mesh(new THREE.BufferGeometry(), lidMaterial);
    poleMountMesh.castShadow = !isSoftwareGl;
    poleMountMesh.receiveShadow = !isSoftwareGl;
    poleMountMesh.visible = false;
    scene.add(poleMountMesh);

    const boxWire = new THREE.Mesh(new THREE.BufferGeometry(), wireMaterial);
    boxWire.visible = false;
    boxMesh.add(boxWire);

    const lidWire = new THREE.Mesh(new THREE.BufferGeometry(), wireMaterial);
    lidWire.visible = false;
    lidMesh.add(lidWire);

    const poleMountWire = new THREE.Mesh(new THREE.BufferGeometry(), wireMaterial);
    poleMountWire.visible = false;
    poleMountMesh.add(poleMountWire);

    // Dimension lines
    const dimGeo = new THREE.BufferGeometry();
    const dimMat = new THREE.LineBasicMaterial({
      color: 0x2563eb,
      transparent: true,
      opacity: 0.75,
    });
    const dimLines = new THREE.LineSegments(dimGeo, dimMat);
    scene.add(dimLines);

    // Fan grille bolt-pitch dimension lines (amber CAD callout)
    const grilleDimMat = new THREE.LineBasicMaterial({
      color: 0xd97706,
      transparent: true,
      opacity: 0.9,
    });
    const boxGrilleDimGeo = new THREE.BufferGeometry();
    const boxGrilleDimLines = new THREE.LineSegments(boxGrilleDimGeo, grilleDimMat);
    scene.add(boxGrilleDimLines);

    const lidGrilleDimGeo = new THREE.BufferGeometry();
    const lidGrilleDimLines = new THREE.LineSegments(lidGrilleDimGeo, grilleDimMat);
    lidMesh.add(lidGrilleDimLines);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // On-demand render scheduler with Software-WebGL fence pacing
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || !gl.fenceSync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function updateDimensionDomLabels() {
      const eng = engineRef.current;
      if (!eng) return;
      const show = eng.showDimensions;
      const els = [dimWRef.current, dimDRef.current, dimHRef.current];
      if (!show) {
        els.forEach((el) => {
          if (el) el.style.opacity = '0';
        });
        compRefs.current.forEach((el) => {
          if (el) el.style.opacity = '0';
        });
        grilleRefs.current.forEach((el) => {
          if (el) el.style.opacity = '0';
        });
        return;
      }

      const rectNow = renderer.domElement.getBoundingClientRect();
      const { width: bw, depth: bd, height: bh, bottomThickness, lid } = eng.configSnapshot;

      const projectToBadge = (
        wx: number,
        wy: number,
        wz: number,
        el: HTMLDivElement | null,
      ) => {
        if (!el) return;
        _projVec.set(wx, wy, wz).project(camera);
        if (_projVec.z > 1 || _projVec.z < -1) {
          el.style.opacity = '0';
          return;
        }
        const sx = ((_projVec.x + 1) * 0.5) * rectNow.width;
        const sy = ((-_projVec.y + 1) * 0.5) * rectNow.height;
        el.style.transform = `translate3d(${Math.round(sx)}px, ${Math.round(sy)}px, 0) translate(-50%, -50%)`;
        el.style.opacity = '1';
      };

      const lugM = getMountingLugMetrics(eng.configSnapshot);
      const footHW = lugM.totalWidth / 2;
      const footHD = lugM.totalDepth / 2;
      const boxLiftY = eng.boxMesh.position.y;

      projectToBadge(0, 1 + boxLiftY, footHD + 16, dimWRef.current);
      projectToBadge(footHW + 16, 1 + boxLiftY, 0, dimDRef.current);
      projectToBadge(-footHW - 14, bh / 2 + boxLiftY, footHD + 8, dimHRef.current);

      const interiorVisible =
        lid.type === 'none' || eng.explodeCurrent >= 0.25 || eng.showXray;

      const comps = eng.compartmentsSnapshot;
      const labelY = bottomThickness + Math.min(8, (bh - bottomThickness) * 0.25) + boxLiftY;
      compRefs.current.forEach((el, idx) => {
        if (!el) return;
        const comp = comps[idx];
        if (!interiorVisible || !comp) {
          el.style.opacity = '0';
          return;
        }
        projectToBadge(comp.centerX, labelY, comp.centerZ, el);
      });

      const grilles = eng.fanGrillesSnapshot;
      if (grilles.some((g) => g.surface === 'lid')) {
        eng.lidMesh.updateMatrixWorld();
      }
      grilleRefs.current.forEach((el, idx) => {
        if (!el) return;
        const hole = grilles[idx];
        if (!hole || (hole.surface === 'lid' && lid.type === 'none')) {
          el.style.opacity = '0';
          return;
        }
        const m = getFanGrilleMountMetrics(hole);
        const surfMat = getSurfaceMatrix(hole.surface, eng.configSnapshot, 0.7);
        _grilleVec.set(hole.offsetX, hole.offsetY + m.halfPitch + 7, 0).applyMatrix4(surfMat);
        if (hole.surface === 'lid') {
          _grilleVec.applyMatrix4(eng.lidMesh.matrixWorld);
        } else {
          _grilleVec.y += boxLiftY;
        }
        projectToBadge(_grilleVec.x, _grilleVec.y, _grilleVec.z, el);
      });
    }

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.05, (now - lastTime) / 1000);
        lastTime = now;

        const eng = engineRef.current;
        let needsAnother = false;

        if (eng) {
          // Smooth lid explode damping
          const diff = Math.abs(eng.explodeCurrent - eng.explodeTarget);
          if (diff > 0.001) {
            eng.explodeCurrent = THREE.MathUtils.damp(eng.explodeCurrent, eng.explodeTarget, 10, dt);
            needsAnother = true;
          } else {
            eng.explodeCurrent = eng.explodeTarget;
          }
          const pm = getPoleMountMetrics(eng.configSnapshot);
          const boxLiftY =
            pm.enabled && pm.placement === 'bottom' ? Math.max(0, -pm.cradleMinY + 2) : 0;
          eng.boxMesh.position.y = boxLiftY;
          eng.dimLines.position.y = boxLiftY;
          eng.boxGrilleDimLines.position.y = boxLiftY;

          if (eng.configSnapshot.lid.type === 'hinged') {
            const hm = getHingeMetrics(eng.configSnapshot);
            const theta = eng.explodeCurrent * ((110 * Math.PI) / 180);
            const rx = -theta;
            const py = hm.hingeY;
            const pz = hm.hingeZ;
            const cosR = Math.cos(rx);
            const sinR = Math.sin(rx);
            eng.lidMesh.rotation.set(rx, 0, 0);
            eng.lidMesh.position.set(
              0,
              py - (py * cosR - pz * sinR) + boxLiftY,
              pz - (py * sinR + pz * cosR),
            );
          } else {
            const liftMax = Math.max(24, eng.configSnapshot.height * 0.78 + 20);
            eng.lidMesh.rotation.set(0, 0, 0);
            eng.lidMesh.position.set(0, eng.explodeCurrent * liftMax + boxLiftY, 0);
          }

          if (pm.placement === 'left') {
            eng.poleMountMesh.position.set(-eng.explodeCurrent * 18, boxLiftY, 0);
          } else if (pm.placement === 'right') {
            eng.poleMountMesh.position.set(eng.explodeCurrent * 18, boxLiftY, 0);
          } else if (pm.placement === 'bottom') {
            eng.poleMountMesh.position.set(0, boxLiftY, eng.explodeCurrent * 22);
          } else {
            eng.poleMountMesh.position.set(0, boxLiftY, -eng.explodeCurrent * 18);
          }

          // Smooth camera preset transition
          if (eng.cameraGoalActive) {
            camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetCamPos.x, 8, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetCamPos.y, 8, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetCamPos.z, 8, dt);
            controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetCtrlPos.x, 8, dt);
            controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetCtrlPos.y, 8, dt);
            controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetCtrlPos.z, 8, dt);

            if (
              camera.position.distanceTo(_targetCamPos) < 0.3 &&
              controls.target.distanceTo(_targetCtrlPos) < 0.2
            ) {
              camera.position.copy(_targetCamPos);
              controls.target.copy(_targetCtrlPos);
              eng.cameraGoalActive = false;
            } else {
              needsAnother = true;
            }
          }
        }

        const ctrlMoved = controls.update();
        if (ctrlMoved && controls.enableDamping) {
          needsAnother = true;
        }

        renderer.render(scene, camera);
        updateDimensionDomLabels();

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsAnother) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    engineRef.current = {
      scene,
      camera,
      renderer,
      controls,
      boxMesh,
      lidMesh,
      poleMountMesh,
      boxWire,
      lidWire,
      poleMountWire,
      boxMaterial,
      lidMaterial,
      wireMaterial,
      floorMesh,
      shadowPlane,
      dimLines,
      boxGrilleDimLines,
      lidGrilleDimLines,
      requestRender,
      cameraGoalActive: false,
      explodeCurrent: lidExplode,
      explodeTarget: lidExplode,
      configSnapshot: config,
      compartmentsSnapshot: compartments,
      fanGrillesSnapshot: fanGrilles,
      showDimensions,
      showXray,
      lightTex,
      darkTex,
      isSoftwareGl,
    };

    const onControlsChange = () => requestRender();
    const onControlsStart = () => {
      if (engineRef.current) {
        engineRef.current.cameraGoalActive = false;
      }
    };
    controls.addEventListener('change', onControlsChange);
    controls.addEventListener('start', onControlsStart);

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const rw = Math.max(100, Math.floor(entry.contentRect.width));
      const rh = Math.max(100, Math.floor(entry.contentRect.height));
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh, false);
      requestRender();
    });
    resizeObserver.observe(container);

    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', onControlsChange);
      controls.removeEventListener('start', onControlsStart);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      floorGeo.dispose();
      floorMat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      lightTex.dispose();
      darkTex.dispose();
      dimGeo.dispose();
      dimMat.dispose();
      boxGrilleDimGeo.dispose();
      lidGrilleDimGeo.dispose();
      grilleDimMat.dispose();
      boxMaterial.dispose();
      lidMaterial.dispose();
      wireMaterial.dispose();
      if (scene.environment) scene.environment.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update geometry when CAD build completes
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng || !boxGeometry) return;

    eng.boxMesh.geometry = boxGeometry;
    eng.boxWire.geometry = boxGeometry;

    if (lidGeometry) {
      eng.lidMesh.geometry = lidGeometry;
      eng.lidWire.geometry = lidGeometry;
      eng.lidMesh.visible = true;
    } else {
      eng.lidMesh.visible = false;
    }

    if (poleMountGeometry && config.poleMount?.enabled) {
      eng.poleMountMesh.geometry = poleMountGeometry;
      eng.poleMountWire.geometry = poleMountGeometry;
      eng.poleMountMesh.visible = true;
    } else {
      eng.poleMountMesh.visible = false;
    }

    eng.configSnapshot = config;
    eng.compartmentsSnapshot = compartments;
    eng.fanGrillesSnapshot = fanGrilles;

    const lugM = getMountingLugMetrics(config);
    const footHW = lugM.totalWidth / 2;
    const footHD = lugM.totalDepth / 2;

    // Update contact shadow size & bottom lift
    const pm = getPoleMountMetrics(config);
    const boxLiftY = pm.enabled && pm.placement === 'bottom' ? Math.max(0, -pm.cradleMinY + 2) : 0;
    eng.boxMesh.position.y = boxLiftY;
    eng.dimLines.position.y = boxLiftY;
    eng.boxGrilleDimLines.position.y = boxLiftY;

    const extraW = pm.enabled && (pm.placement === 'left' || pm.placement === 'right') ? 26 : 0;
    const extraD = pm.enabled && (pm.placement === 'back' || pm.placement === 'bottom') ? 26 : 0;
    eng.shadowPlane.scale.set((lugM.totalWidth + extraW) * 1.35, 1, (lugM.totalDepth + extraD) * 1.35);

    // Update 3D dimension guide lines
    const hw = config.width / 2;
    const hd = config.depth / 2;
    const h = config.height;
    const off = 12;
    const tick = 3;
    const dimZ = footHD + off;
    const dimX = footHW + off;
    const heightX = -footHW - off;
    const pts = [
      // Width line (+Z front)
      -hw, 0.3, dimZ, hw, 0.3, dimZ,
      -hw, 0.3, dimZ - tick, -hw, 0.3, dimZ + tick,
      hw, 0.3, dimZ - tick, hw, 0.3, dimZ + tick,
      // Depth line (+X right)
      dimX, 0.3, -hd, dimX, 0.3, hd,
      dimX - tick, 0.3, -hd, dimX + tick, 0.3, -hd,
      dimX - tick, 0.3, hd, dimX + tick, 0.3, hd,
      // Height line (front-left corner)
      heightX, 0, footHD, heightX, h, footHD,
      heightX - tick, 0, footHD, heightX + tick, 0, footHD,
      heightX - tick, h, footHD, heightX + tick, h, footHD,
    ];
    eng.dimLines.geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(pts, 3),
    );
    eng.dimLines.geometry.computeBoundingSphere();

    // Update fan grille bolt-to-bolt 3D dimension guides
    const boxGrillePts: number[] = [];
    const lidGrillePts: number[] = [];
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();

    const pushSeg = (
      arr: number[],
      mat: THREE.Matrix4,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => {
      pA.set(x1, y1, 0).applyMatrix4(mat);
      pB.set(x2, y2, 0).applyMatrix4(mat);
      arr.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
    };

    for (const hole of fanGrilles) {
      if (hole.surface === 'lid' && config.lid.type === 'none') continue;
      const target = hole.surface === 'lid' ? lidGrillePts : boxGrillePts;
      const m = getFanGrilleMountMetrics(hole);
      const mat = getSurfaceMatrix(hole.surface, config, 0.55);
      const cx = hole.offsetX;
      const cy = hole.offsetY;
      const hp = m.halfPitch;
      const dimY = cy + hp + 4.2;

      // Top horizontal bolt-to-bolt pitch bar & extension ticks down to bolt centers
      pushSeg(target, mat, cx - hp, dimY, cx + hp, dimY);
      pushSeg(target, mat, cx - hp, cy + hp, cx - hp, dimY + 1.8);
      pushSeg(target, mat, cx + hp, cy + hp, cx + hp, dimY + 1.8);

      // Side vertical pitch bar on the right
      const dimX = cx + hp + 4.2;
      pushSeg(target, mat, dimX, cy - hp, dimX, cy + hp);
      pushSeg(target, mat, cx + hp, cy - hp, dimX + 1.8, cy - hp);
      pushSeg(target, mat, cx + hp, cy + hp, dimX + 1.8, cy + hp);

      // Subtle center crosshairs on each of the 4 bolt centers
      const crossR = Math.max(1.2, m.screwDia * 0.45);
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          const bx = cx + sx * hp;
          const by = cy + sy * hp;
          pushSeg(target, mat, bx - crossR, by, bx + crossR, by);
          pushSeg(target, mat, bx, by - crossR, bx, by + crossR);
        }
      }
    }

    eng.boxGrilleDimLines.geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(boxGrillePts, 3),
    );
    eng.boxGrilleDimLines.geometry.computeBoundingSphere();

    eng.lidGrilleDimLines.geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(lidGrillePts, 3),
    );
    eng.lidGrilleDimLines.geometry.computeBoundingSphere();

    eng.requestRender();
  }, [boxGeometry, lidGeometry, poleMountGeometry, config]);

  // Update material finish & x-ray
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    eng.boxMaterial.color.set(finish.color);
    eng.boxMaterial.roughness = finish.roughness;
    eng.boxMaterial.metalness = finish.metalness;
    eng.boxMaterial.clearcoat = finish.clearcoat ?? 0;
    eng.boxMaterial.transparent = showXray;
    eng.boxMaterial.opacity = showXray ? 0.55 : 1;
    eng.boxMaterial.depthWrite = !showXray;
    eng.boxMaterial.needsUpdate = true;

    eng.lidMaterial.color.set(finish.lidColor);
    eng.lidMaterial.roughness = finish.roughness;
    eng.lidMaterial.metalness = finish.metalness;
    eng.lidMaterial.clearcoat = finish.clearcoat ?? 0;
    eng.lidMaterial.transparent = showXray;
    eng.lidMaterial.opacity = showXray ? 0.48 : 1;
    eng.lidMaterial.depthWrite = !showXray;
    eng.lidMaterial.needsUpdate = true;

    eng.boxWire.visible = showWireframe;
    eng.lidWire.visible = showWireframe;
    eng.poleMountWire.visible = showWireframe;
    eng.requestRender();
  }, [finish, showXray, showWireframe]);

  // Update studio backdrop, grid, dimensions
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    const bgColor = darkStudio ? '#11161F' : '#D4CCB8';
    eng.scene.background = new THREE.Color(bgColor);
    eng.scene.fog = new THREE.Fog(bgColor, 580, 1450);

    const floorMat = eng.floorMesh.material as THREE.MeshStandardMaterial;
    floorMat.map = darkStudio ? eng.darkTex : eng.lightTex;
    floorMat.needsUpdate = true;
    eng.floorMesh.visible = showGrid;

    eng.dimLines.visible = showDimensions;
    eng.boxGrilleDimLines.visible = showDimensions;
    eng.lidGrilleDimLines.visible = showDimensions;
    eng.showDimensions = showDimensions;
    eng.showXray = showXray;
    eng.requestRender();
  }, [darkStudio, showGrid, showDimensions, showXray]);

  // Update explode slider target
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.explodeTarget = lidExplode;
    eng.requestRender();
  }, [lidExplode]);

  const applyCameraPreset = (preset: CameraPreset) => {
    const eng = engineRef.current;
    if (!eng) return;
    const span = Math.max(config.width, config.depth, config.height);
    const dist = Math.max(130, span * 1.85);
    const cy = config.height * 0.48;

    switch (preset) {
      case 'iso':
        _targetCamPos.set(dist * 0.78, dist * 0.62, dist * 0.85);
        _targetCtrlPos.set(0, cy, 0);
        break;
      case 'top':
        _targetCamPos.set(0, dist * 1.25, 0.1);
        _targetCtrlPos.set(0, cy, 0);
        break;
      case 'front':
        _targetCamPos.set(0, cy + 12, dist * 1.12);
        _targetCtrlPos.set(0, cy, 0);
        break;
      case 'inside':
        _targetCamPos.set(dist * 0.42, dist * 0.95, dist * 0.55);
        _targetCtrlPos.set(0, config.bottomThickness + 6, 0);
        if (lidExplode < 0.5) onLidExplodeChange(0.85);
        break;
    }
    eng.cameraGoalActive = true;
    eng.requestRender();
  };

  return (
    <div className="relative flex-1 h-full min-h-[420px] overflow-hidden select-none">
      {/* Dedicated WebGL mount container */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-100 p-6 z-20">
          <div className="max-w-md bg-white border border-slate-200 rounded-xl p-6 text-center shadow-sm">
            <p className="font-display font-semibold text-slate-900 mb-2">
              3D-попередній перегляд недоступний
            </p>
            <p className="text-sm text-slate-600">{webglError}</p>
          </div>
        </div>
      )}

      {/* 3D Projected Dimension Callout Labels */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
        <div
          ref={dimWRef}
          className="absolute top-0 left-0 px-2 py-0.5 rounded bg-slate-900/85 text-white text-[11px] font-mono-tabular whitespace-nowrap transition-opacity duration-150"
          style={{ opacity: 0 }}
        >
          Ш {config.width} мм
        </div>
        <div
          ref={dimDRef}
          className="absolute top-0 left-0 px-2 py-0.5 rounded bg-slate-900/85 text-white text-[11px] font-mono-tabular whitespace-nowrap transition-opacity duration-150"
          style={{ opacity: 0 }}
        >
          Г {config.depth} мм
        </div>
        <div
          ref={dimHRef}
          className="absolute top-0 left-0 px-2 py-0.5 rounded bg-slate-900/85 text-white text-[11px] font-mono-tabular whitespace-nowrap transition-opacity duration-150"
          style={{ opacity: 0 }}
        >
          В {config.height} мм
        </div>
        {compartments.map((c, idx) => (
          <div
            key={c.index}
            ref={(el) => {
              compRefs.current[idx] = el;
            }}
            className="absolute top-0 left-0 px-1.5 py-0.5 rounded bg-blue-700/90 text-white text-[10px] font-mono-tabular whitespace-nowrap transition-opacity duration-150"
            style={{ opacity: 0 }}
          >
            {config.dividers.length === 0 ? `Внутр. ${c.width} × ${c.depth} мм` : `${c.width} × ${c.depth} мм`}
          </div>
        ))}
        {fanGrilles.map((hole, idx) => {
          const m = getFanGrilleMountMetrics(hole);
          return (
            <div
              key={hole.id}
              ref={(el) => {
                grilleRefs.current[idx] = el;
              }}
              className="absolute top-0 left-0 px-1.5 py-0.5 rounded bg-amber-600/95 text-white text-[10px] font-mono-tabular whitespace-nowrap transition-opacity duration-150"
              style={{ opacity: 0 }}
            >
              Болти {m.pitch} × {m.pitch} мм · Ø{m.screwDia}
            </div>
          );
        })}
      </div>

      {/* Top-left Unboxed Technical Spec Readout */}
      <div
        className={`pointer-events-none absolute top-4 left-5 z-10 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono-tabular ${
          darkStudio ? 'text-slate-300' : 'text-slate-600'
        }`}
      >
        <span className="font-medium">
          {config.width} × {config.depth} × {config.height} мм
        </span>
        <span aria-hidden="true">·</span>
        <span>Стінка {config.wallThickness} мм</span>
        <span aria-hidden="true">·</span>
        <span>{stats.totalTriangles.toLocaleString('uk-UA')} трикут.</span>
        <span aria-hidden="true">·</span>
        <span>{stats.volumeCm3.toFixed(1)} см³ (~{Math.round(stats.estimatedGrams)} г PLA)</span>
        {isBuilding && (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-blue-600 font-medium">Перерахунок геометрії…</span>
          </>
        )}
      </div>

      {/* Top-right CSG Warning indicator if any */}
      {stats.csgWarnings.length > 0 && (
        <div className="absolute top-4 right-5 z-10 max-w-xs bg-amber-50 border border-amber-200 text-amber-900 text-xs px-3 py-2 rounded-lg">
          {stats.csgWarnings[0]}
        </div>
      )}

      {/* Collapsible Bottom Control Dock (solid rgba, zero backdrop-blur) */}
      <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center w-full max-w-[min(840px,94%)]">
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          title="Згорнути або розгорнути панель камери (клавіша H)"
          className="pointer-events-auto mb-1.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-t-lg text-[11px] font-medium bg-[#0F172A]/90 text-slate-200 hover:text-white border border-b-0 border-white/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>Панель вигляду</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Сховати панель</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="pointer-events-auto w-full rounded-xl bg-[#0F172A]/92 border border-white/15 px-3.5 py-2.5 shadow-lg text-white flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            {/* Lid Open / Explode Slider */}
            <div className="flex items-center gap-2.5 min-w-[170px]">
              <span className="text-[11px] text-slate-300 whitespace-nowrap shrink-0">
                Кришка
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={lidExplode}
                disabled={config.lid.type === 'none'}
                onChange={(e) => onLidExplodeChange(parseFloat(e.target.value))}
                className="cad-slider-dark w-24 cursor-pointer disabled:opacity-40"
                aria-label="Відкрити або підняти кришку в 3D"
              />
              <span className="text-[11px] font-mono-tabular text-slate-300 w-9 text-right">
                {config.lid.type === 'none' ? '—' : `${Math.round(lidExplode * 100)}%`}
              </span>
            </div>

            {/* Camera Presets */}
            <div className="flex items-center gap-1 bg-white/8 p-0.5 rounded-lg">
              {(
                [
                  ['iso', 'Ізо'],
                  ['top', 'Верх'],
                  ['front', 'Перед'],
                  ['inside', 'Всередину'],
                ] as [CameraPreset, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyCameraPreset(key)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-200 hover:bg-white/15 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {key === 'iso' && <Camera className="w-3 h-3" />}
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {/* Material Swatches */}
            <div className="flex items-center gap-1.5" role="group" aria-label="Матеріал пластику">
              {FILAMENT_FINISHES.map((f) => {
                const active = f.id === finish.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => onFinishChange(f)}
                    title={f.name}
                    className={`w-5 h-5 rounded-full border transition-transform cursor-pointer ${
                      active
                        ? 'border-white scale-115 ring-2 ring-blue-400'
                        : 'border-white/30 hover:scale-105'
                    }`}
                    style={{ backgroundColor: f.color }}
                    aria-label={f.name}
                  />
                );
              })}
            </div>

            {/* Viewport Visual Toggles */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowXray((v) => !v)}
                title="Напівпрозорі стінки (рентген)"
                className={`p-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  showXray ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowWireframe((v) => !v)}
                title="Сітка полігонів (Wireframe)"
                className={`p-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  showWireframe ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowDimensions((v) => !v)}
                title="Показати розміри на 3D моделі"
                className={`p-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  showDimensions ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                <Ruler className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowGrid((v) => !v)}
                title="Сітка столу 10 мм"
                className={`p-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  showGrid ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-white/10'
                }`}
              >
                <Grid3x3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDarkStudio((v) => !v)}
                title={darkStudio ? 'Світлий фон сцени' : 'Темний фон сцени'}
                className="p-1.5 rounded-lg text-xs text-slate-300 hover:bg-white/10 transition-colors cursor-pointer"
              >
                {darkStudio ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
