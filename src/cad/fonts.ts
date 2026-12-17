import { FontFamily } from '../types/boxConfig';

export interface FontOption {
  id: FontFamily;
  label: string;
  tag: string;
  fallback: 'sans-serif' | 'serif' | 'monospace' | 'cursive';
  singleWeight400?: boolean;
}

export const FONT_OPTIONS: FontOption[] = [
  { id: 'Manrope', label: 'Manrope', tag: 'Гротеск', fallback: 'sans-serif' },
  { id: 'IBM Plex Sans', label: 'IBM Plex Sans', tag: 'Технічний', fallback: 'sans-serif' },
  { id: 'JetBrains Mono', label: 'JetBrains Mono', tag: 'Моноширинний', fallback: 'monospace' },
  { id: 'Montserrat', label: 'Montserrat', tag: 'Геометричний', fallback: 'sans-serif' },
  { id: 'Oswald', label: 'Oswald', tag: 'Вузький пром.', fallback: 'sans-serif' },
  {
    id: 'Russo One',
    label: 'Russo One',
    tag: 'Брутал / Техно',
    fallback: 'sans-serif',
    singleWeight400: true,
  },
  { id: 'Rubik', label: 'Rubik', tag: 'Заокруглений', fallback: 'sans-serif' },
  { id: 'Comfortaa', label: 'Comfortaa', tag: "М'який круглий", fallback: 'sans-serif' },
  { id: 'Roboto Slab', label: 'Roboto Slab', tag: 'Брусковий', fallback: 'serif' },
  { id: 'Playfair Display', label: 'Playfair Display', tag: 'Елегантний', fallback: 'serif' },
  { id: 'Caveat', label: 'Caveat', tag: 'Рукописний', fallback: 'cursive' },
  {
    id: 'Press Start 2P',
    label: 'Press Start 2P',
    tag: 'Піксель 8-bit',
    fallback: 'monospace',
    singleWeight400: true,
  },
  { id: 'Georgia', label: 'Georgia', tag: 'Класика', fallback: 'serif' },
  {
    id: 'Impact',
    label: 'Impact',
    tag: 'Плакатний',
    fallback: 'sans-serif',
    singleWeight400: true,
  },
];

export function resolveCanvasFontSpec(
  fontFamily: string,
  fontWeight: string,
  pxSize: number,
): { cssFont: string; effectiveWeight: string } {
  const opt = FONT_OPTIONS.find((f) => f.id === fontFamily);
  const effectiveWeight = opt?.singleWeight400 ? '400' : fontWeight;
  const fallback = opt?.fallback ?? 'sans-serif';
  return {
    cssFont: `${effectiveWeight} ${pxSize}px "${fontFamily}", ${fallback}`,
    effectiveWeight,
  };
}
