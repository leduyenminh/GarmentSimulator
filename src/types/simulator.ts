export type Language = 'en' | 'vi';

export type SubjectMode = 'traditional' | 'tops' | 'bottoms' | 'hands';

export type TraditionalGarmentId =
  | 'nhat_binh'
  | 'ao_dai'
  | 'yukata'
  | 'kimono'
  | 'hanbok'
  | 'hanfu'
  | 'victorian'
  | 'grecian'
  | 'cloak';

export type ModernGarmentId =
  | 'nhat_binh_top'
  | 'ao_dai_top'
  | 'hanbok_jeogori'
  | 'hanfu_top'
  | 'haori'
  | 'victorian_bodice'
  | 'shirt'
  | 'coat'
  | 'down_jacket'
  | 'hanbok_chima'
  | 'hanfu_mamianqun'
  | 'hakama'
  | 'ao_dai_trousers'
  | 'victorian_skirt'
  | 'pleated_skirt'
  | 'long_skirt'
  | 'trousers';

export type GarmentId = TraditionalGarmentId | ModernGarmentId;

export interface ShoulderPosition {
  /** Vertical clavicle elevation in cm (-5 = depressed, +8 = shrugged up) */
  elevation: number;
  /** Forward/backward clavicle protraction in cm (-6 = retracted back, +6 = rolled forward) */
  protraction: number;
  /** Biacromial lateral offset in cm (-4 = narrow, +5 = broad) */
  width: number;
}

export interface ArmPose {
  shoulderPos: ShoulderPosition;
  shoulderRaiseFront: number; // -50 .. 180 deg
  shoulderRaiseSide: number;  // -20 .. 180 deg
  shoulderInwardTurn: number; // -80 .. 80 deg
  elbowBend: number;          // 0 .. 150 deg
  elbowPronation: number;     // -80 .. 90 deg
}

export interface LegPose {
  hipRaiseFront: number;  // -45 .. 130 deg
  hipRaiseSide: number;   // -15 .. 65 deg
  hipInwardTurn: number;  // -45 .. 45 deg
  kneeBend: number;       // 0 .. 145 deg
  ankleTilt: number;      // -35 .. 40 deg
}

export interface BodyPose {
  torso: {
    bend: number;     // -45 .. 75 deg
    sideBend: number; // -40 .. 40 deg
    twist: number;    // -60 .. 60 deg
  };
  pelvis: {
    bend: number;
    sideBend: number;
    heightOffset: number;
  };
  leftArm: ArmPose;
  rightArm: ArmPose;
  leftLeg: LegPose;
  rightLeg: LegPose;
}

export interface GarmentOptions {
  cut: 'womens' | 'mens';
  fit: 'slim' | 'regular' | 'loose';
  sleeveLength: 'long' | 'short';
  sleeveFullness: number; // 0.6 .. 1.5
  skirtLength: number;    // 30 .. 100
  skirtVolume: number;    // 0.5 .. 1.6
  collarStyle: 'traditional' | 'open';
  unbuttoned: boolean[];  // 7 buttons
  showAccessory: boolean; // Obi bow / Pibo shawl / Collar trim / Overskirt
  stiffness: number;      // -2 .. 2
  creases: number;        // 0 .. 1
  colorMode: 'studio' | 'authentic' | 'custom';
  customColor: string;
}

export interface WindSettings {
  speed: number; // 0 .. 6
  direction: 'front' | 'left' | 'back' | 'right';
  freeze: boolean;
}

export type ShadingMode = 'default' | 'notan' | 'lineart';

export interface ShadingSettings {
  mode: ShadingMode;
  notanThreshold: number; // 0 .. 0.9
  lineWidth: number;      // 0.5 .. 5
  lineThreshold: number;  // 3 .. 60
  shadeUnderLines: boolean;
}

export type LightingPreset = 'rembrandt' | 'side' | 'front' | 'top' | 'under' | 'backlight';

export interface LightingSettings {
  preset: LightingPreset | 'custom';
  azimuth: number;   // -180 .. 180 deg
  elevation: number; // -60 .. 85 deg
  keyIntensity: number;
  ambientIntensity: number;
  rimIntensity: number;
}

export interface ViewSettings {
  perspective: number; // 8 .. 100 (maps to camera FOV 18 .. 78)
  background: string;
  showJoints: boolean;
}

export type CameraPreset =
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'threeQuarter'
  | 'palm'
  | 'thumb'
  | 'pinky';

export type ClothToolMode = 'orbit' | 'pull';

export type FingerName = 'thumb' | 'index' | 'middle' | 'ring' | 'pinky';

export interface FingerJointAngles {
  baseFlex: number;   // CMC or MCP flexion
  baseSpread: number; // abduction/spread
  midFlex: number;    // MCP(thumb) or PIP
  tipFlex: number;    // IP(thumb) or DIP
}

export type HandJoints = Record<FingerName, FingerJointAngles>;

export type HandStyle = 'realistic' | 'bjd' | 'planar';

export interface HandState {
  count: 'one' | 'both';
  activeSide: 'left' | 'right';
  style: HandStyle;
  boniness: number; // 0 .. 100
  skinColor: string;
  leftPreset: string;
  rightPreset: string;
  leftJoints: HandJoints;
  rightJoints: HandJoints;
}

export interface SavedFoldsPayload {
  version: number;
  garmentId: GarmentId;
  pose: BodyPose;
  options: GarmentOptions;
  wind: WindSettings;
  positions: number[];
}
