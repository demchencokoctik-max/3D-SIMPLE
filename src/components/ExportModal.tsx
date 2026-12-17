import React, { useState } from 'react';
import { Download, X, Check } from 'lucide-react';
import { BoxConfig, ExportTarget, MeshStats, StlFormat } from '../types/boxConfig';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: BoxConfig;
  stats: MeshStats;
  hasLid: boolean;
  hasPoleMount: boolean;
  onExport: (opts: {
    target: ExportTarget;
    format: StlFormat;
    flipLidForPrint: boolean;
    fileNameBase: string;
  }) => { byteSize: number; fileName: string } | null;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  config,
  stats,
  hasLid,
  hasPoleMount,
  onExport,
}) => {
  const [target, setTarget] = useState<ExportTarget>(hasLid || hasPoleMount ? 'both' : 'box');
  const [format, setFormat] = useState<StlFormat>('binary');
  const [flipLidForPrint, setFlipLidForPrint] = useState(true);
  const [fileNameBase, setFileNameBase] = useState(
    `box_${config.width}x${config.depth}x${config.height}`,
  );
  const [customNameEdited, setCustomNameEdited] = useState(false);
  const [lastSaved, setLastSaved] = useState<{ byteSize: number; fileName: string } | null>(null);

  React.useEffect(() => {
    if (isOpen) {
      setLastSaved(null);
      if (!customNameEdited) {
        setFileNameBase(`box_${config.width}x${config.depth}x${config.height}`);
      }
      if (!hasLid && !hasPoleMount) {
        setTarget('box');
      } else if (!hasLid && target === 'lid') {
        setTarget('both');
      } else if (!hasPoleMount && target === 'pole-mount') {
        setTarget(hasLid ? 'both' : 'box');
      }
    }
  }, [isOpen, config.width, config.depth, config.height, hasLid, hasPoleMount, customNameEdited, target]);

  if (!isOpen) return null;

  const effectiveTarget: ExportTarget =
    !hasLid && !hasPoleMount
      ? 'box'
      : !hasLid && target === 'lid'
        ? 'both'
        : !hasPoleMount && target === 'pole-mount'
          ? hasLid
            ? 'both'
            : 'box'
          : target;

  const handleDownload = () => {
    const res = onExport({
      target: effectiveTarget,
      format,
      flipLidForPrint,
      fileNameBase,
    });
    if (res) {
      setLastSaved(res);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Експорт моделі в STL
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Mesh summary */}
          <div className="flex items-center justify-between text-xs text-slate-600 font-mono-tabular bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
            <span>{stats.totalTriangles.toLocaleString('uk-UA')} трикут.</span>
            <span aria-hidden="true">·</span>
            <span>{stats.volumeCm3.toFixed(1)} см³</span>
            <span aria-hidden="true">·</span>
            <span>~{Math.round(stats.estimatedGrams)} г PLA</span>
          </div>

          {/* What to export */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">
              Що включити до STL-файлу
            </label>
            <div className={`grid gap-2 ${hasPoleMount ? 'grid-cols-2' : 'grid-cols-3'}`}>
              {[
                {
                  id: 'both' as ExportTarget,
                  label: hasPoleMount
                    ? hasLid
                      ? 'Усі деталі (3 шт.)'
                      : 'Корпус + щогла'
                    : 'Корпус + кришка',
                  disabled: !hasLid && !hasPoleMount,
                },
                { id: 'box' as ExportTarget, label: 'Лише корпус', disabled: false },
                { id: 'lid' as ExportTarget, label: 'Лише кришка', disabled: !hasLid },
                ...(hasPoleMount
                  ? [
                      {
                        id: 'pole-mount' as ExportTarget,
                        label: 'Лише кріплення на щоглу',
                        disabled: false,
                      },
                    ]
                  : []),
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => setTarget(opt.id)}
                  className={`py-2 px-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    effectiveTarget === opt.id
                      ? 'border-blue-600 bg-blue-50 text-blue-800'
                      : 'border-slate-200 hover:border-slate-300 text-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Print orientation */}
          {hasLid && (effectiveTarget === 'both' || effectiveTarget === 'lid') && (
            <label className="flex items-start gap-2.5 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={flipLidForPrint}
                onChange={(e) => setFlipLidForPrint(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600"
              />
              <div>
                <div className="text-xs font-medium text-slate-800">
                  Розвернути кришку для друку без підтримок
                </div>
                <div className="text-[11px] text-slate-500">
                  Кладе кришку зовнішньою стороною на стіл (+Z вгору)
                </div>
              </div>
            </label>
          )}

          {/* STL Format */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">
              Формат STL
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setFormat('binary')}
                className={`py-2 px-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  format === 'binary'
                    ? 'border-blue-600 bg-blue-50 text-blue-900'
                    : 'border-slate-200 hover:border-slate-300 text-slate-700'
                }`}
              >
                <div className="text-xs font-semibold">Binary STL</div>
                <div className="text-[11px] text-slate-500">Компактний (рекомендується)</div>
              </button>
              <button
                type="button"
                onClick={() => setFormat('ascii')}
                className={`py-2 px-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  format === 'ascii'
                    ? 'border-blue-600 bg-blue-50 text-blue-900'
                    : 'border-slate-200 hover:border-slate-300 text-slate-700'
                }`}
              >
                <div className="text-xs font-semibold">ASCII STL</div>
                <div className="text-[11px] text-slate-500">Текстовий CAD-формат</div>
              </button>
            </div>
          </div>

          {/* Filename */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Імʼя файлу
            </label>
            <input
              type="text"
              value={fileNameBase}
              onChange={(e) => {
                setCustomNameEdited(true);
                setFileNameBase(e.target.value);
              }}
              className="w-full px-3 py-2 text-xs font-mono-tabular bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600 focus:bg-white"
            />
          </div>

          {lastSaved && (
            <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              <Check className="w-4 h-4 shrink-0 text-emerald-600" />
              <span className="truncate">
                Файл <strong className="font-mono-tabular">{lastSaved.fileName}</strong> (
                {(lastSaved.byteSize / 1024).toFixed(0)} КБ) збережено
              </span>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer"
          >
            Закрити
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Завантажити .STL</span>
          </button>
        </div>
      </div>
    </div>
  );
};
