import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type {
  PMXBoneData,
  PMXJointData,
  PMXRigidBodyData,
  PhysicsSummary,
  Vec3,
} from '../types/vrm2pmx';
import { PMX_SCALE, threePosToPmxPos } from './PMXSkeletonBuilder';

export interface PhysicsConversionResult {
  rigidBodies: PMXRigidBodyData[];
  joints: PMXJointData[];
  summary: PhysicsSummary;
}

/**
 * Analyzes VRM SpringBones & colliders and converts supported spring chains
 * into genuine MMD PMX Rigid Bodies and 6DOF Spring Joints.
 * Reports honestly if no spring bone data is present or if specific collider shapes are skipped.
 */
export function convertVRMSpringPhysics(
  vrm: VRM,
  pmxBones: PMXBoneData[],
  vrmNodeNameToBoneIndex: Map<string, number>,
): PhysicsConversionResult {
  const rigidBodies: PMXRigidBodyData[] = [];
  const joints: PMXJointData[] = [];
  const notes: string[] = [];

  const springMgr = vrm.springBoneManager;
  const collidersCount = springMgr ? Array.from(springMgr.colliders).length : 0;
  if (!springMgr || springMgr.joints.size === 0) {
    return {
      rigidBodies: [],
      joints: [],
      summary: {
        supported: false,
        springChainCount: 0,
        springJointCount: 0,
        colliderCount: collidersCount,
        generatedRigidBodies: 0,
        generatedJoints: 0,
        notes: [
          'لم يتم العثور على سلاسل فيزياء (SpringBones) في ملف VRM المستورد — تم الحفاظ على العظام المساعدة دون توليد أجسام صلبة.',
        ],
      },
    };
  }

  vrm.scene.updateMatrixWorld(true);

  const jointList = Array.from(springMgr.joints);
  const collidersList = Array.from(springMgr.colliders);
  const tmpPos = new THREE.Vector3();

  // 1. Convert VRM colliders (Sphere & Capsule) into kinematic (mode: 0) PMX Rigid Bodies
  let convertedColliders = 0;
  let unsupportedColliders = 0;

  for (let i = 0; i < collidersList.length; i++) {
    const col = collidersList[i];
    const parentNodeName = col.parent?.name || '';
    const boneIndex = vrmNodeNameToBoneIndex.get(parentNodeName) ?? -1;
    if (boneIndex < 0) {
      unsupportedColliders++;
      continue;
    }

    col.getWorldPosition(tmpPos);
    const pmxPos = threePosToPmxPos([tmpPos.x, tmpPos.y, tmpPos.z]);

    // Inspect shape from VRM collider
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const shape = (col as any).shape;
    if (!shape) {
      unsupportedColliders++;
      continue;
    }

    const radius = Math.max(0.15, (shape.radius ?? 0.05) * PMX_SCALE);
    const isCapsule = shape.tail !== undefined;
    let height = radius * 2;
    if (isCapsule && shape.tail) {
      const tailLen = Math.hypot(
        shape.tail.x - (shape.offset?.x ?? 0),
        shape.tail.y - (shape.offset?.y ?? 0),
        shape.tail.z - (shape.offset?.z ?? 0),
      );
      height = Math.max(0.1, tailLen * PMX_SCALE);
    }

    rigidBodies.push({
      name: `Col_${i}_${parentNodeName}`.slice(0, 32),
      nameEn: `Collider_${i}`,
      boneIndex,
      group: 1,
      nonCollisionMask: 0xffff & ~(1 << 2), // collides with dynamic hair/cloth group 2
      shape: isCapsule ? 2 : 0,
      size: [radius, height, radius],
      position: pmxPos,
      rotation: [0, 0, 0],
      mass: 0,
      linearDamping: 0,
      angularDamping: 0,
      restitution: 0.0,
      friction: 0.5,
      mode: 0, // Follow bone (static/kinematic)
    });
    convertedColliders++;
  }

  // 2. Group SpringBoneJoints into chains and create RigidBodies + 6DOF Joints
  const rigidBodyIdxByBoneIdx = new Map<number, number>();
  const chainRoots = new Set<number>();

  for (const sj of jointList) {
    if (!sj.bone || !sj.bone.name) continue;
    const boneIndex = vrmNodeNameToBoneIndex.get(sj.bone.name);
    if (boneIndex === undefined || boneIndex < 0 || boneIndex >= pmxBones.length) {
      continue;
    }

    const pmxBone = pmxBones[boneIndex];
    const parentBoneIdx = pmxBone.parentIndex;

    // Ensure parent anchor rigid body exists if parent isn't already a rigid body
    if (parentBoneIdx >= 0 && !rigidBodyIdxByBoneIdx.has(parentBoneIdx)) {
      const parentBone = pmxBones[parentBoneIdx];
      const anchorIdx = rigidBodies.length;
      rigidBodies.push({
        name: `Anchor_${parentBone.name}`.slice(0, 32),
        nameEn: `Anchor_${parentBoneIdx}`,
        boneIndex: parentBoneIdx,
        group: 0,
        nonCollisionMask: 0xffff,
        shape: 0,
        size: [0.35, 0.35, 0.35],
        position: [...parentBone.position] as Vec3,
        rotation: [0, 0, 0],
        mass: 1.0,
        linearDamping: 0.5,
        angularDamping: 0.5,
        restitution: 0.0,
        friction: 0.5,
        mode: 0, // Follow bone
      });
      rigidBodyIdxByBoneIdx.set(parentBoneIdx, anchorIdx);
      chainRoots.add(parentBoneIdx);
    }

    // Create dynamic rigid body for this spring bone segment
    const hitRadius = Math.max(0.18, (sj.settings?.hitRadius ?? 0.03) * PMX_SCALE);
    const stiffness = sj.settings?.stiffness ?? 1.0;
    const dragForce = sj.settings?.dragForce ?? 0.4;

    const rbIdx = rigidBodies.length;
    rigidBodies.push({
      name: `Phy_${pmxBone.name}`.slice(0, 32),
      nameEn: `Spring_${boneIndex}`,
      boneIndex,
      group: 2,
      nonCollisionMask: 0xffff & ~(1 << 1), // collides with colliders in group 1
      shape: 0,
      size: [hitRadius, hitRadius, hitRadius],
      position: [...pmxBone.position] as Vec3,
      rotation: [0, 0, 0],
      mass: 0.6,
      linearDamping: Math.min(0.99, Math.max(0.1, dragForce)),
      angularDamping: Math.min(0.99, Math.max(0.2, dragForce * 1.1)),
      restitution: 0.0,
      friction: 0.5,
      mode: 1, // Dynamic physics
    });
    rigidBodyIdxByBoneIdx.set(boneIndex, rbIdx);

    // Connect with PMX 6DOF Spring Joint to parent rigid body
    const parentRbIdx =
      parentBoneIdx >= 0 ? rigidBodyIdxByBoneIdx.get(parentBoneIdx) : undefined;
    if (parentRbIdx !== undefined) {
      const springVal = Math.max(5.0, stiffness * 25.0);
      joints.push({
        name: `Jnt_${pmxBone.name}`.slice(0, 32),
        nameEn: `Joint_${boneIndex}`,
        jointType: 0,
        rigidBodyA: parentRbIdx,
        rigidBodyB: rbIdx,
        position: [...pmxBone.position] as Vec3,
        rotation: [0, 0, 0],
        translationMin: [0, 0, 0],
        translationMax: [0, 0, 0],
        rotationMin: [-0.45, -0.45, -0.45],
        rotationMax: [0.45, 0.45, 0.45],
        springTranslation: [0, 0, 0],
        springRotation: [springVal, springVal, springVal],
      });
    }
  }

  notes.push(
    `تم تحويل ${jointList.length} مفصل SpringBone و${convertedColliders} مصادم إلى ${rigidBodies.length} جسم صلب و${joints.length} مفصل زنبركي في PMX.`,
  );
  if (unsupportedColliders > 0) {
    notes.push(
      `تم تخطي ${unsupportedColliders} مصادم غير مرتبط بعظمة صالحة في الهيكل.`,
    );
  }

  return {
    rigidBodies,
    joints,
    summary: {
      supported: rigidBodies.length > 0 && joints.length > 0,
      springChainCount: chainRoots.size,
      springJointCount: jointList.length,
      colliderCount: collidersList.length,
      generatedRigidBodies: rigidBodies.length,
      generatedJoints: joints.length,
      notes,
    },
  };
}
