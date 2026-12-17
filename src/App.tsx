import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Download } from 'lucide-react';
import { BoxConfig, FilamentFinish, MeshStats } from './types/boxConfig';
import { DEFAULT_BOX_CONFIG, DEFAULT_POLE_MOUNT, FILAMENT_FINISHES } from './cad/presets';
import { buildParametricBox, BuiltBoxResult } from './cad/boxBuilder';
import { exportStlFile } from './cad/stlExporter';
import { StudioViewport } from './components/StudioViewport';
import { InspectorTab, ParametricInspector } from './components/ParametricInspector';
import { ExportModal } from './components/ExportModal';
import { PresetsModal } from './components/PresetsModal';

const STORAGE_KEY = 'boxforge_config_v1';

function loadSavedConfig(): BoxConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_BOX_CONFIG;
    const parsed = JSON.parse(raw) as Partial<BoxConfig>;
    if (typeof parsed.width === 'number' && typeof parsed.depth === 'number' && parsed.lid) {
      return {
        ...DEFAULT_BOX_CONFIG,
        ...parsed,
        lid: { ...DEFAULT_BOX_CONFIG.lid, ...parsed.lid },
        poleMount: parsed.poleMount
          ? { ...DEFAULT_POLE_MOUNT, placement: 'back', ...parsed.poleMount }
          : { ...DEFAULT_POLE_MOUNT },
        holes: Array.isArray(parsed.holes) ? parsed.holes : DEFAULT_BOX_CONFIG.holes,
        dividers: Array.isArray(parsed.dividers) ? parsed.dividers : DEFAULT_BOX_CONFIG.dividers,
        decorations: Array.isArray(parsed.decorations)
          ? parsed.decorations
          : DEFAULT_BOX_CONFIG.decorations,
      };
    }
  } catch {
    // Ignore storage parse failure
  }
  return DEFAULT_BOX_CONFIG;
}

const INITIAL_STATS: MeshStats = {
  boxTriangles: 0,
  lidTriangles: 0,
  totalTriangles: 0,
  volumeCm3: 0,
  estimatedGrams: 0,
  buildTimeMs: 0,
  csgWarnings: [],
};

export default function App() {
  const [config, setConfig] = useState<BoxConfig>(loadSavedConfig);
  const [activeTab, setActiveTab] = useState<InspectorTab>('box');
  const [finish, setFinish] = useState<FilamentFinish>(FILAMENT_FINISHES[0]);
  const [lidExplode, setLidExplode] = useState<number>(0.45);
  const [exportOpen, setExportOpen] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);

  const [meshResult, setMeshResult] = useState<BuiltBoxResult | null>(null);
  const [isBuilding, setIsBuilding] = useState(false);
  const [assetTick, setAssetTick] = useState(0);

  const prevGeosRef = useRef<{
    box: THREE.BufferGeometry | null;
    lid: THREE.BufferGeometry | null;
    poleMount: THREE.BufferGeometry | null;
  }>({ box: null, lid: null, poleMount: null });

  // Persist config locally
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // Ignore quota errors
    }
  }, [config]);

  const handleAsyncAssetReady = useCallback(() => {
    setAssetTick((t) => t + 1);
  }, []);

  // Debounced live 3D CSG geometry rebuild
  useEffect(() => {
    setIsBuilding(true);
    const timer = window.setTimeout(() => {
      const built = buildParametricBox(config, handleAsyncAssetReady);
      const oldBox = prevGeosRef.current.box;
      const oldLid = prevGeosRef.current.lid;
      const oldPoleMount = prevGeosRef.current.poleMount;

      prevGeosRef.current = {
        box: built.boxGeometry,
        lid: built.lidGeometry,
        poleMount: built.poleMountGeometry,
      };

      setMeshResult(built);
      setIsBuilding(false);

      // Dispose previous geometries cleanly after React commits new ones
      requestAnimationFrame(() => {
        if (oldBox && oldBox !== built.boxGeometry) oldBox.dispose();
        if (oldLid && oldLid !== built.lidGeometry) oldLid.dispose();
        if (oldPoleMount && oldPoleMount !== built.poleMountGeometry) oldPoleMount.dispose();
      });
    }, 45);

    return () => window.clearTimeout(timer);
  }, [config, assetTick, handleAsyncAssetReady]);

  // Cleanup geometries on unmount
  useEffect(() => {
    return () => {
      prevGeosRef.current.box?.dispose();
      prevGeosRef.current.lid?.dispose();
      prevGeosRef.current.poleMount?.dispose();
    };
  }, []);

  const handleReset = () => {
    setConfig(DEFAULT_BOX_CONFIG);
    setLidExplode(0.45);
    setActiveTab('box');
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#F4F6F9] text-slate-900">
      {/* 3-Zone Top Bar Contract */}
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-5 flex items-center justify-between gap-8 z-30">
        {/* Zone 1: Single-element Brand Wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('box');
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          TUX BoX 3D
        </a>

        {/* Zone 2: Concise single-line navigation links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => setPresetsOpen(true)}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Шаблони
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('box')}
            className={`hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'box' || activeTab === 'lid' ? 'text-slate-900' : ''
            }`}
          >
            Корпус
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('dividers')}
            className={`hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'holes' || activeTab === 'dividers' ? 'text-slate-900' : ''
            }`}
          >
            Отвори і секції
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Скинути
          </button>
        </nav>

        {/* Zone 3: 1 Primary CTA */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Експорт STL</span>
          </button>
        </div>
      </header>

      {/* Main CAD Workspace: 3D Viewport + Docked Parametric Inspector */}
      <main className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        <StudioViewport
          config={config}
          boxGeometry={meshResult?.boxGeometry ?? null}
          lidGeometry={meshResult?.lidGeometry ?? null}
          poleMountGeometry={meshResult?.poleMountGeometry ?? null}
          stats={meshResult?.stats ?? INITIAL_STATS}
          finish={finish}
          onFinishChange={setFinish}
          lidExplode={lidExplode}
          onLidExplodeChange={setLidExplode}
          isBuilding={isBuilding}
        />

        <div className="h-[46vh] lg:h-full shrink-0 flex">
          <ParametricInspector
            config={config}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            onChange={setConfig}
            onLidFocus={() => setLidExplode((v) => (v < 0.2 ? 0.45 : v))}
            onInsideFocus={() => setLidExplode((v) => (v < 0.65 ? 0.85 : v))}
          />
        </div>
      </main>

      <ExportModal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        config={config}
        stats={meshResult?.stats ?? INITIAL_STATS}
        hasLid={Boolean(meshResult?.lidGeometry)}
        hasPoleMount={Boolean(meshResult?.poleMountGeometry)}
        onExport={(opts) => {
          if (!meshResult?.boxGeometry) return null;
          return exportStlFile(
            meshResult.boxGeometry,
            meshResult.lidGeometry,
            meshResult.poleMountGeometry,
            config,
            opts,
          );
        }}
      />

      <PresetsModal
        isOpen={presetsOpen}
        onClose={() => setPresetsOpen(false)}
        onSelect={(preset) => {
          setConfig(preset.config);
          setLidExplode(preset.config.lid.type === 'none' ? 0 : 0.45);
        }}
      />
    </div>
  );
}
