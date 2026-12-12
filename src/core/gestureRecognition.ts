import type { FingerAngles, Landmark3D, Vec3 } from '../types';
import { clamp } from './filters';

function sub(a: Landmark3D, b: Landmark3D): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function len(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function dist(a: Landmark3D, b: Landmark3D): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/**
 * Computes bend angle [0..1] at joint B given chain A -> B -> C.
 * 0 = fully straight (180 deg), 1 = strongly flexed (~65 deg).
 */
function jointFlexion01(a: Landmark3D, b: Landmark3D, c: Landmark3D, maxRad = 1.65): number {
  const v1 = sub(a, b);
  const v2 = sub(c, b);
  const l1 = len(v1);
  const l2 = len(v2);
  if (l1 < 1e-5 || l2 < 1e-5) return 0;
  const dot = clamp((v1.x * v2.x + v1.y * v2.y + v1.z * v2.z) / (l1 * l2), -1, 1);
  // Straight finger: v1 and v2 point opposite -> angle = PI -> bend = 0
  const bendRad = Math.PI - Math.acos(dot);
  return clamp(bendRad / maxRad, 0, 1);
}

export function createNeutralFingers(curl = 0.12): FingerAngles {
  return {
    thumbOpposition: 0.25 + curl * 0.4,
    thumbMcp: curl,
    thumbIp: curl * 0.85,
    index: [curl, curl, curl * 0.7],
    middle: [curl, curl, curl * 0.7],
    ring: [curl, curl, curl * 0.7],
    pinky: [curl, curl, curl * 0.7],
    splay: 0.25 * (1 - curl),
  };
}

/**
 * Extracts 16-DOF finger articulation angles from MediaPipe 21 hand landmarks.
 */
export function extractFingerAngles(lm: Landmark3D[]): FingerAngles {
  if (lm.length < 21) return createNeutralFingers();

  const wrist = lm[0];
  const palmScale = Math.max(0.05, dist(wrist, lm[9]));

  // Thumb: 1 (CMC) -> 2 (MCP) -> 3 (IP) -> 4 (TIP)
  const thumbMcp = jointFlexion01(lm[1], lm[2], lm[3], 1.15);
  const thumbIp = jointFlexion01(lm[2], lm[3], lm[4], 1.25);
  // Thumb opposition measured by closeness of thumb tip to pinky MCP (17)
  const thumbToPinky = dist(lm[4], lm[17]) / palmScale;
  const thumbOpposition = clamp(1 - (thumbToPinky - 0.55) / 1.05, 0, 1);

  const fingerTriple = (mcp: number, pip: number, dip: number, tip: number): [number, number, number] => [
    jointFlexion01(wrist, lm[mcp], lm[pip], 1.45),
    jointFlexion01(lm[mcp], lm[pip], lm[dip], 1.65),
    jointFlexion01(lm[pip], lm[dip], lm[tip], 1.45),
  ];

  const index = fingerTriple(5, 6, 7, 8);
  const middle = fingerTriple(9, 10, 11, 12);
  const ring = fingerTriple(13, 14, 15, 16);
  const pinky = fingerTriple(17, 18, 19, 20);

  // Finger splay from average adjacent tip spacing normalized by palm size
  const spread =
    (dist(lm[8], lm[12]) + dist(lm[12], lm[16]) + dist(lm[16], lm[20])) / (3 * palmScale);
  const splay = clamp((spread - 0.28) / 0.45, 0, 1);

  return {
    thumbOpposition,
    thumbMcp,
    thumbIp,
    index,
    middle,
    ring,
    pinky,
    splay,
  };
}

/**
 * Continuous pinch metric [0 = wide open, 1 = pinched shut] using thumb tip (4) & index tip (8).
 */
export function computePinchAmount(lm: Landmark3D[]): number {
  if (lm.length < 21) return 0;
  const palmScale = Math.max(0.04, dist(lm[0], lm[9]));
  const pinchRatio = dist(lm[4], lm[8]) / palmScale;
  // Open pinch ~ 0.95+, closed pinch ~ 0.22
  return clamp(1 - (pinchRatio - 0.22) / 0.62, 0, 1);
}

/**
 * Palm roll angle in radians from index MCP (5) to pinky MCP (17).
 */
export function computePalmEuler(lm: Landmark3D[], mirrored: boolean): Vec3 {
  if (lm.length < 21) return { x: 0, y: 0, z: 0 };
  const idxMcp = lm[5];
  const pnkMcp = lm[17];
  const midMcp = lm[9];
  const wrist = lm[0];

  const dx = (mirrored ? -1 : 1) * (pnkMcp.x - idxMcp.x);
  const dy = -(pnkMcp.y - idxMcp.y);
  const roll = clamp(Math.atan2(dy, Math.abs(dx) + 0.08) * 1.4, -1.2, 1.2);

  const pitch = clamp((midMcp.z - wrist.z) * 2.5, -0.75, 0.75);
  const yaw = clamp((midMcp.x - wrist.x) * (mirrored ? -1.8 : 1.8), -0.9, 0.9);
  return { x: pitch, y: yaw, z: roll };
}

/**
 * Recognizes 0-9 hand digits (supporting standard 0-5 + Chinese single-hand 6-9 gestures)
 * and returns both digit and readable gesture label.
 */
export function recognizeDigitAndGesture(
  lm: Landmark3D[],
  fingers: FingerAngles,
  pinch: number
): { digit: number | null; gestureName: string; openness: number } {
  if (lm.length < 21) {
    return { digit: null, gestureName: 'Idle', openness: 0.5 };
  }

  const palmScale = Math.max(0.04, dist(lm[0], lm[9]));

  const thumbExt = dist(lm[4], lm[17]) / palmScale > 1.05 && fingers.thumbIp < 0.45;
  const indexExt = fingers.index[0] < 0.36 && fingers.index[1] < 0.38;
  const middleExt = fingers.middle[0] < 0.36 && fingers.middle[1] < 0.38;
  const ringExt = fingers.ring[0] < 0.38 && fingers.ring[1] < 0.4;
  const pinkyExt = fingers.pinky[0] < 0.4 && fingers.pinky[1] < 0.42;

  const indexHooked = fingers.index[0] < 0.35 && fingers.index[1] > 0.48 && fingers.index[2] > 0.35;

  const openness = clamp(
    1 -
      (fingers.index[1] +
        fingers.middle[1] +
        fingers.ring[1] +
        fingers.pinky[1] +
        fingers.thumbIp) /
        5,
    0,
    1
  );

  // Chinese 6: Thumb + Pinky extended ("Shaka")
  if (thumbExt && !indexExt && !middleExt && !ringExt && pinkyExt) {
    return { digit: 6, gestureName: 'Digit 6 (Six)', openness };
  }
  // Chinese 8: Thumb + Index extended (L-shape)
  if (thumbExt && indexExt && !middleExt && !ringExt && !pinkyExt) {
    return { digit: 8, gestureName: 'Digit 8 (Eight)', openness };
  }
  // Chinese 9: Index hooked, others curled
  if (!thumbExt && indexHooked && !middleExt && !ringExt && !pinkyExt) {
    return { digit: 9, gestureName: 'Digit 9 (Nine)', openness };
  }
  // Chinese 7: Thumb + Index + Middle pinched together near tips, Ring + Pinky curled
  const tipCluster =
    (dist(lm[4], lm[8]) + dist(lm[8], lm[12]) + dist(lm[4], lm[12])) / (3 * palmScale);
  if (tipCluster < 0.42 && !ringExt && !pinkyExt && fingers.index[0] < 0.55) {
    return { digit: 7, gestureName: 'Digit 7 (Pinch-7)', openness };
  }

  // Standard 0..5 counts
  const extendedCount =
    (thumbExt ? 1 : 0) +
    (indexExt ? 1 : 0) +
    (middleExt ? 1 : 0) +
    (ringExt ? 1 : 0) +
    (pinkyExt ? 1 : 0);

  if (extendedCount === 0) {
    return { digit: 0, gestureName: 'Fist / 0', openness };
  }
  if (indexExt && !middleExt && !ringExt && !pinkyExt && !thumbExt) {
    return { digit: 1, gestureName: 'Point / 1', openness };
  }
  if (indexExt && middleExt && !ringExt && !pinkyExt && !thumbExt) {
    return { digit: 2, gestureName: 'Peace / 2', openness };
  }
  if (
    (indexExt && middleExt && ringExt && !pinkyExt) ||
    (thumbExt && indexExt && middleExt && !ringExt && !pinkyExt)
  ) {
    return { digit: 3, gestureName: 'Three / 3', openness };
  }
  if (!thumbExt && indexExt && middleExt && ringExt && pinkyExt) {
    return { digit: 4, gestureName: 'Four / 4', openness };
  }
  if (extendedCount === 5) {
    return { digit: 5, gestureName: 'Open Palm / 5', openness };
  }

  if (pinch > 0.65) {
    return { digit: null, gestureName: 'Pinch Grasp', openness };
  }
  return { digit: extendedCount, gestureName: `Pose (${extendedCount})`, openness };
}

/**
 * Clean canonical finger presets for digits 0–9 (used in Digit Studio preset buttons & demo mode).
 */
export const DIGIT_FINGER_PRESETS: Record<number, FingerAngles> = {
  0: {
    thumbOpposition: 0.78,
    thumbMcp: 0.72,
    thumbIp: 0.68,
    index: [0.85, 0.92, 0.85],
    middle: [0.88, 0.94, 0.86],
    ring: [0.88, 0.94, 0.86],
    pinky: [0.86, 0.92, 0.84],
    splay: 0.05,
  },
  1: {
    thumbOpposition: 0.75,
    thumbMcp: 0.7,
    thumbIp: 0.6,
    index: [0.04, 0.04, 0.03],
    middle: [0.88, 0.92, 0.84],
    ring: [0.88, 0.92, 0.84],
    pinky: [0.86, 0.9, 0.82],
    splay: 0.15,
  },
  2: {
    thumbOpposition: 0.75,
    thumbMcp: 0.72,
    thumbIp: 0.62,
    index: [0.04, 0.04, 0.03],
    middle: [0.04, 0.04, 0.03],
    ring: [0.88, 0.92, 0.84],
    pinky: [0.86, 0.9, 0.82],
    splay: 0.75,
  },
  3: {
    thumbOpposition: 0.72,
    thumbMcp: 0.68,
    thumbIp: 0.6,
    index: [0.04, 0.04, 0.03],
    middle: [0.04, 0.04, 0.03],
    ring: [0.05, 0.05, 0.04],
    pinky: [0.86, 0.92, 0.84],
    splay: 0.65,
  },
  4: {
    thumbOpposition: 0.82,
    thumbMcp: 0.75,
    thumbIp: 0.72,
    index: [0.04, 0.04, 0.03],
    middle: [0.04, 0.04, 0.03],
    ring: [0.04, 0.04, 0.03],
    pinky: [0.05, 0.05, 0.04],
    splay: 0.6,
  },
  5: {
    thumbOpposition: 0.06,
    thumbMcp: 0.05,
    thumbIp: 0.04,
    index: [0.03, 0.03, 0.02],
    middle: [0.03, 0.03, 0.02],
    ring: [0.03, 0.03, 0.02],
    pinky: [0.04, 0.04, 0.03],
    splay: 0.9,
  },
  6: {
    thumbOpposition: 0.05,
    thumbMcp: 0.05,
    thumbIp: 0.04,
    index: [0.86, 0.92, 0.84],
    middle: [0.88, 0.94, 0.85],
    ring: [0.88, 0.94, 0.85],
    pinky: [0.04, 0.04, 0.03],
    splay: 0.85,
  },
  7: {
    thumbOpposition: 0.58,
    thumbMcp: 0.32,
    thumbIp: 0.25,
    index: [0.46, 0.42, 0.3],
    middle: [0.48, 0.44, 0.32],
    ring: [0.88, 0.94, 0.85],
    pinky: [0.86, 0.92, 0.84],
    splay: 0.1,
  },
  8: {
    thumbOpposition: 0.06,
    thumbMcp: 0.04,
    thumbIp: 0.04,
    index: [0.04, 0.04, 0.03],
    middle: [0.88, 0.94, 0.85],
    ring: [0.88, 0.94, 0.85],
    pinky: [0.86, 0.92, 0.84],
    splay: 0.5,
  },
  9: {
    thumbOpposition: 0.78,
    thumbMcp: 0.72,
    thumbIp: 0.65,
    index: [0.22, 0.82, 0.78],
    middle: [0.88, 0.94, 0.85],
    ring: [0.88, 0.94, 0.85],
    pinky: [0.86, 0.92, 0.84],
    splay: 0.1,
  },
};

function sampleArc(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  startDeg: number,
  endDeg: number,
  steps = 20
): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((startDeg + ((endDeg - startDeg) * i) / steps) * Math.PI) / 180;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return pts;
}

function sampleLine(
  p0: [number, number],
  p1: [number, number],
  steps = 10
): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    pts.push([p0[0] + (p1[0] - p0[0]) * u, p0[1] + (p1[1] - p0[1]) * u]);
  }
  return pts;
}

/**
 * Multi-stroke dense 2D paths for numerals 0–9 (in [-1, 1] x [-1, 1], +X right, +Y up).
 * Each digit is an array of strokes; pen lifts between strokes so no stray lines appear.
 */
export const DIGIT_MULTI_STROKES: Record<number, [number, number][][]> = {
  // 0: Smooth upright oval loop
  0: [sampleArc(0, 0, 0.56, 0.88, 90, 450, 36)],
  // 1: Top serif + straight vertical stem + crisp base bar
  1: [
    [...sampleLine([-0.28, 0.58], [0.06, 0.88], 8), ...sampleLine([0.06, 0.88], [0.06, -0.88], 18)],
    sampleLine([-0.38, -0.88], [0.46, -0.88], 10),
  ],
  // 2: Upper arch -> diagonal -> flat bottom bar
  2: [
    [
      ...sampleArc(0, 0.44, 0.52, 0.44, 155, -20, 22),
      ...sampleLine([0.49, 0.29], [-0.56, -0.88], 18),
      ...sampleLine([-0.56, -0.88], [0.58, -0.88], 14),
    ],
  ],
  // 3: Upper rounded arch -> waist -> lower rounded arch
  3: [
    [
      ...sampleArc(-0.04, 0.46, 0.5, 0.42, 145, -90, 20),
      ...sampleArc(-0.04, -0.44, 0.54, 0.44, 90, -150, 22),
    ],
  ],
  // 4: Two clean disconnected strokes (angle + vertical stem)
  4: [
    [...sampleLine([0.24, 0.88], [-0.62, -0.22], 16), ...sampleLine([-0.62, -0.22], [0.64, -0.22], 14)],
    sampleLine([0.26, 0.88], [0.26, -0.88], 18),
  ],
  // 5: Two clean disconnected strokes (top bar + vertical down + lower belly)
  5: [
    sampleLine([0.52, 0.88], [-0.46, 0.88], 12),
    [
      ...sampleLine([-0.46, 0.88], [-0.46, 0.14], 10),
      ...sampleArc(0.0, -0.34, 0.54, 0.54, 118, -145, 24),
    ],
  ],
  // 6: Smooth upper left sweep into closed lower bowl
  6: [
    [
      ...sampleArc(0.1, 0.1, 0.64, 0.78, 72, 195, 18),
      ...sampleArc(0.02, -0.36, 0.52, 0.52, 180, 540, 28),
    ],
  ],
  // 7: Crisp horizontal top bar + angled down-stroke
  7: [
    [...sampleLine([-0.56, 0.88], [0.56, 0.88], 12), ...sampleLine([0.56, 0.88], [-0.22, -0.88], 20)],
  ],
  // 8: Smooth upper loop + lower loop
  8: [
    sampleArc(0, 0.46, 0.44, 0.42, -90, 270, 26),
    sampleArc(0, -0.42, 0.52, 0.46, 90, -270, 28),
  ],
  // 9: Closed upper bowl + descending right stem
  9: [
    sampleArc(-0.02, 0.38, 0.48, 0.48, 0, 360, 26),
    [...sampleLine([0.46, 0.38], [0.36, -0.35], 12), ...sampleArc(-0.1, -0.35, 0.46, 0.52, 0, -135, 14)],
  ],
};

/** Backwards-compatible flattened stroke list */
export const DIGIT_STROKES: Record<number, [number, number][]> = Object.fromEntries(
  Object.entries(DIGIT_MULTI_STROKES).map(([k, strokes]) => [Number(k), strokes.flat()])
) as Record<number, [number, number][]>;
