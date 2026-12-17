export type BoxSurface = 'front' | 'back' | 'left' | 'right' | 'bottom' | 'lid';
export type DecorationSurface = 'lid' | 'front' | 'back' | 'left' | 'right';
export type LidType = 'none' | 'inset' | 'slip' | 'snap' | 'hinged';
export type HoleShape =
  | 'circle'
  | 'rect'
  | 'slot'
  | 'fan-grille'
  | 'vent-straight'
  | 'vent-angled'
  | 'vent-brick';
export type DividerAxis = 'x' | 'z';
export type DecorationMode = 'emboss' | 'engrave';
export type DecorationKind = 'text' | 'logo';

export interface LidConfig {
  type: LidType;
  thickness: number;
  lipHeight: number;
  tolerance: number;
  fingerNotch: boolean;
}

export interface HoleItem {
  id: string;
  label: string;
  surface: BoxSurface;
  shape: HoleShape;
  offsetX: number;
  offsetY: number;
  diameter: number;
  width: number;
  height: number;
  cornerRadius: number;
  grilleRings?: number;
  grilleSpokes?: number;
  grilleBarWidth?: number;
  grilleMountHoles?: boolean;
  grilleMountPitch?: number;
  grilleMountDiameter?: number;
  ventSlotWidth?: number;
  ventBarWidth?: number;
  ventAngle?: number;
  ventOrientation?: 'horizontal' | 'vertical';
  ventBrickLength?: number;
}

export interface DividerItem {
  id: string;
  label: string;
  axis: DividerAxis;
  position: number;
  thickness: number;
  height: number;
  spanMode: 'full' | 'custom';
  spanStart: number;
  spanEnd: number;
  hasNotch: boolean;
  notchWidth: number;
  notchDepth: number;
}

export type FontFamily =
  | 'Manrope'
  | 'IBM Plex Sans'
  | 'JetBrains Mono'
  | 'Montserrat'
  | 'Oswald'
  | 'Russo One'
  | 'Rubik'
  | 'Comfortaa'
  | 'Roboto Slab'
  | 'Playfair Display'
  | 'Caveat'
  | 'Press Start 2P'
  | 'Georgia'
  | 'Impact';

export interface DecorationItem {
  id: string;
  kind: DecorationKind;
  surface: DecorationSurface;
  mode: DecorationMode;
  offsetX: number;
  offsetY: number;
  rotation: number;
  depth: number;
  text: string;
  fontFamily: FontFamily;
  fontWeight: '500' | '700';
  fontSize: number;
  logoPresetId: string;
  customSvg?: string;
  customRasterDataUrl?: string;
  logoSize: number;
}

export type MountingLugSides = 'left-right' | 'top-bottom';
export type MountingLugStyle = 'simple' | 'reinforced';

export interface MountingLugsConfig {
  enabled: boolean;
  sides: MountingLugSides;
  style: MountingLugStyle;
  holesPerSide: 1 | 2;
  holeDiameter: number;
  reach: number;
  thickness: number;
}

export type PoleMountPlacement = 'back' | 'left' | 'right' | 'bottom';

export interface PoleMountConfig {
  enabled: boolean;
  placement?: PoleMountPlacement;
  pipeDiameter: number;
  tolerance: number;
}

export interface BoxConfig {
  width: number;
  depth: number;
  height: number;
  wallThickness: number;
  bottomThickness: number;
  cornerRadius: number;
  lid: LidConfig;
  mountingLugs?: MountingLugsConfig;
  poleMount?: PoleMountConfig;
  holes: HoleItem[];
  dividers: DividerItem[];
  decorations: DecorationItem[];
}

export interface FilamentFinish {
  id: string;
  name: string;
  color: string;
  lidColor: string;
  roughness: number;
  metalness: number;
  clearcoat?: number;
}

export interface MeshStats {
  boxTriangles: number;
  lidTriangles: number;
  poleMountTriangles?: number;
  totalTriangles: number;
  volumeCm3: number;
  estimatedGrams: number;
  buildTimeMs: number;
  csgWarnings: string[];
}

export type CameraPreset = 'iso' | 'top' | 'front' | 'inside';
export type ExportTarget = 'both' | 'box' | 'lid' | 'pole-mount';
export type StlFormat = 'binary' | 'ascii';
