import React, { useState } from 'react';
import {
  Box,
  CircleDot,
  Columns3,
  Plus,
  Shield,
  Trash2,
  Type,
  Upload,
  Crosshair,
  Grid2x2Plus,
} from 'lucide-react';
import {
  BoxConfig,
  BoxSurface,
  DecorationItem,
  DecorationSurface,
  DividerAxis,
  DividerItem,
  HoleItem,
  HoleShape,
  LidType,
  MountingLugSides,
  MountingLugStyle,
  MountingLugsConfig,
  PoleMountConfig,
  PoleMountPlacement,
} from '../types/boxConfig';
import { BUILTIN_LOGOS, LogoCategory } from '../cad/logos';
import { FONT_OPTIONS } from '../cad/fonts';
import { computeCompartments } from '../cad/compartments';
import { getDefaultFanMountSpec, getFanGrilleMountMetrics } from '../cad/fanGrille';
import { DEFAULT_MOUNTING_LUGS, DEFAULT_POLE_MOUNT } from '../cad/presets';
import { getMountingLugMetrics, getPoleMountMetrics } from '../cad/boxBuilder';

export type InspectorTab = 'box' | 'lid' | 'holes' | 'dividers' | 'decor';

interface ParametricInspectorProps {
  config: BoxConfig;
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onChange: (next: BoxConfig) => void;
  onLidFocus: () => void;
  onInsideFocus: () => void;
}

interface NumericControlProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (val: number) => void;
}

const NumericControl: React.FC<NumericControlProps> = ({
  label,
  value,
  min,
  max,
  step,
  unit = 'мм',
  onChange,
}) => {
  const handleInput = (raw: string) => {
    const parsed = parseFloat(raw);
    if (!Number.isNaN(parsed)) {
      onChange(Math.max(min, Math.min(max, parsed)));
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-slate-700 truncate">{label}</label>
        <div className="flex items-center gap-1 shrink-0">
          <input
            type="number"
            value={Number(value.toFixed(2))}
            min={min}
            max={max}
            step={step}
            onChange={(e) => handleInput(e.target.value)}
            className="w-16 px-1.5 py-0.5 text-right text-xs font-mono-tabular bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-blue-600 focus:bg-white"
          />
          <span className="text-[11px] font-mono-tabular text-slate-400 w-5">{unit}</span>
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.max(min, Math.min(max, value))}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="cad-slider w-full cursor-pointer"
      />
    </div>
  );
};

const SURFACE_LABELS: Record<BoxSurface, string> = {
  front: 'Передня (+Z)',
  back: 'Задня (-Z)',
  left: 'Ліва (-X)',
  right: 'Права (+X)',
  bottom: 'Дно',
  lid: 'Кришка',
};

const DECOR_SURFACE_LABELS: Record<DecorationSurface, string> = {
  lid: 'Кришка зверху',
  front: 'Передня стінка',
  back: 'Задня стінка',
  left: 'Ліва стінка',
  right: 'Права стінка',
};

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

export const ParametricInspector: React.FC<ParametricInspectorProps> = ({
  config,
  activeTab,
  onTabChange,
  onChange,
  onLidFocus,
  onInsideFocus,
}) => {
  const [selectedHoleA, setSelectedHoleA] = useState<string>('');
  const [selectedHoleB, setSelectedHoleB] = useState<string>('');
  const [gridCols, setGridCols] = useState<number>(3);
  const [gridRows, setGridRows] = useState<number>(2);
  const [gridWall, setGridWall] = useState<number>(1.6);
  const [logoCategoryFilter, setLogoCategoryFilter] = useState<'all' | LogoCategory>('all');

  const innerW = Math.max(4, config.width - 2 * config.wallThickness);
  const innerD = Math.max(4, config.depth - 2 * config.wallThickness);
  const innerH = Math.max(4, config.height - config.bottomThickness);

  const updateBoxField = <K extends keyof BoxConfig>(key: K, val: BoxConfig[K]) => {
    onChange({ ...config, [key]: val });
  };

  const updateLidField = <K extends keyof BoxConfig['lid']>(
    key: K,
    val: BoxConfig['lid'][K],
  ) => {
    onChange({ ...config, lid: { ...config.lid, [key]: val } });
  };

  const updateMountingLugs = (patch: Partial<MountingLugsConfig>) => {
    const current: MountingLugsConfig = config.mountingLugs ?? { ...DEFAULT_MOUNTING_LUGS };
    onChange({ ...config, mountingLugs: { ...current, ...patch } });
  };

  const updatePoleMount = (patch: Partial<PoleMountConfig>) => {
    const current: PoleMountConfig = config.poleMount ?? { ...DEFAULT_POLE_MOUNT };
    onChange({ ...config, poleMount: { ...current, ...patch } });
  };

  // Holes CRUD
  const addHole = () => {
    const idx = config.holes.length + 1;
    const item: HoleItem = {
      id: makeId('h'),
      label: `Отвір ${idx}`,
      surface: 'front',
      shape: 'circle',
      offsetX: 0,
      offsetY: 0,
      diameter: 12,
      width: 16,
      height: 10,
      cornerRadius: 2,
    };
    onChange({ ...config, holes: [...config.holes, item] });
  };

  const updateHole = (id: string, patch: Partial<HoleItem>) => {
    onChange({
      ...config,
      holes: config.holes.map((h) => (h.id === id ? { ...h, ...patch } : h)),
    });
  };

  const removeHole = (id: string) => {
    onChange({
      ...config,
      holes: config.holes.filter((h) => h.id !== id),
    });
  };

  // Dividers CRUD
  const addDivider = () => {
    const idx = config.dividers.length + 1;
    const item: DividerItem = {
      id: makeId('d'),
      label: `Перегородка ${idx}`,
      axis: 'x',
      position: 0,
      thickness: 1.8,
      height: Math.max(6, Number((innerH - 0.4).toFixed(1))),
      spanMode: 'full',
      spanStart: -Math.round(innerD / 2),
      spanEnd: Math.round(innerD / 2),
      hasNotch: false,
      notchWidth: 16,
      notchDepth: 6,
    };
    onChange({ ...config, dividers: [...config.dividers, item] });
    onInsideFocus();
  };

  const updateDivider = (id: string, patch: Partial<DividerItem>) => {
    onChange({
      ...config,
      dividers: config.dividers.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    });
  };

  const removeDivider = (id: string) => {
    onChange({
      ...config,
      dividers: config.dividers.filter((d) => d.id !== id),
    });
  };

  const addDividerBetweenHoles = () => {
    if (config.holes.length < 2) return;
    const hA = config.holes.find((h) => h.id === selectedHoleA) ?? config.holes[0];
    const hB =
      config.holes.find((h) => h.id === selectedHoleB && h.id !== hA.id) ??
      config.holes.find((h) => h.id !== hA.id);
    if (!hB) return;

    // Map face-local offsetX/offsetY to box XY (X and Z) coordinates
    const toBoxXZ = (hole: HoleItem): { x: number; z: number } => {
      switch (hole.surface) {
        case 'front':
          return { x: hole.offsetX, z: config.depth / 2 };
        case 'back':
          return { x: -hole.offsetX, z: -config.depth / 2 };
        case 'right':
          return { x: config.width / 2, z: -hole.offsetX };
        case 'left':
          return { x: -config.width / 2, z: hole.offsetX };
        case 'bottom':
          return { x: hole.offsetX, z: hole.offsetY };
        case 'lid':
          return { x: hole.offsetX, z: -hole.offsetY };
      }
    };

    const pA = toBoxXZ(hA);
    const pB = toBoxXZ(hB);
    const dx = Math.abs(pA.x - pB.x);
    const dz = Math.abs(pA.z - pB.z);

    const axis: DividerAxis = dx >= dz ? 'x' : 'z';
    const position = axis === 'x' ? Number(((pA.x + pB.x) / 2).toFixed(1)) : Number(((pA.z + pB.z) / 2).toFixed(1));

    const item: DividerItem = {
      id: makeId('d'),
      label: `Між «${hA.label}» і «${hB.label}»`,
      axis,
      position,
      thickness: gridWall,
      height: Math.max(6, Number((innerH - 0.4).toFixed(1))),
      spanMode: 'full',
      spanStart: -Math.round((axis === 'x' ? innerD : innerW) / 2),
      spanEnd: Math.round((axis === 'x' ? innerD : innerW) / 2),
      hasNotch: false,
      notchWidth: 16,
      notchDepth: 6,
    };
    onChange({ ...config, dividers: [...config.dividers, item] });
    onInsideFocus();
  };

  const generateDividerGrid = () => {
    const newDividers: DividerItem[] = [];
    const divH = Math.max(6, Number((innerH - 0.4).toFixed(1)));

    if (gridCols > 1) {
      const stepX = innerW / gridCols;
      for (let i = 1; i < gridCols; i++) {
        const pos = Number((-innerW / 2 + i * stepX).toFixed(1));
        newDividers.push({
          id: makeId('dx'),
          label: `Секція X${i}`,
          axis: 'x',
          position: pos,
          thickness: gridWall,
          height: divH,
          spanMode: 'full',
          spanStart: -Math.round(innerD / 2),
          spanEnd: Math.round(innerD / 2),
          hasNotch: false,
          notchWidth: 16,
          notchDepth: 6,
        });
      }
    }

    if (gridRows > 1) {
      const stepZ = innerD / gridRows;
      for (let j = 1; j < gridRows; j++) {
        const pos = Number((-innerD / 2 + j * stepZ).toFixed(1));
        newDividers.push({
          id: makeId('dz'),
          label: `Секція Z${j}`,
          axis: 'z',
          position: pos,
          thickness: gridWall,
          height: divH,
          spanMode: 'full',
          spanStart: -Math.round(innerW / 2),
          spanEnd: Math.round(innerW / 2),
          hasNotch: false,
          notchWidth: 16,
          notchDepth: 6,
        });
      }
    }

    onChange({ ...config, dividers: newDividers });
    onInsideFocus();
  };

  // Decorations CRUD
  const addDecoration = (kind: 'text' | 'logo') => {
    const defaultSurface: DecorationSurface = config.lid.type !== 'none' ? 'lid' : 'front';
    const item: DecorationItem = {
      id: makeId('dec'),
      kind,
      surface: defaultSurface,
      mode: 'emboss',
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      depth: 1.0,
      text: kind === 'text' ? 'БОКС 01' : '',
      fontFamily: 'Manrope',
      fontWeight: '700',
      fontSize: 12,
      logoPresetId: 'gear',
      logoSize: 22,
    };
    onChange({ ...config, decorations: [...config.decorations, item] });
  };

  const updateDecoration = (id: string, patch: Partial<DecorationItem>) => {
    onChange({
      ...config,
      decorations: config.decorations.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    });
  };

  const removeDecoration = (id: string) => {
    onChange({
      ...config,
      decorations: config.decorations.filter((d) => d.id !== id),
    });
  };

  const handleLogoFileUpload = (decoId: string, file: File | undefined) => {
    if (!file) return;
    const isSvg = file.name.toLowerCase().endsWith('.svg') || file.type === 'image/svg+xml';
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      if (isSvg) {
        updateDecoration(decoId, {
          logoPresetId: 'custom-svg',
          customSvg: result,
        });
      } else {
        updateDecoration(decoId, {
          logoPresetId: 'custom-raster',
          customRasterDataUrl: result,
        });
      }
    };
    if (isSvg) reader.readAsText(file);
    else reader.readAsDataURL(file);
  };

  const tabs: { id: InspectorTab; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: 'box', label: 'Корпус', icon: <Box className="w-3.5 h-3.5" /> },
    { id: 'lid', label: 'Кришка', icon: <Shield className="w-3.5 h-3.5" /> },
    {
      id: 'holes',
      label: 'Отвори',
      icon: <CircleDot className="w-3.5 h-3.5" />,
      count: config.holes.length,
    },
    {
      id: 'dividers',
      label: 'Секції',
      icon: <Columns3 className="w-3.5 h-3.5" />,
      count: config.dividers.length,
    },
    {
      id: 'decor',
      label: 'Текст/Лого',
      icon: <Type className="w-3.5 h-3.5" />,
      count: config.decorations.length,
    },
  ];

  const getFaceBoundsText = (surface: BoxSurface): string => {
    switch (surface) {
      case 'front':
      case 'back':
        return `X: ±${(innerW / 2).toFixed(1)} мм · Y: ±${(innerH / 2).toFixed(1)} мм`;
      case 'left':
      case 'right':
        return `X: ±${(innerD / 2).toFixed(1)} мм · Y: ±${(innerH / 2).toFixed(1)} мм`;
      case 'bottom':
      case 'lid':
        return `X: ±${(innerW / 2).toFixed(1)} мм · Y: ±${(innerD / 2).toFixed(1)} мм`;
    }
  };

  return (
    <aside className="w-full lg:w-[410px] xl:w-[430px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col h-full overflow-hidden">
      {/* Segmented Inspector Tabs */}
      <div className="px-3 pt-3 pb-2 border-b border-slate-200 bg-slate-50/70">
        <div className="grid grid-cols-5 gap-1 p-1 bg-slate-200/70 rounded-lg">
          {tabs.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onTabChange(tab.id)}
                className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.icon}
                <span className="truncate max-w-full">
                  {tab.label}
                  {tab.count !== undefined && tab.count > 0 ? ` (${tab.count})` : ''}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto cad-scroll p-4 space-y-5">
        {activeTab === 'box' && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">
                Габарити корпусу
              </h2>
              <div className="space-y-4">
                <NumericControl
                  label="Ширина (X)"
                  value={config.width}
                  min={25}
                  max={350}
                  step={1}
                  onChange={(v) => updateBoxField('width', v)}
                />
                <NumericControl
                  label="Глибина (Z)"
                  value={config.depth}
                  min={25}
                  max={350}
                  step={1}
                  onChange={(v) => updateBoxField('depth', v)}
                />
                <NumericControl
                  label="Висота (Y)"
                  value={config.height}
                  min={14}
                  max={250}
                  step={1}
                  onChange={(v) => updateBoxField('height', v)}
                />
              </div>
            </div>

            <div className="h-px bg-slate-100" />

            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">
                Стінки і геометрія
              </h2>
              <div className="space-y-4">
                <NumericControl
                  label="Товщина стінок"
                  value={config.wallThickness}
                  min={1.0}
                  max={10.0}
                  step={0.2}
                  onChange={(v) => updateBoxField('wallThickness', v)}
                />
                <NumericControl
                  label="Товщина дна"
                  value={config.bottomThickness}
                  min={1.0}
                  max={10.0}
                  step={0.2}
                  onChange={(v) => updateBoxField('bottomThickness', v)}
                />
                <NumericControl
                  label="Заокруглення кутів"
                  value={config.cornerRadius}
                  min={0}
                  max={Math.floor(Math.min(config.width, config.depth) / 2 - 1)}
                  step={0.5}
                  onChange={(v) => updateBoxField('cornerRadius', v)}
                />
              </div>
            </div>

            <div className="h-px bg-slate-100" />

            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Кріпильні провушини біля дна
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    На всю ширину обраних граней
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={Boolean(config.mountingLugs?.enabled)}
                    onChange={(e) => updateMountingLugs({ enabled: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span className="text-xs font-medium text-slate-700">Увімк.</span>
                </label>
              </div>

              {config.mountingLugs?.enabled && (() => {
                const lugs = config.mountingLugs;
                const lugMetrics = getMountingLugMetrics(config);
                return (
                  <div className="space-y-3.5 p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                    <div>
                      <span className="block text-[11px] text-slate-500 mb-1.5">
                        Тип конструкції
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            ['simple', 'Прості (пласкі)'],
                            ['reinforced', 'Посилені (з ребрами)'],
                          ] as [MountingLugStyle, string][]
                        ).map(([styleVal, title]) => {
                          const active = lugs.style === styleVal;
                          return (
                            <button
                              key={styleVal}
                              type="button"
                              onClick={() => updateMountingLugs({ style: styleVal })}
                              className={`py-1.5 px-2 rounded-lg text-xs border cursor-pointer transition-colors ${
                                active
                                  ? 'border-blue-600 bg-blue-50 text-blue-800 font-semibold'
                                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                              }`}
                            >
                              {title}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <span className="block text-[11px] text-slate-500 mb-1.5">
                        Сторони (відносно вигляду зверху)
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            ['left-right', 'Зліва і справа'],
                            ['top-bottom', 'Зверху і знизу'],
                          ] as [MountingLugSides, string][]
                        ).map(([sideVal, title]) => {
                          const active = lugs.sides === sideVal;
                          return (
                            <button
                              key={sideVal}
                              type="button"
                              onClick={() => updateMountingLugs({ sides: sideVal })}
                              className={`py-1.5 px-2 rounded-lg text-xs border cursor-pointer transition-colors ${
                                active
                                  ? 'border-blue-600 bg-blue-50 text-blue-800 font-semibold'
                                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                              }`}
                            >
                              {title}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <span className="block text-[11px] text-slate-500 mb-1.5">
                        Отвори на кожній стороні
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {([1, 2] as const).map((cnt) => {
                          const active = lugs.holesPerSide === cnt;
                          return (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => updateMountingLugs({ holesPerSide: cnt })}
                              className={`py-1.5 px-2 rounded-lg text-xs border cursor-pointer transition-colors ${
                                active
                                  ? 'border-blue-600 bg-blue-50 text-blue-800 font-semibold'
                                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                              }`}
                            >
                              {cnt === 1 ? '1 отвір' : '2 отвори'}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <NumericControl
                        label="Діаметр отв. під болт"
                        value={lugs.holeDiameter}
                        min={2.0}
                        max={14.0}
                        step={0.1}
                        onChange={(v) => updateMountingLugs({ holeDiameter: v })}
                      />
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] text-slate-400">Болт:</span>
                        <div className="flex items-center gap-1 flex-wrap justify-end">
                          {(
                            [
                              ['M3', 3.4],
                              ['M4', 4.3],
                              ['M5', 5.3],
                              ['M6', 6.5],
                            ] as [string, number][]
                          ).map(([name, dia]) => (
                            <button
                              key={name}
                              type="button"
                              onClick={() => updateMountingLugs({ holeDiameter: dia })}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular border cursor-pointer transition-colors ${
                                Math.abs(lugs.holeDiameter - dia) < 0.06
                                  ? 'border-blue-600 bg-blue-50 text-blue-800 font-semibold'
                                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                              }`}
                            >
                              {name} · {dia}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <NumericControl
                      label="Виліт провушини"
                      value={lugs.reach}
                      min={Math.ceil(lugs.holeDiameter + 4.5)}
                      max={35}
                      step={0.5}
                      onChange={(v) => updateMountingLugs({ reach: v })}
                    />
                    <NumericControl
                      label="Товщина провушини"
                      value={lugs.thickness}
                      min={1.5}
                      max={Math.min(8, Math.max(2, config.height - 2))}
                      step={0.2}
                      onChange={(v) => updateMountingLugs({ thickness: v })}
                    />

                    <div className="pt-1.5 border-t border-slate-200/80 text-[11px] text-slate-500 space-y-1">
                      <div className="flex justify-between">
                        <span>Загальний габарит з вушками:</span>
                        <span className="font-mono-tabular text-slate-800 font-medium">
                          {lugMetrics.totalWidth} × {lugMetrics.totalDepth} мм
                        </span>
                      </div>
                      {lugMetrics.holesPerSide === 2 && (
                        <div className="flex justify-between">
                          <span>Між центрами болтів:</span>
                          <span className="font-mono-tabular text-slate-800 font-medium">
                            {lugMetrics.boltPitch} мм
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="h-px bg-slate-100" />

            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Кріплення на щоглу (трубу)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Зйомний паз · під 3 стяжки 5 мм
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={Boolean(config.poleMount?.enabled)}
                    onChange={(e) => updatePoleMount({ enabled: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span className="text-xs font-medium text-slate-700">Увімк.</span>
                </label>
              </div>

              {config.poleMount?.enabled && (() => {
                const pm = config.poleMount;
                const poleMetrics = getPoleMountMetrics(config);
                return (
                  <div className="space-y-3.5 p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                    <div>
                      <span className="text-xs font-medium text-slate-700 block mb-1.5">
                        Розташування на корпусі
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {([
                          ['back', 'Задня стінка'],
                          ['bottom', 'Дно корпусу'],
                          ['left', 'Ліва стінка'],
                          ['right', 'Права стінка'],
                        ] as [PoleMountPlacement, string][]).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => updatePoleMount({ placement: val })}
                            className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                              poleMetrics.placement === val
                                ? 'border-blue-600 bg-blue-50 text-blue-800 font-semibold'
                                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <NumericControl
                        label="Діаметр труби (щогли)"
                        value={pm.pipeDiameter}
                        min={16}
                        max={120}
                        step={1}
                        onChange={(v) => updatePoleMount({ pipeDiameter: v })}
                      />
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] text-slate-400">Труба:</span>
                        <div className="flex items-center gap-1 flex-wrap justify-end">
                          {[20, 25, 32, 40, 50, 63, 75, 90].map((dia) => (
                            <button
                              key={dia}
                              type="button"
                              onClick={() => updatePoleMount({ pipeDiameter: dia })}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular border cursor-pointer transition-colors ${
                                Math.abs(pm.pipeDiameter - dia) < 0.5
                                  ? 'border-blue-600 bg-blue-50 text-blue-800 font-semibold'
                                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                              }`}
                            >
                              Ø{dia}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <NumericControl
                      label="Зазор посадки (паз–кріплення)"
                      value={pm.tolerance}
                      min={0.1}
                      max={0.6}
                      step={0.05}
                      onChange={(v) => updatePoleMount({ tolerance: v })}
                    />

                    <div className="pt-1.5 border-t border-slate-200/80 text-[11px] text-slate-500 space-y-1">
                      <div className="flex justify-between">
                        <span>Ширина кріплення (сідла):</span>
                        <span className="font-mono-tabular text-slate-800 font-medium">
                          {poleMetrics.saddleWidth} мм
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Стяжки кріплення до труби:</span>
                        <span className="font-mono-tabular text-slate-800 font-medium">
                          3 × 5.0 мм
                        </span>
                      </div>
                      <p className="pt-1 text-[11px] text-slate-500 leading-relaxed">
                        {poleMetrics.placement === 'bottom'
                          ? 'Паз на дні відкритий спереду та має клиновий упор ззаду: кріплення фіксується на трубі 3 стяжками, а корпус насувається спереду до упора. Дно лишається рівним для друку без підтримок.'
                          : 'Паз на стінці відкритий знизу та має клиновий упор зверху: кріплення фіксується на трубі 3 стяжками, а корпус одягається зверху до упора.'}
                      </p>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              <div className="flex justify-between">
                <span>Внутрішній простір:</span>
                <span className="font-mono-tabular text-slate-800 font-medium">
                  {innerW.toFixed(1)} × {innerD.toFixed(1)} × {innerH.toFixed(1)} мм
                </span>
              </div>
              <div className="flex justify-between">
                <span>Рекомендоване сопло:</span>
                <span className="font-mono-tabular text-slate-700">0.4 мм / шар 0.2 мм</span>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'lid' && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 mb-2.5">
                Конструкція кришки
              </h2>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['inset', 'Вставна з бортиком', 'Сідає врівень'],
                    ['slip', 'Накладна', 'Одягається зверху'],
                    ['snap', 'Із защіпкою', 'Фіксація по боках'],
                    ['hinged', 'На шарнірі із замком', 'Шарнір + паз спереду'],
                    ['none', 'Без кришки', 'Відкритий лоток'],
                  ] as [LidType, string, string][]
                ).map(([type, title, desc]) => {
                  const selected = config.lid.type === type;
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => {
                        updateLidField('type', type);
                        if (type !== 'none') onLidFocus();
                      }}
                      className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                        selected
                          ? 'border-blue-600 bg-blue-50/70 text-blue-950'
                          : 'border-slate-200 hover:border-slate-300 text-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold">{title}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {config.lid.type !== 'none' && (
              <>
                <div className="h-px bg-slate-100" />
                <div className="space-y-4">
                  <NumericControl
                    label="Товщина кришки"
                    value={config.lid.thickness}
                    min={1.2}
                    max={8.0}
                    step={0.2}
                    onChange={(v) => updateLidField('thickness', v)}
                  />
                  {config.lid.type !== 'hinged' && (
                    <NumericControl
                      label={config.lid.type === 'slip' ? 'Висота спідниці' : 'Висота бортика'}
                      value={config.lid.lipHeight}
                      min={2.0}
                      max={Math.max(4, Math.floor(innerH - 1))}
                      step={0.5}
                      onChange={(v) => updateLidField('lipHeight', v)}
                    />
                  )}
                  <NumericControl
                    label="Зазор (допуск посадки)"
                    value={config.lid.tolerance}
                    min={0.05}
                    max={1.0}
                    step={0.05}
                    onChange={(v) => updateLidField('tolerance', v)}
                  />
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Для FDM-принтера оптимальний зазор становить 0.20–0.30 мм на сторону. За тугої посадки збільште до 0.35 мм.
                  </p>

                  {config.lid.type === 'hinged' && (
                    <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 space-y-1.5 leading-relaxed">
                      <div>
                        Друк з 2 окремих деталей (корпус і кришка) без підтримок — кришка кладеться лицьовою стороною на стіл.
                      </div>
                      <div>
                        Шарнір ззаду має С-подібні защіпні петлі: після друку кришка під кутом ~90° замикається на осі корпусу та не злітає сама по собі.
                      </div>
                      <div>
                        Спереду на корпусі вирізано паз фіксації — пружний язичок кришки клацає в паз при закритті та відкривається легким рухом пальця.
                      </div>
                    </div>
                  )}

                  {(config.lid.type === 'inset' || config.lid.type === 'snap') && (
                    <>
                      <label className="flex items-center gap-2.5 pt-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.lid.fingerNotch}
                          onChange={(e) => updateLidField('fingerNotch', e.target.checked)}
                          className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                        />
                        <span className="text-xs font-medium text-slate-700">
                          Виїмка під палець на передній грані
                        </span>
                      </label>

                      <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 space-y-1">
                        <div>
                          Прорізи в перегородках під внутрішній бортик кришки формуються автоматично із зазором {config.lid.tolerance.toFixed(2)} мм.
                        </div>
                        {config.lid.type === 'snap' && (
                          <div>
                            Місця защіпок: вікна на лівій і правій стінках корпусу та відповідні язички з фаскою на бортику кришки.
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === 'holes' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Отвори і вирізи
                </h2>
                <p className="text-xs text-slate-500">Точні координати від центру грані</p>
              </div>
              <button
                type="button"
                onClick={addHole}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Додати</span>
              </button>
            </div>

            {config.holes.length === 0 ? (
              <div className="border border-dashed border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
                Отворів поки немає. Додайте виріз під роз'єм, кнопку, кабель або вентиляцію.
              </div>
            ) : (
              <div className="space-y-3">
                {config.holes.map((hole) => (
                  <div
                    key={hole.id}
                    className="border border-slate-200 rounded-xl p-3 space-y-3 bg-slate-50/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="text"
                        value={hole.label}
                        onChange={(e) => updateHole(hole.id, { label: e.target.value })}
                        className="text-xs font-semibold text-slate-900 bg-transparent border-b border-transparent focus:border-blue-600 focus:outline-none px-0.5 py-0.5 flex-1 min-w-0"
                      />
                      <button
                        type="button"
                        onClick={() => removeHole(hole.id)}
                        className="p-1 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                        title="Видалити отвір"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Поверхня</label>
                        <select
                          value={hole.surface}
                          onChange={(e) =>
                            updateHole(hole.id, { surface: e.target.value as BoxSurface })
                          }
                          className="w-full text-xs bg-white border border-slate-200 rounded-md px-2 py-1.5 focus:outline-none focus:border-blue-600"
                        >
                          {(Object.keys(SURFACE_LABELS) as BoxSurface[]).map((s) => (
                            <option key={s} value={s} disabled={s === 'lid' && config.lid.type === 'none'}>
                              {SURFACE_LABELS[s]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Форма</label>
                        <select
                          value={hole.shape}
                          onChange={(e) => {
                            const nextShape = e.target.value as HoleShape;
                            if (nextShape === 'fan-grille') {
                              const nextDia = hole.diameter < 25 ? 40 : hole.diameter;
                              const spec = getDefaultFanMountSpec(nextDia);
                              updateHole(hole.id, {
                                shape: nextShape,
                                diameter: nextDia,
                                grilleRings: hole.grilleRings ?? 3,
                                grilleSpokes: hole.grilleSpokes ?? 4,
                                grilleBarWidth: hole.grilleBarWidth ?? 2.0,
                                grilleMountHoles: hole.grilleMountHoles ?? true,
                                grilleMountPitch: hole.grilleMountPitch ?? spec.pitch,
                                grilleMountDiameter: hole.grilleMountDiameter ?? spec.screwDia,
                              });
                            } else if (
                              nextShape === 'vent-straight' ||
                              nextShape === 'vent-angled' ||
                              nextShape === 'vent-brick'
                            ) {
                              updateHole(hole.id, {
                                shape: nextShape,
                                width: hole.width < 18 ? 44 : hole.width,
                                height: hole.height < 14 ? 24 : hole.height,
                                cornerRadius: nextShape === 'vent-straight' ? hole.cornerRadius : 0,
                                ventSlotWidth:
                                  hole.ventSlotWidth ?? (nextShape === 'vent-brick' ? 3.5 : 2.5),
                                ventBarWidth: hole.ventBarWidth ?? 2.0,
                                ventAngle: hole.ventAngle ?? 45,
                                ventOrientation: hole.ventOrientation ?? 'horizontal',
                                ventBrickLength: hole.ventBrickLength ?? 10,
                              });
                            } else {
                              updateHole(hole.id, { shape: nextShape });
                            }
                          }}
                          className="w-full text-xs bg-white border border-slate-200 rounded-md px-2 py-1.5 focus:outline-none focus:border-blue-600"
                        >
                          <option value="circle">Круглий</option>
                          <option value="rect">Прямокутник</option>
                          <option value="slot">Овальний паз</option>
                          <option value="fan-grille">Решітка кулера (кругла)</option>
                          <option value="vent-straight">Пряма вентиляція</option>
                          <option value="vent-angled">Коса вентиляція</option>
                          <option value="vent-brick">Вентиляція (цегляна кладка)</option>
                        </select>
                      </div>
                    </div>

                    {hole.shape === 'circle' ? (
                      <NumericControl
                        label="Діаметр"
                        value={hole.diameter}
                        min={1.5}
                        max={160}
                        step={0.5}
                        onChange={(v) => updateHole(hole.id, { diameter: v })}
                      />
                    ) : hole.shape === 'fan-grille' ? (() => {
                      const mount = getFanGrilleMountMetrics(hole);
                      return (
                        <div className="space-y-3">
                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-[11px] text-slate-500">Типорозмір кулера</span>
                              <div className="flex items-center gap-1">
                                {[40, 60, 80, 120].map((size) => (
                                  <button
                                    key={size}
                                    type="button"
                                    onClick={() => {
                                      const spec = getDefaultFanMountSpec(size);
                                      updateHole(hole.id, {
                                        diameter: size,
                                        grilleMountPitch: spec.pitch,
                                        grilleMountDiameter: spec.screwDia,
                                      });
                                    }}
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular border cursor-pointer transition-colors ${
                                      Math.round(hole.diameter) === size
                                        ? 'border-blue-600 bg-blue-50 text-blue-700 font-semibold'
                                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                                    }`}
                                  >
                                    {size}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <NumericControl
                              label="Діаметр решітки"
                              value={hole.diameter}
                              min={18}
                              max={200}
                              step={1}
                              onChange={(v) => updateHole(hole.id, { diameter: v })}
                            />
                          </div>
                          <NumericControl
                            label="Кількість кілець"
                            value={hole.grilleRings ?? 3}
                            min={2}
                            max={7}
                            step={1}
                            unit="шт"
                            onChange={(v) => updateHole(hole.id, { grilleRings: Math.round(v) })}
                          />
                          <NumericControl
                            label="Кількість променів"
                            value={hole.grilleSpokes ?? 4}
                            min={3}
                            max={8}
                            step={1}
                            unit="шт"
                            onChange={(v) => updateHole(hole.id, { grilleSpokes: Math.round(v) })}
                          />
                          <NumericControl
                            label="Товщина перемичок"
                            value={hole.grilleBarWidth ?? 2.0}
                            min={1.0}
                            max={4.5}
                            step={0.2}
                            onChange={(v) => updateHole(hole.id, { grilleBarWidth: v })}
                          />
                          <label className="flex items-center gap-2 cursor-pointer pt-0.5">
                            <input
                              type="checkbox"
                              checked={mount.enabled}
                              onChange={(e) =>
                                updateHole(hole.id, { grilleMountHoles: e.target.checked })
                              }
                              className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600"
                            />
                            <span className="text-xs text-slate-700">
                              4 кріпильні отвори під гвинти
                            </span>
                          </label>

                          {mount.enabled && (
                            <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2.5">
                              <div className="flex items-center justify-between gap-2 text-[11px] pb-1.5 border-b border-slate-100">
                                <span className="text-slate-600 font-medium">
                                  Між центрами болтів
                                </span>
                                <div className="text-right font-mono-tabular">
                                  <span className="font-semibold text-amber-700">
                                    {mount.pitch} × {mount.pitch} мм
                                  </span>
                                  <span className="text-slate-400 ml-1.5">
                                    (діаг. {mount.diagonal})
                                  </span>
                                </div>
                              </div>

                              <NumericControl
                                label="Відстань між болтами"
                                value={mount.pitch}
                                min={8}
                                max={190}
                                step={0.5}
                                onChange={(v) => updateHole(hole.id, { grilleMountPitch: v })}
                              />

                              <div className="space-y-2">
                                <NumericControl
                                  label="Діаметр отв. під болт"
                                  value={mount.screwDia}
                                  min={1.5}
                                  max={12}
                                  step={0.1}
                                  onChange={(v) => updateHole(hole.id, { grilleMountDiameter: v })}
                                />
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-[10px] text-slate-400">Гвинт:</span>
                                  <div className="flex items-center gap-1 flex-wrap justify-end">
                                    {(
                                      [
                                        ['M2.5', 2.7],
                                        ['M3', 3.4],
                                        ['M4', 4.3],
                                        ['M5', 5.3],
                                      ] as [string, number][]
                                    ).map(([name, dia]) => (
                                      <button
                                        key={name}
                                        type="button"
                                        onClick={() =>
                                          updateHole(hole.id, { grilleMountDiameter: dia })
                                        }
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular border cursor-pointer transition-colors ${
                                          Math.abs(mount.screwDia - dia) < 0.06
                                            ? 'border-amber-600 bg-amber-50 text-amber-800 font-semibold'
                                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300'
                                        }`}
                                      >
                                        {name} · {dia}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })() : hole.shape === 'vent-straight' ||
                      hole.shape === 'vent-angled' ||
                      hole.shape === 'vent-brick' ? (
                      <div className="space-y-3">
                        <NumericControl
                          label="Ширина зони"
                          value={hole.width}
                          min={8}
                          max={240}
                          step={1}
                          onChange={(v) => updateHole(hole.id, { width: v })}
                        />
                        <NumericControl
                          label="Висота зони"
                          value={hole.height}
                          min={8}
                          max={240}
                          step={1}
                          onChange={(v) => updateHole(hole.id, { height: v })}
                        />

                        {hole.shape === 'vent-straight' && (
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">
                              Напрямок прорізів
                            </label>
                            <div className="grid grid-cols-2 gap-1.5">
                              {(
                                [
                                  ['horizontal', 'Горизонтальні'],
                                  ['vertical', 'Вертикальні'],
                                ] as ['horizontal' | 'vertical', string][]
                              ).map(([dir, lbl]) => {
                                const active = (hole.ventOrientation ?? 'horizontal') === dir;
                                return (
                                  <button
                                    key={dir}
                                    type="button"
                                    onClick={() => updateHole(hole.id, { ventOrientation: dir })}
                                    className={`py-1 px-2 rounded-md text-xs border cursor-pointer transition-colors ${
                                      active
                                        ? 'border-blue-600 bg-blue-50 text-blue-700 font-medium'
                                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                                    }`}
                                  >
                                    {lbl}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {hole.shape === 'vent-angled' && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] text-slate-500">Швидкий кут</span>
                              <div className="flex items-center gap-1">
                                {[-45, 30, 45, 60].map((deg) => (
                                  <button
                                    key={deg}
                                    type="button"
                                    onClick={() => updateHole(hole.id, { ventAngle: deg })}
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular border cursor-pointer transition-colors ${
                                      Math.round(hole.ventAngle ?? 45) === deg
                                        ? 'border-blue-600 bg-blue-50 text-blue-700 font-semibold'
                                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                                    }`}
                                  >
                                    {deg}°
                                  </button>
                                ))}
                              </div>
                            </div>
                            <NumericControl
                              label="Кут нахилу"
                              value={hole.ventAngle ?? 45}
                              min={-75}
                              max={75}
                              step={5}
                              unit="°"
                              onChange={(v) => updateHole(hole.id, { ventAngle: v })}
                            />
                          </div>
                        )}

                        {hole.shape === 'vent-brick' && (
                          <NumericControl
                            label="Довжина комірки («цеглини»)"
                            value={hole.ventBrickLength ?? 10}
                            min={3}
                            max={40}
                            step={0.5}
                            onChange={(v) => updateHole(hole.id, { ventBrickLength: v })}
                          />
                        )}

                        <NumericControl
                          label={
                            hole.shape === 'vent-brick' ? 'Висота комірки' : 'Ширина прорізу'
                          }
                          value={hole.ventSlotWidth ?? (hole.shape === 'vent-brick' ? 3.5 : 2.5)}
                          min={1.0}
                          max={16}
                          step={0.2}
                          onChange={(v) => updateHole(hole.id, { ventSlotWidth: v })}
                        />
                        <NumericControl
                          label="Товщина перемички"
                          value={hole.ventBarWidth ?? 2.0}
                          min={1.0}
                          max={10}
                          step={0.2}
                          onChange={(v) => updateHole(hole.id, { ventBarWidth: v })}
                        />
                        <NumericControl
                          label={
                            hole.shape === 'vent-straight'
                              ? 'Заокруглення прорізів'
                              : 'Заокруглення області'
                          }
                          value={hole.cornerRadius}
                          min={0}
                          max={Math.min(hole.width, hole.height) / 2}
                          step={0.5}
                          onChange={(v) => updateHole(hole.id, { cornerRadius: v })}
                        />
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <NumericControl
                          label="Ширина вирізу"
                          value={hole.width}
                          min={2}
                          max={200}
                          step={0.5}
                          onChange={(v) => updateHole(hole.id, { width: v })}
                        />
                        <NumericControl
                          label="Висота вирізу"
                          value={hole.height}
                          min={2}
                          max={200}
                          step={0.5}
                          onChange={(v) => updateHole(hole.id, { height: v })}
                        />
                        {hole.shape === 'rect' && (
                          <NumericControl
                            label="Заокруглення кутів"
                            value={hole.cornerRadius}
                            min={0}
                            max={Math.min(hole.width, hole.height) / 2}
                            step={0.5}
                            onChange={(v) => updateHole(hole.id, { cornerRadius: v })}
                          />
                        )}
                      </div>
                    )}

                    <div className="space-y-3 pt-1 border-t border-slate-200/70">
                      <NumericControl
                        label="Зміщення по X"
                        value={hole.offsetX}
                        min={-160}
                        max={160}
                        step={0.5}
                        onChange={(v) => updateHole(hole.id, { offsetX: v })}
                      />
                      <NumericControl
                        label="Зміщення по Y"
                        value={hole.offsetY}
                        min={-160}
                        max={160}
                        step={0.5}
                        onChange={(v) => updateHole(hole.id, { offsetY: v })}
                      />
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span className="font-mono-tabular">{getFaceBoundsText(hole.surface)}</span>
                        <button
                          type="button"
                          onClick={() => updateHole(hole.id, { offsetX: 0, offsetY: 0 })}
                          className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 font-medium cursor-pointer"
                        >
                          <Crosshair className="w-3 h-3" />
                          <span>Центр</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'dividers' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Внутрішні перегородки
                </h2>
                <p className="text-xs text-slate-500">Стінки відсіків і роздільники</p>
              </div>
              <button
                type="button"
                onClick={addDivider}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Додати</span>
              </button>
            </div>

            {/* Live Compartment Width x Depth Readout & 2D Top-Down Plan */}
            {(() => {
              const { compartments } = computeCompartments(config);
              const pad = 4;
              const vbW = innerW + pad * 2;
              const vbH = innerD + pad * 2;
              return (
                <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">
                      Простір у відсіках (Ш × Г)
                    </span>
                    <span className="font-mono-tabular text-[11px] text-slate-500">
                      {compartments.length}{' '}
                      {compartments.length === 1
                        ? 'відсік'
                        : compartments.length < 5
                          ? 'відсіки'
                          : 'відсіків'}
                    </span>
                  </div>

                  {/* Proportional top-down schematic */}
                  <div className="w-full rounded-lg bg-slate-50 border border-slate-200/80 p-2 flex items-center justify-center">
                    <svg
                      viewBox={`${-vbW / 2} ${-vbH / 2} ${vbW} ${vbH}`}
                      className="w-full max-h-32 overflow-visible"
                      aria-label="Схема внутрішніх відсіків зверху"
                    >
                      <rect
                        x={-innerW / 2}
                        y={-innerD / 2}
                        width={innerW}
                        height={innerD}
                        rx={Math.max(0.5, config.cornerRadius - config.wallThickness)}
                        fill="#FFFFFF"
                        stroke="#94A3B8"
                        strokeWidth={Math.max(0.6, innerW * 0.008)}
                      />
                      {compartments.map((c) => {
                        const fontSize = Math.max(3.2, Math.min(8, Math.min(c.width, c.depth) * 0.22));
                        const fitsText = c.width >= 16 && c.depth >= 12;
                        return (
                          <g key={c.index}>
                            <rect
                              x={c.x0 + 0.3}
                              y={c.z0 + 0.3}
                              width={Math.max(0.4, c.width - 0.6)}
                              height={Math.max(0.4, c.depth - 0.6)}
                              fill="rgba(37, 99, 235, 0.06)"
                              stroke="#CBD5E1"
                              strokeWidth={Math.max(0.35, innerW * 0.004)}
                            />
                            {fitsText && (
                              <text
                                x={c.centerX}
                                y={c.centerZ}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fontSize={fontSize}
                                fontFamily="JetBrains Mono, monospace"
                                fill="#1E293B"
                              >
                                {c.width}×{c.depth}
                              </text>
                            )}
                          </g>
                        );
                      })}
                    </svg>
                  </div>

                  {/* Exact tabular dimensions list (Width x Depth, no height) */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-0.5 text-[11px]">
                    {compartments.map((c) => (
                      <div
                        key={c.index}
                        className="flex items-center justify-between gap-1.5 py-0.5 border-b border-slate-100 last:border-b-0"
                      >
                        <span className="text-slate-500">Відсік {c.index}</span>
                        <span className="font-mono-tabular font-medium text-slate-900">
                          {c.width} × {c.depth} мм
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Smart Partition Between Holes Helper */}
            {config.holes.length >= 2 && (
              <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/50 space-y-2.5">
                <div className="text-xs font-semibold text-slate-900">
                  Перегородка точно між отворами
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={selectedHoleA || config.holes[0]?.id}
                    onChange={(e) => setSelectedHoleA(e.target.value)}
                    className="text-xs bg-white border border-slate-200 rounded-md px-2 py-1.5"
                  >
                    {config.holes.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={selectedHoleB || config.holes[1]?.id}
                    onChange={(e) => setSelectedHoleB(e.target.value)}
                    className="text-xs bg-white border border-slate-200 rounded-md px-2 py-1.5"
                  >
                    {config.holes.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={addDividerBetweenHoles}
                  className="w-full py-1.5 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors cursor-pointer"
                >
                  Поставити перегородку між ними
                </button>
              </div>
            )}

            {/* Quick M x N Grid Generator */}
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  Швидка сітка відсіків
                </span>
                <span className="text-[11px] font-mono-tabular text-slate-500">
                  {gridCols} × {gridRows}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-500 mb-0.5">По X</label>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={gridCols}
                    onChange={(e) => setGridCols(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                    className="w-full text-xs font-mono-tabular bg-white border border-slate-200 rounded px-2 py-1"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-0.5">По Z</label>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={gridRows}
                    onChange={(e) => setGridRows(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
                    className="w-full text-xs font-mono-tabular bg-white border border-slate-200 rounded px-2 py-1"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-0.5">Товщ. мм</label>
                  <input
                    type="number"
                    min={0.8}
                    max={6}
                    step={0.2}
                    value={gridWall}
                    onChange={(e) =>
                      setGridWall(Math.max(0.8, Math.min(6, Number(e.target.value) || 1.6)))
                    }
                    className="w-full text-xs font-mono-tabular bg-white border border-slate-200 rounded px-2 py-1"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={generateDividerGrid}
                className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium transition-colors cursor-pointer"
              >
                <Grid2x2Plus className="w-3.5 h-3.5" />
                <span>Згенерувати сітку</span>
              </button>
            </div>

            {config.dividers.length === 0 ? (
              <div className="border border-dashed border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
                Внутрішніх перегородок немає. Додайте стінку вручну, між отворами або через сітку.
              </div>
            ) : (
              <div className="space-y-3">
                {config.dividers.map((div) => {
                  const posLimit = Number(
                    (((div.axis === 'x' ? innerW : innerD) / 2) - div.thickness / 2 - 0.5).toFixed(1),
                  );
                  const spanLimit = Number(
                    ((div.axis === 'x' ? innerD : innerW) / 2).toFixed(1),
                  );

                  return (
                    <div
                      key={div.id}
                      className="border border-slate-200 rounded-xl p-3 space-y-3 bg-slate-50/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="text"
                          value={div.label}
                          onChange={(e) => updateDivider(div.id, { label: e.target.value })}
                          className="text-xs font-semibold text-slate-900 bg-transparent border-b border-transparent focus:border-blue-600 focus:outline-none px-0.5 py-0.5 flex-1 min-w-0"
                        />
                        <button
                          type="button"
                          onClick={() => removeDivider(div.id)}
                          className="p-1 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                          title="Видалити перегородку"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Напрямок</label>
                        <select
                          value={div.axis}
                          onChange={(e) =>
                            updateDivider(div.id, { axis: e.target.value as DividerAxis })
                          }
                          className="w-full text-xs bg-white border border-slate-200 rounded-md px-2 py-1.5 focus:outline-none focus:border-blue-600"
                        >
                          <option value="x">Поперек ширини X (стінка вздовж глибини Z)</option>
                          <option value="z">Поперек глибини Z (стінка вздовж ширини X)</option>
                        </select>
                      </div>

                      <NumericControl
                        label={div.axis === 'x' ? 'Позиція по X' : 'Позиція по Z'}
                        value={div.position}
                        min={-Math.max(1, posLimit)}
                        max={Math.max(1, posLimit)}
                        step={0.5}
                        onChange={(v) => updateDivider(div.id, { position: v })}
                      />
                      <NumericControl
                        label="Товщина перегородки"
                        value={div.thickness}
                        min={0.8}
                        max={8.0}
                        step={0.2}
                        onChange={(v) => updateDivider(div.id, { thickness: v })}
                      />
                      <NumericControl
                        label="Висота перегородки"
                        value={div.height}
                        min={4}
                        max={Math.max(5, Number(innerH.toFixed(1)))}
                        step={0.5}
                        onChange={(v) => updateDivider(div.id, { height: v })}
                      />

                      {/* Span Control */}
                      <div className="pt-1 border-t border-slate-200/70 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] text-slate-600 font-medium">Довжина стінки</span>
                          <div className="flex items-center gap-1 bg-slate-200/70 p-0.5 rounded-md">
                            <button
                              type="button"
                              onClick={() => updateDivider(div.id, { spanMode: 'full' })}
                              className={`px-2 py-0.5 text-[11px] rounded cursor-pointer ${
                                div.spanMode === 'full'
                                  ? 'bg-white text-slate-900 font-medium shadow-xs'
                                  : 'text-slate-600'
                              }`}
                            >
                              На всю ширину
                            </button>
                            <button
                              type="button"
                              onClick={() => updateDivider(div.id, { spanMode: 'custom' })}
                              className={`px-2 py-0.5 text-[11px] rounded cursor-pointer ${
                                div.spanMode === 'custom'
                                  ? 'bg-white text-slate-900 font-medium shadow-xs'
                                  : 'text-slate-600'
                              }`}
                            >
                              Часткова
                            </button>
                          </div>
                        </div>

                        {div.spanMode === 'custom' && (
                          <div className="space-y-2.5">
                            <NumericControl
                              label="Початок прольоту"
                              value={div.spanStart}
                              min={-spanLimit}
                              max={spanLimit}
                              step={1}
                              onChange={(v) => updateDivider(div.id, { spanStart: v })}
                            />
                            <NumericControl
                              label="Кінець прольоту"
                              value={div.spanEnd}
                              min={-spanLimit}
                              max={spanLimit}
                              step={1}
                              onChange={(v) => updateDivider(div.id, { spanEnd: v })}
                            />
                          </div>
                        )}
                      </div>

                      {/* Notch / Wire Pass-through */}
                      <div className="pt-1 border-t border-slate-200/70 space-y-2.5">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={div.hasNotch}
                            onChange={(e) =>
                              updateDivider(div.id, { hasNotch: e.target.checked })
                            }
                            className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600"
                          />
                          <span className="text-xs text-slate-700 font-medium">
                            Виріз зверху (під кабель / захоплення)
                          </span>
                        </label>
                        {div.hasNotch && (
                          <div className="space-y-2.5 pl-1">
                            <NumericControl
                              label="Ширина вирізу"
                              value={div.notchWidth}
                              min={4}
                              max={Math.max(8, Math.floor(spanLimit * 1.6))}
                              step={1}
                              onChange={(v) => updateDivider(div.id, { notchWidth: v })}
                            />
                            <NumericControl
                              label="Глибина вирізу"
                              value={div.notchDepth}
                              min={2}
                              max={Math.max(3, Math.floor(div.height - 2))}
                              step={0.5}
                              onChange={(v) => updateDivider(div.id, { notchDepth: v })}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'decor' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Текст і логотипи
                </h2>
                <p className="text-xs text-slate-500">Рельєф або гравіювання в STL</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => addDecoration('text')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Текст</span>
                </button>
                <button
                  type="button"
                  onClick={() => addDecoration('logo')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Лого</span>
                </button>
              </div>
            </div>

            {config.decorations.length === 0 ? (
              <div className="border border-dashed border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
                Написів і логотипів немає. Додайте 3D-текст (кирилиця/латиниця) або завантажте SVG/PNG логотип.
              </div>
            ) : (
              <div className="space-y-3">
                {config.decorations.map((deco) => (
                  <div
                    key={deco.id}
                    className="border border-slate-200 rounded-xl p-3 space-y-3 bg-slate-50/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {deco.kind === 'text' ? `Текст: «${deco.text || '…'}»` : 'Логотип'}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeDecoration(deco.id)}
                        className="p-1 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                        title="Видалити елемент"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Поверхня</label>
                        <select
                          value={deco.surface}
                          onChange={(e) =>
                            updateDecoration(deco.id, {
                              surface: e.target.value as DecorationSurface,
                            })
                          }
                          className="w-full text-xs bg-white border border-slate-200 rounded-md px-2 py-1.5"
                        >
                          {(Object.keys(DECOR_SURFACE_LABELS) as DecorationSurface[]).map((s) => (
                            <option
                              key={s}
                              value={s}
                              disabled={s === 'lid' && config.lid.type === 'none'}
                            >
                              {DECOR_SURFACE_LABELS[s]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Режим 3D</label>
                        <select
                          value={deco.mode}
                          onChange={(e) =>
                            updateDecoration(deco.id, {
                              mode: e.target.value as DecorationItem['mode'],
                            })
                          }
                          className="w-full text-xs bg-white border border-slate-200 rounded-md px-2 py-1.5"
                        >
                          <option value="emboss">Опуклий (назовні)</option>
                          <option value="engrave">Гравіювання (всередину)</option>
                        </select>
                      </div>
                    </div>

                    {deco.kind === 'text' ? (
                      <div className="space-y-3">
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">
                            Напис (підтримується кирилиця)
                          </label>
                          <input
                            type="text"
                            value={deco.text}
                            maxLength={48}
                            onChange={(e) =>
                              updateDecoration(deco.id, { text: e.target.value })
                            }
                            placeholder="Введіть текст..."
                            className="w-full text-xs bg-white border border-slate-200 rounded-md px-2.5 py-1.5 focus:outline-none focus:border-blue-600"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">
                              Шрифт ({FONT_OPTIONS.length})
                            </label>
                            <select
                              value={deco.fontFamily}
                              onChange={(e) =>
                                updateDecoration(deco.id, {
                                  fontFamily: e.target.value as DecorationItem['fontFamily'],
                                })
                              }
                              className="w-full text-xs bg-white border border-slate-200 rounded-md px-2 py-1.5"
                            >
                              {FONT_OPTIONS.map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.label} ({f.tag})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">Накреслення</label>
                            {FONT_OPTIONS.find((f) => f.id === deco.fontFamily)?.singleWeight400 ? (
                              <div className="w-full text-xs bg-slate-100 text-slate-500 border border-slate-200 rounded-md px-2 py-1.5">
                                Єдине (стандарт)
                              </div>
                            ) : (
                              <select
                                value={deco.fontWeight}
                                onChange={(e) =>
                                  updateDecoration(deco.id, {
                                    fontWeight: e.target.value as DecorationItem['fontWeight'],
                                  })
                                }
                                className="w-full text-xs bg-white border border-slate-200 rounded-md px-2 py-1.5"
                              >
                                <option value="700">Жирний (700)</option>
                                <option value="500">Середній (500)</option>
                              </select>
                            )}
                          </div>
                        </div>
                        <NumericControl
                          label="Висота шрифту"
                          value={deco.fontSize}
                          min={5}
                          max={48}
                          step={0.5}
                          onChange={(v) => updateDecoration(deco.id, { fontSize: v })}
                        />
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <label className="block text-[11px] text-slate-500">
                              Бібліотека іконок ({BUILTIN_LOGOS.length})
                            </label>
                          </div>
                          <div className="grid grid-cols-4 gap-1 bg-slate-200/60 p-0.5 rounded-lg">
                            {(
                              [
                                ['all', 'Усі'],
                                ['tech', 'Електро'],
                                ['maker', 'Майстер'],
                                ['symbols', 'Знаки'],
                              ] as ['all' | LogoCategory, string][]
                            ).map(([cat, lbl]) => {
                              const active = logoCategoryFilter === cat;
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  onClick={() => setLogoCategoryFilter(cat)}
                                  className={`py-1 px-1 rounded-md text-[10px] font-medium transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-white text-blue-700 shadow-xs'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  {lbl}
                                </button>
                              );
                            })}
                          </div>
                          <div className="grid grid-cols-4 gap-1.5 max-h-56 overflow-y-auto cad-scroll pr-0.5">
                            {BUILTIN_LOGOS.filter(
                              (logo) =>
                                logoCategoryFilter === 'all' ||
                                logo.category === logoCategoryFilter,
                            ).map((logo) => {
                              const active = deco.logoPresetId === logo.id;
                              return (
                                <button
                                  key={logo.id}
                                  type="button"
                                  title={logo.name}
                                  onClick={() =>
                                    updateDecoration(deco.id, { logoPresetId: logo.id })
                                  }
                                  className={`p-2 rounded-lg border flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                                    active
                                      ? 'border-blue-600 bg-blue-50 text-blue-900'
                                      : 'border-slate-200 bg-white hover:border-slate-300 text-slate-700'
                                  }`}
                                >
                                  <div
                                    className="w-5 h-5 [&>svg]:w-full [&>svg]:h-full"
                                    dangerouslySetInnerHTML={{ __html: logo.svg }}
                                  />
                                  <span className="text-[10px] truncate max-w-full">
                                    {logo.name}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <label className="flex items-center justify-center gap-2 w-full py-2 px-3 rounded-lg border border-dashed border-slate-300 bg-white hover:border-blue-500 text-xs font-medium text-slate-700 cursor-pointer transition-colors">
                          <Upload className="w-3.5 h-3.5 text-blue-600" />
                          <span>Завантажити свій SVG або PNG/JPG</span>
                          <input
                            type="file"
                            accept=".svg,image/svg+xml,image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) =>
                              handleLogoFileUpload(deco.id, e.target.files?.[0])
                            }
                          />
                        </label>

                        <NumericControl
                          label="Розмір логотипа"
                          value={deco.logoSize}
                          min={8}
                          max={120}
                          step={1}
                          onChange={(v) => updateDecoration(deco.id, { logoSize: v })}
                        />
                      </div>
                    )}

                    <div className="space-y-3 pt-1 border-t border-slate-200/70">
                      <NumericControl
                        label="Глибина / висота рельєфу"
                        value={deco.depth}
                        min={0.4}
                        max={4.0}
                        step={0.1}
                        onChange={(v) => updateDecoration(deco.id, { depth: v })}
                      />
                      <NumericControl
                        label="Зміщення по X"
                        value={deco.offsetX}
                        min={-140}
                        max={140}
                        step={0.5}
                        onChange={(v) => updateDecoration(deco.id, { offsetX: v })}
                      />
                      <NumericControl
                        label="Зміщення по Y"
                        value={deco.offsetY}
                        min={-140}
                        max={140}
                        step={0.5}
                        onChange={(v) => updateDecoration(deco.id, { offsetY: v })}
                      />
                      <NumericControl
                        label="Поворот"
                        value={deco.rotation}
                        min={-180}
                        max={180}
                        step={5}
                        unit="°"
                        onChange={(v) => updateDecoration(deco.id, { rotation: v })}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
