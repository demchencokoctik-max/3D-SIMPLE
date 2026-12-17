import React from 'react';
import { X } from 'lucide-react';
import { BOX_PRESETS, BoxPreset } from '../cad/presets';

interface PresetsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (preset: BoxPreset) => void;
}

export const PresetsModal: React.FC<PresetsModalProps> = ({ isOpen, onClose, onSelect }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-xl max-h-[85vh] flex flex-col bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Готові шаблони корпусів
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Оберіть базову конфігурацію для швидкого старту
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 overflow-y-auto">
          {BOX_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                onSelect(preset);
                onClose();
              }}
              className="text-left p-4 rounded-xl border border-slate-200 hover:border-blue-600 hover:bg-blue-50/40 transition-colors cursor-pointer space-y-1.5"
            >
              <div className="font-display text-sm font-semibold text-slate-900">
                {preset.name}
              </div>
              <div className="text-xs text-slate-600 leading-relaxed">{preset.summary}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
