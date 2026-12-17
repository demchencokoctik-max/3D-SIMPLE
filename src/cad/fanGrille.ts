import { HoleItem } from '../types/boxConfig';

const STANDARD_FAN_SPECS: Record<number, { pitch: number; screwDia: number }> = {
  40: { pitch: 32.0, screwDia: 3.4 },
  50: { pitch: 40.0, screwDia: 3.4 },
  60: { pitch: 50.0, screwDia: 4.3 },
  70: { pitch: 60.0, screwDia: 4.3 },
  80: { pitch: 71.5, screwDia: 4.3 },
  92: { pitch: 82.5, screwDia: 4.3 },
  120: { pitch: 105.0, screwDia: 4.3 },
  140: { pitch: 124.5, screwDia: 4.3 },
};

export function getDefaultFanMountSpec(diameter: number): {
  pitch: number;
  screwDia: number;
} {
  const rounded = Math.round(diameter);
  const std = STANDARD_FAN_SPECS[rounded];
  if (std) return std;
  return {
    pitch: Number((diameter * 0.85).toFixed(1)),
    screwDia: diameter <= 55 ? 3.4 : 4.3,
  };
}

export function getFanGrilleMountMetrics(hole: HoleItem): {
  enabled: boolean;
  pitch: number;
  halfPitch: number;
  diagonal: number;
  screwDia: number;
} {
  const fanDia = Math.max(14, hole.diameter);
  const defaults = getDefaultFanMountSpec(fanDia);
  const pitch = Math.max(8, hole.grilleMountPitch ?? defaults.pitch);
  const screwDia = Math.max(1.2, Math.min(16, hole.grilleMountDiameter ?? defaults.screwDia));
  return {
    enabled: hole.grilleMountHoles ?? true,
    pitch: Number(pitch.toFixed(1)),
    halfPitch: pitch / 2,
    diagonal: Number((pitch * Math.SQRT2).toFixed(1)),
    screwDia: Number(screwDia.toFixed(1)),
  };
}
