import { BodyPose, HandJoints, LightingPreset } from '../types/simulator';

export type PoseCategory = 'all' | 'standing' | 'expressive' | 'action' | 'seated';

export interface BodyPosePreset {
  id: string;
  category: Exclude<PoseCategory, 'all'>;
  nameEn: string;
  nameVi: string;
  pose: BodyPose;
}

export function createDefaultPose(): BodyPose {
  return {
    torso: { bend: 0, sideBend: 0, twist: 0 },
    pelvis: { bend: 0, sideBend: 0, heightOffset: 0 },
    leftArm: {
      shoulderPos: { elevation: 0, protraction: 0, width: 0 },
      shoulderRaiseFront: 4,
      shoulderRaiseSide: 10,
      shoulderInwardTurn: 0,
      elbowBend: 14,
      elbowPronation: 12,
    },
    rightArm: {
      shoulderPos: { elevation: 0, protraction: 0, width: 0 },
      shoulderRaiseFront: 4,
      shoulderRaiseSide: 10,
      shoulderInwardTurn: 0,
      elbowBend: 14,
      elbowPronation: 12,
    },
    leftLeg: {
      hipRaiseFront: 0,
      hipRaiseSide: 3,
      hipInwardTurn: 4,
      kneeBend: 3,
      ankleTilt: 0,
    },
    rightLeg: {
      hipRaiseFront: 0,
      hipRaiseSide: 3,
      hipInwardTurn: 4,
      kneeBend: 3,
      ankleTilt: 0,
    },
  };
}

export const BODY_POSE_PRESETS: BodyPosePreset[] = [
  {
    id: 'stand',
    category: 'standing',
    nameEn: 'Stand',
    nameVi: 'Đứng thẳng',
    pose: createDefaultPose(),
  },
  {
    id: 'contrapposto',
    category: 'standing',
    nameEn: 'Contrapposto',
    nameVi: 'Tạo dáng S',
    pose: {
      torso: { bend: -2, sideBend: -7, twist: 8 },
      pelvis: { bend: 0, sideBend: 9, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: 2.0, protraction: 0, width: 0 },
        shoulderRaiseFront: 8,
        shoulderRaiseSide: 14,
        shoulderInwardTurn: 6,
        elbowBend: 24,
        elbowPronation: 15,
      },
      rightArm: {
        shoulderPos: { elevation: -2.5, protraction: -1.0, width: 0 },
        shoulderRaiseFront: -4,
        shoulderRaiseSide: 20,
        shoulderInwardTurn: 18,
        elbowBend: 48,
        elbowPronation: 24,
      },
      leftLeg: { hipRaiseFront: 10, hipRaiseSide: 2, hipInwardTurn: 8, kneeBend: 18, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: -2, hipRaiseSide: 6, hipInwardTurn: 0, kneeBend: 2, ankleTilt: 0 },
    },
  },
  {
    id: 'hips',
    category: 'standing',
    nameEn: 'Hands on Hips',
    nameVi: 'Chống hông',
    pose: {
      torso: { bend: -4, sideBend: 0, twist: 0 },
      pelvis: { bend: 0, sideBend: 0, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: 1.5, protraction: -1.5, width: 1.5 },
        shoulderRaiseFront: -8,
        shoulderRaiseSide: 46,
        shoulderInwardTurn: 38,
        elbowBend: 92,
        elbowPronation: 40,
      },
      rightArm: {
        shoulderPos: { elevation: 1.5, protraction: -1.5, width: 1.5 },
        shoulderRaiseFront: -8,
        shoulderRaiseSide: 46,
        shoulderInwardTurn: 38,
        elbowBend: 92,
        elbowPronation: 40,
      },
      leftLeg: { hipRaiseFront: 0, hipRaiseSide: 6, hipInwardTurn: 2, kneeBend: 4, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: 0, hipRaiseSide: 6, hipInwardTurn: 2, kneeBend: 4, ankleTilt: 0 },
    },
  },
  {
    id: 'arms_crossed',
    category: 'standing',
    nameEn: 'Arms Crossed',
    nameVi: 'Khoanh tay',
    pose: {
      torso: { bend: 2, sideBend: 0, twist: -6 },
      pelvis: { bend: 0, sideBend: 2, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: 1.0, protraction: 4.0, width: 0.5 },
        shoulderRaiseFront: 46,
        shoulderRaiseSide: 18,
        shoulderInwardTurn: 36,
        elbowBend: 88,
        elbowPronation: 28,
      },
      rightArm: {
        shoulderPos: { elevation: 0.5, protraction: 4.0, width: 0.5 },
        shoulderRaiseFront: 42,
        shoulderRaiseSide: 20,
        shoulderInwardTurn: 40,
        elbowBend: 94,
        elbowPronation: 28,
      },
      leftLeg: { hipRaiseFront: 2, hipRaiseSide: 5, hipInwardTurn: 2, kneeBend: 4, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: -2, hipRaiseSide: 5, hipInwardTurn: 2, kneeBend: 2, ankleTilt: 0 },
    },
  },
  {
    id: 'holding',
    category: 'expressive',
    nameEn: 'Holding',
    nameVi: 'Cầm / Bưng đồ',
    pose: {
      torso: { bend: 4, sideBend: 0, twist: 0 },
      pelvis: { bend: 0, sideBend: 0, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: 0.5, protraction: 2.5, width: 0 },
        shoulderRaiseFront: 36,
        shoulderRaiseSide: 8,
        shoulderInwardTurn: 24,
        elbowBend: 88,
        elbowPronation: -18,
      },
      rightArm: {
        shoulderPos: { elevation: 0.5, protraction: 2.5, width: 0 },
        shoulderRaiseFront: 36,
        shoulderRaiseSide: 8,
        shoulderInwardTurn: 24,
        elbowBend: 88,
        elbowPronation: -18,
      },
      leftLeg: { hipRaiseFront: 2, hipRaiseSide: 4, hipInwardTurn: 3, kneeBend: 6, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: 0, hipRaiseSide: 4, hipInwardTurn: 3, kneeBend: 4, ankleTilt: 0 },
    },
  },
  {
    id: 'shrug',
    category: 'expressive',
    nameEn: 'Shrug',
    nameVi: 'Nhún vai',
    pose: {
      torso: { bend: 4, sideBend: 0, twist: 0 },
      pelvis: { bend: 0, sideBend: 0, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: 6.5, protraction: 1.5, width: -1 },
        shoulderRaiseFront: 14,
        shoulderRaiseSide: 28,
        shoulderInwardTurn: -15,
        elbowBend: 72,
        elbowPronation: -45,
      },
      rightArm: {
        shoulderPos: { elevation: 6.5, protraction: 1.5, width: -1 },
        shoulderRaiseFront: 14,
        shoulderRaiseSide: 28,
        shoulderInwardTurn: -15,
        elbowBend: 72,
        elbowPronation: -45,
      },
      leftLeg: { hipRaiseFront: 2, hipRaiseSide: 4, hipInwardTurn: 2, kneeBend: 6, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: 0, hipRaiseSide: 4, hipInwardTurn: 2, kneeBend: 4, ankleTilt: 0 },
    },
  },
  {
    id: 'shoulder_tilt',
    category: 'expressive',
    nameEn: 'One-Shoulder',
    nameVi: 'Nghiêng vai',
    pose: {
      torso: { bend: 2, sideBend: -8, twist: 10 },
      pelvis: { bend: 0, sideBend: 6, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: 5.5, protraction: 2.5, width: -0.5 },
        shoulderRaiseFront: 22,
        shoulderRaiseSide: 14,
        shoulderInwardTurn: 18,
        elbowBend: 42,
        elbowPronation: 20,
      },
      rightArm: {
        shoulderPos: { elevation: -3.5, protraction: -1.5, width: 0.5 },
        shoulderRaiseFront: -4,
        shoulderRaiseSide: 12,
        shoulderInwardTurn: -8,
        elbowBend: 18,
        elbowPronation: 10,
      },
      leftLeg: { hipRaiseFront: 6, hipRaiseSide: 2, hipInwardTurn: 6, kneeBend: 14, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: -2, hipRaiseSide: 5, hipInwardTurn: 0, kneeBend: 2, ankleTilt: 0 },
    },
  },
  {
    id: 'graceful',
    category: 'expressive',
    nameEn: 'Graceful',
    nameVi: 'Khoan thai',
    pose: {
      torso: { bend: 2, sideBend: 4, twist: -12 },
      pelvis: { bend: 0, sideBend: -3, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: 1.0, protraction: 1.5, width: 0 },
        shoulderRaiseFront: 42,
        shoulderRaiseSide: 18,
        shoulderInwardTurn: 32,
        elbowBend: 78,
        elbowPronation: 25,
      },
      rightArm: {
        shoulderPos: { elevation: -1.0, protraction: -0.5, width: 0.5 },
        shoulderRaiseFront: 16,
        shoulderRaiseSide: 26,
        shoulderInwardTurn: -10,
        elbowBend: 38,
        elbowPronation: -10,
      },
      leftLeg: { hipRaiseFront: 5, hipRaiseSide: 3, hipInwardTurn: 5, kneeBend: 8, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: -4, hipRaiseSide: 4, hipInwardTurn: 2, kneeBend: 5, ankleTilt: 0 },
    },
  },
  {
    id: 'bow',
    category: 'expressive',
    nameEn: 'Bow / Modest',
    nameVi: 'Cúi chào',
    pose: {
      torso: { bend: 24, sideBend: 0, twist: 0 },
      pelvis: { bend: 8, sideBend: 0, heightOffset: -1 },
      leftArm: {
        shoulderPos: { elevation: -1.0, protraction: 3.5, width: -1.0 },
        shoulderRaiseFront: 26,
        shoulderRaiseSide: 6,
        shoulderInwardTurn: 32,
        elbowBend: 52,
        elbowPronation: 25,
      },
      rightArm: {
        shoulderPos: { elevation: -1.0, protraction: 3.5, width: -1.0 },
        shoulderRaiseFront: 26,
        shoulderRaiseSide: 6,
        shoulderInwardTurn: 32,
        elbowBend: 52,
        elbowPronation: 25,
      },
      leftLeg: { hipRaiseFront: 2, hipRaiseSide: 2, hipInwardTurn: 4, kneeBend: 6, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: 2, hipRaiseSide: 2, hipInwardTurn: 4, kneeBend: 6, ankleTilt: 0 },
    },
  },
  {
    id: 'sleeve_dance',
    category: 'action',
    nameEn: 'Sleeve Sweep',
    nameVi: 'Múa tay áo',
    pose: {
      torso: { bend: -4, sideBend: 8, twist: 18 },
      pelvis: { bend: 0, sideBend: -4, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: 4.5, protraction: 1.0, width: 1.0 },
        shoulderRaiseFront: 78,
        shoulderRaiseSide: 88,
        shoulderInwardTurn: -22,
        elbowBend: 36,
        elbowPronation: -25,
      },
      rightArm: {
        shoulderPos: { elevation: 2.0, protraction: 3.0, width: 0 },
        shoulderRaiseFront: 62,
        shoulderRaiseSide: 22,
        shoulderInwardTurn: 42,
        elbowBend: 66,
        elbowPronation: 30,
      },
      leftLeg: { hipRaiseFront: 8, hipRaiseSide: 6, hipInwardTurn: 0, kneeBend: 12, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: -6, hipRaiseSide: 5, hipInwardTurn: 4, kneeBend: 6, ankleTilt: 0 },
    },
  },
  {
    id: 'reach',
    category: 'action',
    nameEn: 'Reach',
    nameVi: 'Vươn tay',
    pose: {
      torso: { bend: 12, sideBend: -4, twist: 22 },
      pelvis: { bend: 0, sideBend: 2, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: 3.5, protraction: 5.0, width: 0.5 },
        shoulderRaiseFront: 105,
        shoulderRaiseSide: 18,
        shoulderInwardTurn: 10,
        elbowBend: 16,
        elbowPronation: 20,
      },
      rightArm: {
        shoulderPos: { elevation: -1.5, protraction: -2.5, width: 0 },
        shoulderRaiseFront: -16,
        shoulderRaiseSide: 22,
        shoulderInwardTurn: -10,
        elbowBend: 28,
        elbowPronation: 0,
      },
      leftLeg: { hipRaiseFront: 12, hipRaiseSide: 4, hipInwardTurn: 4, kneeBend: 14, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: -10, hipRaiseSide: 5, hipInwardTurn: 2, kneeBend: 8, ankleTilt: 0 },
    },
  },
  {
    id: 'arm_up',
    category: 'action',
    nameEn: 'Arm Up',
    nameVi: 'Giơ tay cao',
    pose: {
      torso: { bend: -6, sideBend: -6, twist: -8 },
      pelvis: { bend: 0, sideBend: 3, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: 6.5, protraction: 0, width: 0.5 },
        shoulderRaiseFront: 148,
        shoulderRaiseSide: 38,
        shoulderInwardTurn: -18,
        elbowBend: 24,
        elbowPronation: 15,
      },
      rightArm: {
        shoulderPos: { elevation: -2.0, protraction: 0, width: 0 },
        shoulderRaiseFront: 8,
        shoulderRaiseSide: 14,
        shoulderInwardTurn: 4,
        elbowBend: 20,
        elbowPronation: 10,
      },
      leftLeg: { hipRaiseFront: 2, hipRaiseSide: 4, hipInwardTurn: 3, kneeBend: 4, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: 0, hipRaiseSide: 4, hipInwardTurn: 3, kneeBend: 4, ankleTilt: 0 },
    },
  },
  {
    id: 'twist',
    category: 'action',
    nameEn: 'Twist / Look Back',
    nameVi: 'Xoay ngoái lại',
    pose: {
      torso: { bend: -3, sideBend: 4, twist: 44 },
      pelvis: { bend: 0, sideBend: -3, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: 1.0, protraction: -2.5, width: 0.5 },
        shoulderRaiseFront: -12,
        shoulderRaiseSide: 22,
        shoulderInwardTurn: -12,
        elbowBend: 28,
        elbowPronation: 10,
      },
      rightArm: {
        shoulderPos: { elevation: 1.5, protraction: 3.0, width: 0 },
        shoulderRaiseFront: 32,
        shoulderRaiseSide: 14,
        shoulderInwardTurn: 28,
        elbowBend: 46,
        elbowPronation: 20,
      },
      leftLeg: { hipRaiseFront: 8, hipRaiseSide: 4, hipInwardTurn: 6, kneeBend: 10, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: -8, hipRaiseSide: 5, hipInwardTurn: 2, kneeBend: 6, ankleTilt: 0 },
    },
  },
  {
    id: 'walk',
    category: 'action',
    nameEn: 'Walk Stride',
    nameVi: 'Bước đi',
    pose: {
      torso: { bend: 5, sideBend: -2, twist: -14 },
      pelvis: { bend: 0, sideBend: 2, heightOffset: -1.5 },
      leftArm: {
        shoulderPos: { elevation: 0, protraction: 2.5, width: 0 },
        shoulderRaiseFront: 28,
        shoulderRaiseSide: 10,
        shoulderInwardTurn: 12,
        elbowBend: 34,
        elbowPronation: 16,
      },
      rightArm: {
        shoulderPos: { elevation: 0, protraction: -2.0, width: 0 },
        shoulderRaiseFront: -22,
        shoulderRaiseSide: 12,
        shoulderInwardTurn: -8,
        elbowBend: 18,
        elbowPronation: 10,
      },
      leftLeg: { hipRaiseFront: -22, hipRaiseSide: 3, hipInwardTurn: 2, kneeBend: 26, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: 28, hipRaiseSide: 3, hipInwardTurn: 2, kneeBend: 12, ankleTilt: 0 },
    },
  },
  {
    id: 'heroic',
    category: 'standing',
    nameEn: 'Broad & Proud',
    nameVi: 'Uy nghiêm',
    pose: {
      torso: { bend: -8, sideBend: 0, twist: 0 },
      pelvis: { bend: 0, sideBend: 0, heightOffset: 0 },
      leftArm: {
        shoulderPos: { elevation: -1.5, protraction: -4.5, width: 3.5 },
        shoulderRaiseFront: -6,
        shoulderRaiseSide: 18,
        shoulderInwardTurn: -14,
        elbowBend: 20,
        elbowPronation: 10,
      },
      rightArm: {
        shoulderPos: { elevation: -1.5, protraction: -4.5, width: 3.5 },
        shoulderRaiseFront: -6,
        shoulderRaiseSide: 18,
        shoulderInwardTurn: -14,
        elbowBend: 20,
        elbowPronation: 10,
      },
      leftLeg: { hipRaiseFront: 0, hipRaiseSide: 8, hipInwardTurn: 0, kneeBend: 4, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: 0, hipRaiseSide: 8, hipInwardTurn: 0, kneeBend: 4, ankleTilt: 0 },
    },
  },
  {
    id: 'side_sit',
    category: 'seated',
    nameEn: 'Seated / Side',
    nameVi: 'Ngồi nghiêng',
    pose: {
      torso: { bend: 6, sideBend: 6, twist: -10 },
      pelvis: { bend: -8, sideBend: -4, heightOffset: -26 },
      leftArm: {
        shoulderPos: { elevation: 1.0, protraction: 1.5, width: 0 },
        shoulderRaiseFront: 22,
        shoulderRaiseSide: 16,
        shoulderInwardTurn: 20,
        elbowBend: 58,
        elbowPronation: 18,
      },
      rightArm: {
        shoulderPos: { elevation: -1.0, protraction: 1.0, width: 0 },
        shoulderRaiseFront: 14,
        shoulderRaiseSide: 28,
        shoulderInwardTurn: 8,
        elbowBend: 24,
        elbowPronation: 12,
      },
      leftLeg: { hipRaiseFront: 78, hipRaiseSide: 16, hipInwardTurn: -14, kneeBend: 96, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: 64, hipRaiseSide: 24, hipInwardTurn: 22, kneeBend: 102, ankleTilt: 0 },
    },
  },
  {
    id: 'squat',
    category: 'seated',
    nameEn: 'Squat',
    nameVi: 'Ngồi xổm',
    pose: {
      torso: { bend: 20, sideBend: 0, twist: 0 },
      pelvis: { bend: -14, sideBend: 0, heightOffset: -30 },
      leftArm: {
        shoulderPos: { elevation: 1.0, protraction: 3.0, width: 0 },
        shoulderRaiseFront: 42,
        shoulderRaiseSide: 14,
        shoulderInwardTurn: 18,
        elbowBend: 64,
        elbowPronation: 20,
      },
      rightArm: {
        shoulderPos: { elevation: 1.0, protraction: 3.0, width: 0 },
        shoulderRaiseFront: 42,
        shoulderRaiseSide: 14,
        shoulderInwardTurn: 18,
        elbowBend: 64,
        elbowPronation: 20,
      },
      leftLeg: { hipRaiseFront: 92, hipRaiseSide: 22, hipInwardTurn: -8, kneeBend: 118, ankleTilt: 0 },
      rightLeg: { hipRaiseFront: 92, hipRaiseSide: 22, hipInwardTurn: -8, kneeBend: 118, ankleTilt: 0 },
    },
  },
];

// ===================== 16 HAND POSE PRESETS (HandRef Parity) =====================

export interface HandPosePreset {
  id: string;
  nameEn: string;
  nameVi: string;
  joints: HandJoints;
}

const makeHand = (
  thumb: [number, number, number, number],
  index: [number, number, number, number],
  middle: [number, number, number, number],
  ring: [number, number, number, number],
  pinky: [number, number, number, number],
): HandJoints => ({
  thumb: { baseFlex: thumb[0], baseSpread: thumb[1], midFlex: thumb[2], tipFlex: thumb[3] },
  index: { baseFlex: index[0], baseSpread: index[1], midFlex: index[2], tipFlex: index[3] },
  middle: { baseFlex: middle[0], baseSpread: middle[1], midFlex: middle[2], tipFlex: middle[3] },
  ring: { baseFlex: ring[0], baseSpread: ring[1], midFlex: ring[2], tipFlex: ring[3] },
  pinky: { baseFlex: pinky[0], baseSpread: pinky[1], midFlex: pinky[2], tipFlex: pinky[3] },
});

export const HAND_POSE_PRESETS: HandPosePreset[] = [
  { id: 'relaxed', nameEn: 'Relaxed', nameVi: 'Thả lỏng', joints: makeHand([14, 18, 12, 10], [16, 4, 22, 14], [20, 0, 28, 16], [26, -3, 34, 20], [32, -7, 38, 22]) },
  { id: 'open', nameEn: 'Open', nameVi: 'Xòe rộng', joints: makeHand([0, 32, 0, 0], [-6, 16, 4, 2], [-6, 4, 4, 2], [-6, -8, 4, 2], [-6, -20, 4, 2]) },
  { id: 'flat', nameEn: 'Flat', nameVi: 'Thẳng khép', joints: makeHand([4, 8, 2, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]) },
  { id: 'fist', nameEn: 'Fist', nameVi: 'Nắm đấm', joints: makeHand([44, 6, 42, 52], [84, 0, 96, 74], [88, 0, 98, 76], [90, 0, 98, 76], [92, 0, 96, 74]) },
  { id: 'point', nameEn: 'Point', nameVi: 'Chỉ tay', joints: makeHand([36, 10, 34, 30], [2, 2, 4, 2], [84, 0, 94, 72], [88, 0, 96, 74], [90, 0, 96, 74]) },
  { id: 'victory', nameEn: 'Victory', nameVi: 'Chữ V', joints: makeHand([42, 6, 36, 36], [2, 16, 4, 2], [2, -14, 4, 2], [86, 0, 94, 72], [90, 0, 94, 72]) },
  { id: 'ok', nameEn: 'OK', nameVi: 'OK', joints: makeHand([42, 16, 26, 44], [52, 4, 66, 56], [4, 6, 8, 4], [2, -4, 6, 4], [0, -14, 6, 4]) },
  { id: 'like', nameEn: 'Like', nameVi: 'Thích', joints: makeHand([-12, 34, -4, 0], [84, 0, 96, 72], [88, 0, 98, 74], [90, 0, 98, 74], [92, 0, 96, 72]) },
  { id: 'rock', nameEn: 'Rock', nameVi: 'Rock', joints: makeHand([32, 16, 26, 20], [0, 10, 4, 2], [86, 0, 96, 72], [88, 0, 96, 72], [0, -14, 4, 2]) },
  { id: 'gun', nameEn: 'Gun', nameVi: 'Súng tay', joints: makeHand([-10, 32, 0, 0], [0, 4, 2, 0], [0, -2, 2, 0], [86, 0, 96, 72], [90, 0, 96, 72]) },
  { id: 'call_me', nameEn: 'Call me', nameVi: 'Gọi điện', joints: makeHand([-8, 36, 0, 0], [84, 0, 96, 72], [88, 0, 96, 72], [88, 0, 96, 72], [4, -22, 6, 4]) },
  { id: 'pinch', nameEn: 'Pinch', nameVi: 'Nhúm nhẹ', joints: makeHand([38, 18, 22, 30], [44, 4, 48, 36], [34, 0, 36, 24], [42, -3, 44, 28], [48, -6, 48, 30]) },
  { id: 'claw', nameEn: 'Claw', nameVi: 'Vuốt', joints: makeHand([18, 28, 34, 46], [12, 12, 64, 58], [14, 2, 68, 60], [16, -6, 68, 60], [18, -14, 64, 58]) },
  { id: 'cup', nameEn: 'Cup grip', nameVi: 'Cầm cốc', joints: makeHand([26, 26, 22, 24], [36, 6, 48, 34], [38, 0, 50, 36], [40, -4, 50, 36], [42, -8, 48, 34]) },
  { id: 'pen', nameEn: 'Pen grip', nameVi: 'Cầm bút', joints: makeHand([36, 14, 22, 24], [46, 2, 54, 34], [52, -2, 58, 38], [76, -4, 84, 62], [82, -6, 86, 64]) },
  { id: 'blade', nameEn: 'Blade', nameVi: 'Chặt tay', joints: makeHand([22, 2, 14, 8], [-4, 0, 2, 0], [-4, 0, 2, 0], [-4, 0, 2, 0], [-4, 0, 2, 0]) },
];

export const LIGHTING_PRESETS: Record<
  LightingPreset,
  { labelEn: string; labelVi: string; azimuth: number; elevation: number; key: number; ambient: number; rim: number }
> = {
  rembrandt: { labelEn: 'Rembrandt', labelVi: 'Rembrandt', azimuth: -45, elevation: 40, key: 2.65, ambient: 0.44, rim: 0.38 },
  side: { labelEn: 'Side', labelVi: 'Ngang', azimuth: -85, elevation: 18, key: 2.7, ambient: 0.45, rim: 0.3 },
  front: { labelEn: 'Front', labelVi: 'Trước', azimuth: 0, elevation: 25, key: 2.2, ambient: 0.65, rim: 0.2 },
  top: { labelEn: 'Top', labelVi: 'Đỉnh', azimuth: -15, elevation: 78, key: 2.6, ambient: 0.45, rim: 0.25 },
  under: { labelEn: 'Under', labelVi: 'Dưới lên', azimuth: 15, elevation: -32, key: 2.4, ambient: 0.4, rim: 0.4 },
  backlight: { labelEn: 'Backlight', labelVi: 'Ngược sáng', azimuth: 165, elevation: 32, key: 2.8, ambient: 0.45, rim: 0.85 },
};

export const SKIN_SWATCHES = ['#f1c7a8', '#d9a07c', '#a8714f', '#6b4630'];
export const BG_SWATCHES = ['#f2f3f5', '#e6e4df', '#787878', '#171717'];
