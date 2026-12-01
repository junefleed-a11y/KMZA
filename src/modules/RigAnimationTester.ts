import * as THREE from 'three';
import type {
  DeformationDetectionReport,
  DeformationWarning,
  PMXBoneData,
  PMXModelData,
  RigTestPoseId,
  Vec3,
} from '../types/vrm2pmx';
import { PMX_BONE_FLAG_IK, PMX_BONE_FLAG_LOCAL_AXIS, PMX_SCALE } from './PMXSkeletonBuilder';

export interface RigTestPresetMeta {
  id: RigTestPoseId;
  nameEn: string;
  nameAr: string;
  descriptionAr: string;
  isAnimated: boolean;
}

export const RIG_TEST_PRESETS: RigTestPresetMeta[] = [
  {
    id: 'neutral',
    nameEn: 'Neutral Pose',
    nameAr: 'الوضعية المحايدة',
    descriptionAr: 'وضعية A-Pose المرجعية المتوازنة',
    isAnimated: false,
  },
  {
    id: 'raise_both_arms',
    nameEn: 'Raise Both Arms',
    nameAr: 'رفع الذراعين',
    descriptionAr: 'اختبار الكتفين والذراعين عند الرفع لأعلى',
    isAnimated: false,
  },
  {
    id: 'lower_both_arms',
    nameEn: 'Lower Both Arms',
    nameAr: 'خفض الذراعين',
    descriptionAr: 'اختبار خفض الذراعين بجانب الجسم دون تداخل',
    isAnimated: false,
  },
  {
    id: 'bend_left_elbow',
    nameEn: 'Bend Left Elbow',
    nameAr: 'ثني المرفق الأيسر',
    descriptionAr: 'اختبار اتجاه محور المرفق الأيسر والأوزان',
    isAnimated: false,
  },
  {
    id: 'bend_right_elbow',
    nameEn: 'Bend Right Elbow',
    nameAr: 'ثني المرفق الأيمن',
    descriptionAr: 'اختبار اتجاه محور المرفق الأيمن والأوزان',
    isAnimated: false,
  },
  {
    id: 'rotate_wrists',
    nameEn: 'Rotate Wrists',
    nameAr: 'تدوير المعصمين',
    descriptionAr: 'اختبار التفاف الساعد والمعصمين (Local Axis)',
    isAnimated: false,
  },
  {
    id: 'raise_left_leg',
    nameEn: 'Raise Left Leg',
    nameAr: 'رفع الساق اليسرى',
    descriptionAr: 'اختبار نظام IK للركبة والفخذ الأيسر',
    isAnimated: false,
  },
  {
    id: 'raise_right_leg',
    nameEn: 'Raise Right Leg',
    nameAr: 'رفع الساق اليمنى',
    descriptionAr: 'اختبار نظام IK للركبة والفخذ الأيمن',
    isAnimated: false,
  },
  {
    id: 'bend_both_knees',
    nameEn: 'Bend Both Knees',
    nameAr: 'ثني الركبتين',
    descriptionAr: 'خفض المركز مع تثبيت القدمين لاختبار IK الثنائي',
    isAnimated: false,
  },
  {
    id: 'full_body_test',
    nameEn: 'Full Body Movement Test',
    nameAr: 'اختبار حركة الجسم الكامل',
    descriptionAr: 'حركة مستمرة للعمود الفقري والرأس والذراعين والركبتين',
    isAnimated: true,
  },
];

export type ManualBoneRotationsDeg = Record<string, Vec3>; // boneName -> [rx, ry, rz] deg

interface BoneTransformTarget {
  rotQuat?: THREE.Quaternion;
  translationOffset?: THREE.Vector3; // Three.js meters relative to rest position
}

function pmxAxisToThree(v: Vec3): THREE.Vector3 {
  return new THREE.Vector3(v[0], v[1], -v[2]).normalize();
}

function getBoneRaiseAxisThree(bone: PMXBoneData | undefined, side: 'left' | 'right'): THREE.Vector3 {
  if (bone && (bone.flags & PMX_BONE_FLAG_LOCAL_AXIS) && bone.localAxisZ) {
    // Orthogonalize Z axis in Three.js space
    const z = pmxAxisToThree(bone.localAxisZ);
    // Ensure consistent forward/backward sign: left arm lifts toward +Y around -z (since Three +Z is front, PMX +Z is back)
    return side === 'left' ? z.clone().negate() : z.clone();
  }
  return side === 'left' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 0, -1);
}

function getBoneTwistAxisThree(bone: PMXBoneData | undefined, fallbackX: number): THREE.Vector3 {
  if (bone && (bone.flags & PMX_BONE_FLAG_LOCAL_AXIS) && bone.localAxisX) {
    return pmxAxisToThree(bone.localAxisX);
  }
  return new THREE.Vector3(fallbackX, 0, 0).normalize();
}

function getElbowBendAxisThree(bone: PMXBoneData | undefined, fallbackSign: number): THREE.Vector3 {
  const longAxis = getBoneTwistAxisThree(bone, fallbackSign);
  // Rotate forearm forward toward +Z (Three.js character front): axis = normalize(longAxis x +Z)
  const front = new THREE.Vector3(0, 0, 1);
  const axis = new THREE.Vector3().crossVectors(longAxis, front);
  if (axis.lengthSq() < 1e-4) {
    return new THREE.Vector3(0, -fallbackSign, 0);
  }
  return axis.normalize();
}

/**
 * Computes anatomical pose targets (local rotation quaternions & translation offsets in Three.js space)
 * keyed by Japanese PMX bone name.
 */
export function computeRigPoseTargets(
  poseId: RigTestPoseId,
  pmxBones: PMXBoneData[],
  timeSec: number,
  manualRotations: ManualBoneRotationsDeg = {},
): Map<string, BoneTransformTarget> {
  const boneByName = new Map(pmxBones.map((b) => [b.name, b]));
  const targets = new Map<string, BoneTransformTarget>();

  const setRot = (name: string, q: THREE.Quaternion) => {
    const existing = targets.get(name) ?? {};
    existing.rotQuat = existing.rotQuat ? existing.rotQuat.clone().multiply(q) : q.clone();
    targets.set(name, existing);
  };

  const setOffset = (name: string, off: THREE.Vector3) => {
    const existing = targets.get(name) ?? {};
    existing.translationOffset = off.clone();
    targets.set(name, existing);
  };

  const qAxis = (axis: THREE.Vector3, deg: number) =>
    new THREE.Quaternion().setFromAxisAngle(axis.clone().normalize(), THREE.MathUtils.degToRad(deg));

  const lArm = boneByName.get('左腕');
  const rArm = boneByName.get('右腕');
  const lElbow = boneByName.get('左ひじ');
  const rElbow = boneByName.get('右ひじ');
  const lWrist = boneByName.get('左手首');
  const rWrist = boneByName.get('右手首');

  const lArmRaiseAxis = getBoneRaiseAxisThree(lArm, 'left');
  const rArmRaiseAxis = getBoneRaiseAxisThree(rArm, 'right');
  const lElbowAxis = getElbowBendAxisThree(lElbow, 1);
  const rElbowAxis = getElbowBendAxisThree(rElbow, -1);
  const lTwistAxis = getBoneTwistAxisThree(lWrist ?? lElbow, 1);
  const rTwistAxis = getBoneTwistAxisThree(rWrist ?? rElbow, -1);

  switch (poseId) {
    case 'neutral':
      break;

    case 'raise_both_arms': {
      // Raise both arms ~65 deg above current A-pose
      setRot('左肩', qAxis(lArmRaiseAxis, 12));
      setRot('右肩', qAxis(rArmRaiseAxis, 12));
      setRot('左腕', qAxis(lArmRaiseAxis, 62));
      setRot('右腕', qAxis(rArmRaiseAxis, 62));
      setRot('左ひじ', qAxis(lElbowAxis, 12));
      setRot('右ひじ', qAxis(rElbowAxis, 12));
      break;
    }

    case 'lower_both_arms': {
      // Lower arms naturally close to hips
      setRot('左肩', qAxis(lArmRaiseAxis, -6));
      setRot('右肩', qAxis(rArmRaiseAxis, -6));
      setRot('左腕', qAxis(lArmRaiseAxis, -38));
      setRot('右腕', qAxis(rArmRaiseAxis, -38));
      setRot('左ひじ', qAxis(lElbowAxis, 10));
      setRot('右ひじ', qAxis(rElbowAxis, 10));
      break;
    }

    case 'bend_left_elbow': {
      // Slight arm relaxation + deep natural 95 deg forward elbow bend
      setRot('左腕', qAxis(lArmRaiseAxis, -10));
      setRot('左ひじ', qAxis(lElbowAxis, 95));
      break;
    }

    case 'bend_right_elbow': {
      setRot('右腕', qAxis(rArmRaiseAxis, -10));
      setRot('右ひじ', qAxis(rElbowAxis, 95));
      break;
    }

    case 'rotate_wrists': {
      // Hold forearms gently forward & rotate wrists smoothly around longitudinal axis + flexion
      setRot('左ひじ', qAxis(lElbowAxis, 35));
      setRot('右ひじ', qAxis(rElbowAxis, 35));
      setRot('左手首', qAxis(lTwistAxis, 65).multiply(qAxis(lArmRaiseAxis, 20)));
      setRot('右手首', qAxis(rTwistAxis, -65).multiply(qAxis(rArmRaiseAxis, 20)));
      break;
    }

    case 'raise_left_leg': {
      // Lift Left Leg IK up & forward -> triggers real CCD IK knee bend!
      setOffset('左足ＩＫ', new THREE.Vector3(0.0, 0.28, 0.22));
      setOffset('左つま先ＩＫ', new THREE.Vector3(0.0, 0.24, 0.22));
      break;
    }

    case 'raise_right_leg': {
      // Lift Right Leg IK up & forward -> triggers real CCD IK knee bend!
      setOffset('右足ＩＫ', new THREE.Vector3(0.0, 0.28, 0.22));
      setOffset('右つま先ＩＫ', new THREE.Vector3(0.0, 0.24, 0.22));
      break;
    }

    case 'bend_both_knees': {
      // Squat: drop センター downward while both leg IKs remain planted on ground
      setOffset('センター', new THREE.Vector3(0.0, -0.18, -0.02));
      setRot('上半身', qAxis(new THREE.Vector3(1, 0, 0), 12));
      setRot('左腕', qAxis(lArmRaiseAxis, -12));
      setRot('右腕', qAxis(rArmRaiseAxis, -12));
      setRot('左ひじ', qAxis(lElbowAxis, 30));
      setRot('右ひじ', qAxis(rElbowAxis, 30));
      break;
    }

    case 'full_body_test': {
      const s1 = Math.sin(timeSec * 2.1);
      const c1 = Math.cos(timeSec * 2.1);
      const s2 = Math.sin(timeSec * 4.2);

      // Gentle torso sway & bounce
      setOffset('センター', new THREE.Vector3(0.03 * s1, -0.06 * (0.5 - 0.5 * c1), 0));
      setRot('上半身', new THREE.Quaternion().setFromEuler(new THREE.Euler(0.08 * s2, 0.14 * s1, 0.06 * c1)));
      setRot('上半身2', new THREE.Quaternion().setFromEuler(new THREE.Euler(0.06 * s1, 0.10 * c1, 0)));
      setRot('首', new THREE.Quaternion().setFromEuler(new THREE.Euler(0.06 * s2, -0.12 * s1, 0)));
      setRot('頭', new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05 * c1, 0.15 * s1, 0.05 * s2)));

      // Articulated arms, elbows & wrists
      setRot('左腕', qAxis(lArmRaiseAxis, 22 + 32 * s1));
      setRot('右腕', qAxis(rArmRaiseAxis, 22 - 32 * s1));
      setRot('左ひじ', qAxis(lElbowAxis, 38 + 30 * (0.5 + 0.5 * c1)));
      setRot('右ひじ', qAxis(rElbowAxis, 38 + 30 * (0.5 - 0.5 * c1)));
      setRot('左手首', qAxis(lTwistAxis, 35 * s2));
      setRot('右手首', qAxis(rTwistAxis, -35 * s2));

      // Alternating IK leg step
      const leftLift = Math.max(0, s1);
      const rightLift = Math.max(0, -s1);
      setOffset('左足ＩＫ', new THREE.Vector3(0, 0.20 * leftLift, 0.16 * leftLift));
      setOffset('右足ＩＫ', new THREE.Vector3(0, 0.20 * rightLift, 0.16 * rightLift));
      break;
    }
  }

  // Apply any manual bone rotation overrides (Euler XYZ degrees) on top
  for (const [bName, deg] of Object.entries(manualRotations)) {
    if (Math.abs(deg[0]) < 1e-3 && Math.abs(deg[1]) < 1e-3 && Math.abs(deg[2]) < 1e-3) {
      continue;
    }
    const qManual = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        THREE.MathUtils.degToRad(deg[0]),
        THREE.MathUtils.degToRad(deg[1]),
        THREE.MathUtils.degToRad(deg[2]),
        'YXZ',
      ),
    );
    setRot(bName, qManual);
  }

  return targets;
}

/**
 * Solves MMD-compatible CCD Leg IK directly on a Three.js bone hierarchy
 * (`左足ＩＫ` / `右足ＩＫ` and `左つま先ＩＫ` / `右つま先ＩＫ`).
 * Enforces anatomical knee hinge constraints so knees always bend naturally forward (shin backward).
 */
export function solveThreeLegIK(
  threeBones: THREE.Bone[],
  pmxBones: PMXBoneData[],
): { leftErrorMeters: number; rightErrorMeters: number } {
  let leftErrorMeters = 0;
  let rightErrorMeters = 0;

  if (threeBones.length === 0 || threeBones.length !== pmxBones.length) {
    return { leftErrorMeters, rightErrorMeters };
  }

  const rootParent = threeBones[0]?.parent;
  rootParent?.updateMatrixWorld(true);

  const vTarget = new THREE.Vector3();
  const vJoint = new THREE.Vector3();
  const vEnd = new THREE.Vector3();
  const dirToEnd = new THREE.Vector3();
  const dirToTarget = new THREE.Vector3();
  const invParentQ = new THREE.Quaternion();
  const worldDeltaQ = new THREE.Quaternion();
  const localDeltaQ = new THREE.Quaternion();
  const eulerTmp = new THREE.Euler(0, 0, 0, 'YXZ');

  for (let bIdx = 0; bIdx < pmxBones.length; bIdx++) {
    const ikData = pmxBones[bIdx];
    if (!(ikData.flags & PMX_BONE_FLAG_IK)) continue;
    if (
      ikData.ikTargetIndex === undefined ||
      ikData.ikTargetIndex < 0 ||
      ikData.ikTargetIndex >= threeBones.length ||
      !ikData.ikLinks ||
      ikData.ikLinks.length === 0
    ) {
      continue;
    }

    const ikBone = threeBones[bIdx];
    const effectorBone = threeBones[ikData.ikTargetIndex];
    const loops = Math.min(ikData.ikLoops ?? 40, 48);
    const maxStepRad = ikData.ikLimitAngle ?? 2.0;

    ikBone.updateMatrixWorld(true);
    ikBone.getWorldPosition(vTarget);

    // Analytic 2-bone pre-solve for leg chains [knee, thigh] prevents collinear squat lockups
    if (ikData.ikLinks.length === 2) {
      const kneeIdx = ikData.ikLinks[0].boneIndex;
      const hipIdx = ikData.ikLinks[1].boneIndex;
      if (
        kneeIdx >= 0 &&
        kneeIdx < threeBones.length &&
        hipIdx >= 0 &&
        hipIdx < threeBones.length
      ) {
        const kneeBone = threeBones[kneeIdx];
        const hipBone = threeBones[hipIdx];

        // Reset hip & knee to clean rest before analytic triangle solve
        hipBone.quaternion.identity();
        kneeBone.quaternion.identity();
        hipBone.updateMatrixWorld(true);

        const pHip = new THREE.Vector3();
        const pKnee = new THREE.Vector3();
        const pAnkle = new THREE.Vector3();
        hipBone.getWorldPosition(pHip);
        kneeBone.getWorldPosition(pKnee);
        effectorBone.getWorldPosition(pAnkle);

        const l1 = pKnee.distanceTo(pHip);
        const l2 = pAnkle.distanceTo(pKnee);
        const toTarget = vTarget.clone().sub(pHip);
        const rawDist = toTarget.length();

        if (l1 > 1e-4 && l2 > 1e-4 && rawDist > 1e-4) {
          const minDist = Math.abs(l1 - l2) + 0.01;
          const maxDist = l1 + l2 - 0.001;
          const d = THREE.MathUtils.clamp(rawDist, minDist, maxDist);

          const cosHip = THREE.MathUtils.clamp(
            (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d),
            -1,
            1,
          );
          const hipForwardAngle = Math.acos(cosHip);

          const cosKnee = THREE.MathUtils.clamp(
            (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2),
            -1,
            1,
          );
          const kneeBendAngle = Math.max(0.00872665, Math.PI - Math.acos(cosKnee));

          // Aim straight-leg (hip->ankle) along (hip->target)
          const restLegDir = pAnkle.clone().sub(pHip).normalize();
          const targetDir = toTarget.clone().normalize();
          const aimWorldQ = new THREE.Quaternion().setFromUnitVectors(
            restLegDir,
            targetDir,
          );

          // Pitch thigh forward toward character front (+Z in Three.js) around bend plane axis
          const parentWorldQ = new THREE.Quaternion();
          if (hipBone.parent) hipBone.parent.getWorldQuaternion(parentWorldQ);
          const bendAxisWorld = new THREE.Vector3(1, 0, 0).applyQuaternion(parentWorldQ);
          const pitchWorldQ = new THREE.Quaternion().setFromAxisAngle(
            bendAxisWorld,
            -hipForwardAngle,
          );

          const desiredHipWorldQ = pitchWorldQ.multiply(aimWorldQ).multiply(parentWorldQ);
          hipBone.quaternion
            .copy(parentWorldQ.clone().invert().multiply(desiredHipWorldQ))
            .normalize();
          kneeBone.quaternion.setFromEuler(
            new THREE.Euler(kneeBendAngle, 0, 0, 'YXZ'),
          );
          hipBone.updateMatrixWorld(true);
        }
      }
    }

    for (let iter = 0; iter < loops; iter++) {
      effectorBone.updateMatrixWorld(true);
      effectorBone.getWorldPosition(vEnd);
      if (vEnd.distanceToSquared(vTarget) < 1e-6) break;

      for (const link of ikData.ikLinks) {
        if (link.boneIndex < 0 || link.boneIndex >= threeBones.length) continue;
        const jointBone = threeBones[link.boneIndex];
        jointBone.updateMatrixWorld(true);
        jointBone.getWorldPosition(vJoint);
        effectorBone.getWorldPosition(vEnd);

        dirToEnd.copy(vEnd).sub(vJoint);
        dirToTarget.copy(vTarget).sub(vJoint);
        if (dirToEnd.lengthSq() < 1e-7 || dirToTarget.lengthSq() < 1e-7) continue;

        dirToEnd.normalize();
        dirToTarget.normalize();

        const dot = THREE.MathUtils.clamp(dirToEnd.dot(dirToTarget), -1, 1);
        let angle = Math.acos(dot);
        if (angle < 1e-4) continue;
        angle = Math.min(angle, maxStepRad * 0.5);

        const axis = new THREE.Vector3().crossVectors(dirToEnd, dirToTarget);
        if (axis.lengthSq() < 1e-8) {
          axis.set(1, 0, 0);
        } else {
          axis.normalize();
        }

        worldDeltaQ.setFromAxisAngle(axis, angle);

        if (jointBone.parent) {
          jointBone.parent.getWorldQuaternion(invParentQ).invert();
          localDeltaQ
            .copy(invParentQ)
            .multiply(worldDeltaQ)
            .multiply(jointBone.parent.getWorldQuaternion(new THREE.Quaternion()));
          jointBone.quaternion.premultiply(localDeltaQ).normalize();
        } else {
          jointBone.quaternion.premultiply(worldDeltaQ).normalize();
        }

        if (link.hasLimit) {
          eulerTmp.setFromQuaternion(jointBone.quaternion, 'YXZ');
          const minRhX = Math.max(0.00872665, -link.maxLimit[0]);
          const maxRhX = Math.min(Math.PI * 0.92, -link.minLimit[0]);
          const clampedX = THREE.MathUtils.clamp(eulerTmp.x, minRhX, maxRhX);
          jointBone.quaternion.setFromEuler(new THREE.Euler(clampedX, 0, 0, 'YXZ'));
        }

        jointBone.updateMatrixWorld(true);
      }
    }

    effectorBone.updateMatrixWorld(true);
    effectorBone.getWorldPosition(vEnd);
    const err = vEnd.distanceTo(vTarget);
    if (ikData.name === '左足ＩＫ') leftErrorMeters = err;
    else if (ikData.name === '右足ＩＫ') rightErrorMeters = err;
  }

  return { leftErrorMeters, rightErrorMeters };
}

/**
 * Applies a RigTestPoseId (plus manual overrides) to a live Three.js PMX bone array & updates SkinnedMeshes.
 */
export function applyRigTestPoseToThreeSkeleton(
  threeBones: THREE.Bone[],
  restLocalPositions: THREE.Vector3[],
  pmxBones: PMXBoneData[],
  poseId: RigTestPoseId,
  timeSec: number,
  manualRotations: ManualBoneRotationsDeg = {},
): { leftErrorMeters: number; rightErrorMeters: number } {
  if (threeBones.length === 0 || threeBones.length !== pmxBones.length) {
    return { leftErrorMeters: 0, rightErrorMeters: 0 };
  }

  // 1. Reset every bone to clean rest pose
  for (let i = 0; i < threeBones.length; i++) {
    threeBones[i].quaternion.identity();
    if (restLocalPositions[i]) {
      threeBones[i].position.copy(restLocalPositions[i]);
    }
  }

  // 2. Apply pose targets
  const targets = computeRigPoseTargets(poseId, pmxBones, timeSec, manualRotations);
  for (let i = 0; i < threeBones.length; i++) {
    const bName = pmxBones[i].name;
    const t = targets.get(bName);
    if (!t) continue;
    if (t.rotQuat) {
      threeBones[i].quaternion.copy(t.rotQuat);
    }
    if (t.translationOffset && restLocalPositions[i]) {
      threeBones[i].position.copy(restLocalPositions[i]).add(t.translationOffset);
    }
  }

  // 3. Solve MMD Leg & Toe IK
  return solveThreeLegIK(threeBones, pmxBones);
}

/**
 * Runs automatic mathematical deformation detection on a converted PMXModelData
 * across neutral, arm, elbow, leg IK, and knee-bend poses.
 * Detects stretching, collapsing, twisting, broken IK, knee inversion, local-axis errors, and weight defects.
 */
export function detectRigDeformations(model: PMXModelData): DeformationDetectionReport {
  const warnings: DeformationWarning[] = [];
  const bones = model.bones;
  const boneCount = bones.length;

  // 1. Structural hierarchy, L/R, and local axis checks
  const threeBones: THREE.Bone[] = bones.map((b) => {
    const tb = new THREE.Bone();
    tb.name = b.name;
    return tb;
  });
  const rootGroup = new THREE.Group();
  const worldRestPos = bones.map(
    (b) =>
      new THREE.Vector3(
        b.position[0] / PMX_SCALE,
        b.position[1] / PMX_SCALE,
        -b.position[2] / PMX_SCALE,
      ),
  );
  const restLocalPositions: THREE.Vector3[] = [];
  bones.forEach((b, idx) => {
    const tb = threeBones[idx];
    if (b.parentIndex >= 0 && b.parentIndex < threeBones.length && b.parentIndex !== idx) {
      threeBones[b.parentIndex].add(tb);
      tb.position.copy(worldRestPos[idx]).sub(worldRestPos[b.parentIndex]);
    } else {
      rootGroup.add(tb);
      tb.position.copy(worldRestPos[idx]);
    }
    restLocalPositions.push(tb.position.clone());
  });
  rootGroup.updateMatrixWorld(true);

  const boneInverses = threeBones.map((tb) => tb.matrixWorld.clone().invert());

  // Check local axes orthogonality & chain roll on arm bones
  for (const armName of ['左肩', '左腕', '左ひじ', '左手首', '右肩', '右腕', '右ひじ', '右手首']) {
    const b = bones.find((x) => x.name === armName);
    if (!b) continue;
    if (!(b.flags & PMX_BONE_FLAG_LOCAL_AXIS) || !b.localAxisX || !b.localAxisZ) {
      warnings.push({
        id: `missing-local-axis-${armName}`,
        severity: 'warning',
        category: 'orientation',
        boneName: armName,
        title: `محور محلي مفقود للعظمة ${armName}`,
        detail: 'العظمة لا تحتوي على Local Axis (0x0800) مما قد يسبب التفافاً غير طبيعي في MMD.',
      });
    } else {
      const lx = b.localAxisX;
      const lz = b.localAxisZ;
      const dot = lx[0] * lz[0] + lx[1] * lz[1] + lx[2] * lz[2];
      if (Math.abs(dot) > 0.03) {
        warnings.push({
          id: `non-ortho-axis-${armName}`,
          severity: 'error',
          category: 'orientation',
          boneName: armName,
          title: `محور محلي غير متعامد في ${armName}`,
          detail: `حاصل الضرب القياسي بين X و Z هو ${dot.toFixed(3)} ويجب أن يساوي 0.`,
        });
      }
    }
  }

  // Check parent-child roll consistency between upper arm and elbow
  for (const [upperName, lowerName] of [
    ['左腕', '左ひじ'],
    ['右腕', '右ひじ'],
  ] as const) {
    const u = bones.find((x) => x.name === upperName);
    const l = bones.find((x) => x.name === lowerName);
    if (u?.localAxisX && l?.localAxisX) {
      const d =
        u.localAxisX[0] * l.localAxisX[0] +
        u.localAxisX[1] * l.localAxisX[1] +
        u.localAxisX[2] * l.localAxisX[2];
      if (d < 0.25) {
        warnings.push({
          id: `flipped-chain-${lowerName}`,
          severity: 'error',
          category: 'twisting',
          boneName: lowerName,
          title: `انقلاب أو التواء حاد بين ${upperName} و ${lowerName}`,
          detail: 'اتجاه المرفق منقلب أو منحرف بشكل حاد عن الذراع العلوي.',
        });
      }
    }
  }

  // Check unweighted vertices & invalid bone references
  let unweightedCount = 0;
  for (let i = 0; i < model.vertices.length; i++) {
    const v = model.vertices[i];
    const active = v.weightType === 0 ? 1 : v.weightType === 1 || v.weightType === 3 ? 2 : 4;
    let wSum = 0;
    for (let k = 0; k < active; k++) {
      const bi = v.boneIndices[k];
      if (bi >= 0 && bi < boneCount) wSum += v.boneWeights[k];
    }
    if (wSum < 0.98 || wSum > 1.02) unweightedCount++;
  }
  if (unweightedCount > 0) {
    warnings.push({
      id: 'skin-weight-gaps',
      severity: 'error',
      category: 'weights',
      boneName: '全ての親',
      title: `نقاط ذات أوزان غير مكتملة (${unweightedCount})`,
      detail: 'توجد نقاط في الشبكة لا يساوي مجموع أوزانها 1.0 مما يسبب تمزق الشبكة عند الحركة.',
    });
  }

  // 2. Sample triangle edges for deformation & IK testing across stress poses
  const restVertsThree = model.vertices.map(
    (v) =>
      new THREE.Vector3(
        v.position[0] / PMX_SCALE,
        v.position[1] / PMX_SCALE,
        -v.position[2] / PMX_SCALE,
      ),
  );

  // Build representative edge list (stride if huge mesh so detection runs in < 15ms)
  const totalTris = Math.floor(model.indices.length / 3);
  const stride = Math.max(1, Math.floor(totalTris / 1200));
  const sampledEdges: Array<{ a: number; b: number; restLen: number }> = [];
  for (let t = 0; t < totalTris; t += stride) {
    const i0 = model.indices[t * 3];
    const i1 = model.indices[t * 3 + 1];
    const i2 = model.indices[t * 3 + 2];
    if (
      i0 >= restVertsThree.length ||
      i1 >= restVertsThree.length ||
      i2 >= restVertsThree.length
    ) {
      continue;
    }
    const pairs: Array<[number, number]> = [
      [i0, i1],
      [i1, i2],
      [i2, i0],
    ];
    for (const [a, b] of pairs) {
      const len = restVertsThree[a].distanceTo(restVertsThree[b]);
      if (len > 0.002) {
        sampledEdges.push({ a, b, restLen: len });
      }
    }
  }

  const testPoses: RigTestPoseId[] = [
    'raise_both_arms',
    'bend_left_elbow',
    'bend_right_elbow',
    'raise_left_leg',
    'raise_right_leg',
    'bend_both_knees',
  ];

  let maxEdgeStretchRatio = 1.0;
  let minEdgeCollapseRatio = 1.0;
  let leftIkResidualError = 0;
  let rightIkResidualError = 0;
  const worstStretchByBone = new Map<string, { ratio: number; pose: RigTestPoseId }>();

  const skinMats = threeBones.map(() => new THREE.Matrix4());
  const deformedVerts = restVertsThree.map((v) => v.clone());
  const vAcc = new THREE.Vector3();
  const vTmp = new THREE.Vector3();

  const leftHipIdx = bones.findIndex((b) => b.name === '左足');
  const leftKneeIdx = bones.findIndex((b) => b.name === '左ひざ');
  const leftAnkleIdx = bones.findIndex((b) => b.name === '左足首');
  const rightHipIdx = bones.findIndex((b) => b.name === '右足');
  const rightKneeIdx = bones.findIndex((b) => b.name === '右ひざ');
  const rightAnkleIdx = bones.findIndex((b) => b.name === '右足首');

  for (const pose of testPoses) {
    const ikRes = applyRigTestPoseToThreeSkeleton(
      threeBones,
      restLocalPositions,
      bones,
      pose,
      0,
    );
    leftIkResidualError = Math.max(leftIkResidualError, ikRes.leftErrorMeters * PMX_SCALE);
    rightIkResidualError = Math.max(rightIkResidualError, ikRes.rightErrorMeters * PMX_SCALE);

    rootGroup.updateMatrixWorld(true);

    // Check knee bending direction when raised or bent
    if (pose === 'raise_left_leg' || pose === 'bend_both_knees') {
      if (leftHipIdx >= 0 && leftKneeIdx >= 0 && leftAnkleIdx >= 0) {
        const pHip = new THREE.Vector3().setFromMatrixPosition(threeBones[leftHipIdx].matrixWorld);
        const pKnee = new THREE.Vector3().setFromMatrixPosition(threeBones[leftKneeIdx].matrixWorld);
        const pAnkle = new THREE.Vector3().setFromMatrixPosition(threeBones[leftAnkleIdx].matrixWorld);
        const midZ = (pHip.z + pAnkle.z) * 0.5;
        if (pKnee.z < midZ - 0.01) {
          warnings.push({
            id: `inverted-knee-left-${pose}`,
            severity: 'error',
            category: 'ik',
            boneName: '左ひざ',
            title: 'انحناء عكسي في الركبة اليسرى (左ひざ)',
            detail: 'تنحني الركبة للخلف بدلاً من الأمام أثناء اختبار IK.',
          });
        }
      }
    }
    if (pose === 'raise_right_leg' || pose === 'bend_both_knees') {
      if (rightHipIdx >= 0 && rightKneeIdx >= 0 && rightAnkleIdx >= 0) {
        const pHip = new THREE.Vector3().setFromMatrixPosition(threeBones[rightHipIdx].matrixWorld);
        const pKnee = new THREE.Vector3().setFromMatrixPosition(threeBones[rightKneeIdx].matrixWorld);
        const pAnkle = new THREE.Vector3().setFromMatrixPosition(threeBones[rightAnkleIdx].matrixWorld);
        const midZ = (pHip.z + pAnkle.z) * 0.5;
        if (pKnee.z < midZ - 0.01) {
          warnings.push({
            id: `inverted-knee-right-${pose}`,
            severity: 'error',
            category: 'ik',
            boneName: '右ひざ',
            title: 'انحناء عكسي في الركبة اليمنى (右ひざ)',
            detail: 'تنحني الركبة للخلف بدلاً من الأمام أثناء اختبار IK.',
          });
        }
      }
    }

    if (sampledEdges.length === 0) continue;

    for (let b = 0; b < boneCount; b++) {
      skinMats[b].multiplyMatrices(threeBones[b].matrixWorld, boneInverses[b]);
    }

    // Only skin vertices referenced by sampled edges
    const touched = new Set<number>();
    for (const e of sampledEdges) {
      touched.add(e.a);
      touched.add(e.b);
    }

    for (const vIdx of touched) {
      const vert = model.vertices[vIdx];
      const active =
        vert.weightType === 0 ? 1 : vert.weightType === 1 || vert.weightType === 3 ? 2 : 4;
      vAcc.set(0, 0, 0);
      for (let k = 0; k < active; k++) {
        const w = vert.boneWeights[k];
        if (w <= 1e-6) continue;
        const bi = vert.boneIndices[k];
        if (bi < 0 || bi >= boneCount) continue;
        vTmp.copy(restVertsThree[vIdx]).applyMatrix4(skinMats[bi]);
        vAcc.addScaledVector(vTmp, w);
      }
      deformedVerts[vIdx].copy(vAcc);
    }

    for (const e of sampledEdges) {
      const newLen = deformedVerts[e.a].distanceTo(deformedVerts[e.b]);
      const ratio = newLen / e.restLen;
      if (ratio > maxEdgeStretchRatio) maxEdgeStretchRatio = ratio;
      if (ratio < minEdgeCollapseRatio) minEdgeCollapseRatio = ratio;

      if (ratio > 2.25) {
        const domIdx = model.vertices[e.a].boneIndices[0];
        const domName = bones[domIdx]?.name ?? '未知';
        const prev = worstStretchByBone.get(domName);
        if (!prev || ratio > prev.ratio) {
          worstStretchByBone.set(domName, { ratio, pose });
        }
      }
    }
  }

  for (const [bName, info] of worstStretchByBone.entries()) {
    warnings.push({
      id: `stretch-${bName}`,
      severity: 'warning',
      category: 'stretching',
      boneName: bName,
      title: `تمدد ملحوظ في الشبكة حول ${bName}`,
      detail: `بلغت نسبة التمدد ${info.ratio.toFixed(2)}× أثناء اختبار (${info.pose}). يُنصح بمراجعة أوزان المفصل.`,
    });
  }

  if (leftIkResidualError > 1.2) {
    warnings.push({
      id: 'broken-left-ik',
      severity: 'error',
      category: 'ik',
      boneName: '左足ＩＫ',
      title: 'خطأ تتبع في نظام IK للساق اليسرى',
      detail: `لم يصل الكاحل الأيسر إلى هدف IK بدقة (فارق ${leftIkResidualError.toFixed(2)} وحدة MMD).`,
    });
  }
  if (rightIkResidualError > 1.2) {
    warnings.push({
      id: 'broken-right-ik',
      severity: 'error',
      category: 'ik',
      boneName: '右足ＩＫ',
      title: 'خطأ تتبع في نظام IK للساق اليمنى',
      detail: `لم يصل الكاحل الأيمن إلى هدف IK بدقة (فارق ${rightIkResidualError.toFixed(2)} وحدة MMD).`,
    });
  }

  const hasErrors = warnings.some((w) => w.severity === 'error');
  return {
    checkedAt: new Date().toLocaleTimeString('ar-EG'),
    passed: !hasErrors && warnings.length === 0,
    maxEdgeStretchRatio: Number(maxEdgeStretchRatio.toFixed(2)),
    minEdgeCollapseRatio: Number(minEdgeCollapseRatio.toFixed(2)),
    leftIkResidualError: Number(leftIkResidualError.toFixed(3)),
    rightIkResidualError: Number(rightIkResidualError.toFixed(3)),
    warnings,
  };
}
