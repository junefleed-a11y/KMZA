import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type {
  AuxiliaryBoneInfo,
  BoneMappingEntry,
  BoneMappingStatus,
  Vec3,
} from '../types/vrm2pmx';
import { PMX_BONE_DATABASE } from './BoneMappingDatabase';

export interface AnalyzedVRMSkeleton {
  mappings: BoneMappingEntry[];
  auxiliaryBones: AuxiliaryBoneInfo[];
  nodeParentMap: Map<string, string | null>;
  totalSourceNodes: number;
  detectedHumanoidCount: number;
  missingRequiredCount: number;
  fingerBonesDetected: number;
}

function getWorldPosTuple(obj: THREE.Object3D): Vec3 {
  const v = new THREE.Vector3();
  obj.getWorldPosition(v);
  return [v.x, v.y, v.z];
}

function addVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function midVec3(a: Vec3, b: Vec3): Vec3 {
  return [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
}

function isHairOrAccessoryName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.includes('hair') ||
    lower.includes('bang') ||
    lower.includes('tail') ||
    lower.includes('ponytail') ||
    lower.includes('twintail') ||
    lower.includes('skirt') ||
    lower.includes('ribbon') ||
    lower.includes('coat') ||
    lower.includes('cape') ||
    lower.includes('dress') ||
    lower.includes('sleeve') ||
    lower.includes('ear') ||
    lower.includes('wing') ||
    lower.includes('tie') ||
    lower.includes('scarf') ||
    lower.includes('acc') ||
    lower.includes('j_sec_')
  );
}

/**
 * Analyzes an imported VRM's humanoid metadata, raw scene transforms, and spring bone hierarchy.
 * Assumes `vrm.scene` has already been normalized to face +Z (via VRMUtils.rotateVRM0 if VRM 0.x).
 */
export function analyzeVRMSkeleton(vrm: VRM): AnalyzedVRMSkeleton {
  // Always reset to bind/rest pose before reading skeleton transforms
  if (vrm.humanoid && typeof vrm.humanoid.resetNormalizedPose === 'function') {
    vrm.humanoid.resetNormalizedPose();
  }
  vrm.scene.updateMatrixWorld(true);

  // Build bind-pose world position map from SkinnedMesh.skeleton.boneInverses (source of truth)
  const bindPosByBoneUuid = new Map<string, Vec3>();
  const mTmp = new THREE.Matrix4();
  const vTmp = new THREE.Vector3();
  vrm.scene.traverse((obj) => {
    const sk = obj as THREE.SkinnedMesh;
    if (sk.isSkinnedMesh && sk.skeleton) {
      sk.skeleton.pose();
      sk.updateMatrixWorld(true);
      const bindMat = sk.bindMatrix ?? sk.matrixWorld;
      sk.skeleton.bones.forEach((bone, idx) => {
        const inv = sk.skeleton.boneInverses[idx];
        if (inv && !bindPosByBoneUuid.has(bone.uuid)) {
          mTmp.copy(inv).invert().premultiply(bindMat);
          vTmp.setFromMatrixPosition(mTmp);
          if (Number.isFinite(vTmp.x) && Number.isFinite(vTmp.y) && Number.isFinite(vTmp.z)) {
            bindPosByBoneUuid.set(bone.uuid, [vTmp.x, vTmp.y, vTmp.z]);
          }
        }
      });
    }
  });
  vrm.scene.updateMatrixWorld(true);

  const getBindWorldPosTuple = (obj: THREE.Object3D): Vec3 => {
    return bindPosByBoneUuid.get(obj.uuid) ?? getWorldPosTuple(obj);
  };

  const nodeParentMap = new Map<string, string | null>();
  let totalSourceNodes = 0;
  const allBoneNodes: THREE.Object3D[] = [];

  vrm.scene.traverse((obj) => {
    totalSourceNodes++;
    if (obj.name) {
      nodeParentMap.set(obj.name, obj.parent?.name || null);
    }
    if ((obj as THREE.Bone).isBone || obj.type === 'Bone') {
      allBoneNodes.push(obj);
    }
  });

  // Track which source nodes are claimed by VRM humanoid bones
  const claimedSourceNodeNames = new Set<string>();
  const detectedPositionsById = new Map<string, Vec3>();
  const detectedNodeById = new Map<string, THREE.Object3D>();

  const humanoid = vrm.humanoid;

  // First pass: detect all mapped VRM humanoid joints using bind-pose transforms
  for (const def of PMX_BONE_DATABASE) {
    if (!def.vrmBoneName || !humanoid) continue;
    const rawNode =
      humanoid.getRawBoneNode(def.vrmBoneName as never) ??
      humanoid.getNormalizedBoneNode(def.vrmBoneName as never);
    if (rawNode) {
      const pos = getBindWorldPosTuple(rawNode);
      detectedPositionsById.set(def.id, pos);
      detectedNodeById.set(def.id, rawNode);
      if (rawNode.name) claimedSourceNodeNames.add(rawNode.name);
    }
  }

  // Fallback reference positions
  const hipsPos: Vec3 = detectedPositionsById.get('waist') ?? [0, 0.95, 0];
  const spinePos: Vec3 =
    detectedPositionsById.get('upper_body') ?? addVec3(hipsPos, [0, 0.12, 0]);
  const chestPos: Vec3 =
    detectedPositionsById.get('upper_body_2') ?? addVec3(spinePos, [0, 0.14, 0]);
  const headPos: Vec3 =
    detectedPositionsById.get('head') ?? addVec3(chestPos, [0, 0.32, 0]);

  const leftAnklePos: Vec3 =
    detectedPositionsById.get('left_ankle') ?? [0.1, 0.08, 0];
  const rightAnklePos: Vec3 =
    detectedPositionsById.get('right_ankle') ?? [-0.1, 0.08, 0];
  const leftToePos: Vec3 =
    detectedPositionsById.get('left_toe') ?? addVec3(leftAnklePos, [0, -0.06, 0.1]);
  const rightToePos: Vec3 =
    detectedPositionsById.get('right_toe') ?? addVec3(rightAnklePos, [0, -0.06, 0.1]);

  // Build BoneMappingEntry records
  const mappings: BoneMappingEntry[] = [];
  let detectedHumanoidCount = 0;
  let missingRequiredCount = 0;
  let fingerBonesDetected = 0;

  for (const def of PMX_BONE_DATABASE) {
    const sourceNode = detectedNodeById.get(def.id) ?? null;
    let position: Vec3 = [0, 0, 0];
    let status: BoneMappingStatus = 'missing';
    let statusReason = 'لم يتم العثور على عظمة مطابقة في VRM';

    if (def.isControlBone) {
      status = 'detected';
      statusReason = 'عظمة تحكم MMD مولدة تلقائياً';

      if (def.id === 'all_parent') {
        position = [0, 0, 0];
      } else if (def.id === 'center') {
        position = [0, hipsPos[1] * 0.65, 0];
      } else if (def.id === 'groove') {
        position = [0, hipsPos[1] * 0.72, 0];
      } else if (def.id === 'both_eyes') {
        const lEye = detectedPositionsById.get('left_eye');
        const rEye = detectedPositionsById.get('right_eye');
        if (lEye && rEye) {
          position = addVec3(midVec3(lEye, rEye), [0, 0, 0.12]);
        } else {
          position = addVec3(headPos, [0, 0.08, 0.15]);
        }
      } else if (def.id === 'left_leg_ik') {
        position = [leftAnklePos[0], leftAnklePos[1], leftAnklePos[2]];
      } else if (def.id === 'right_leg_ik') {
        position = [rightAnklePos[0], rightAnklePos[1], rightAnklePos[2]];
      } else if (def.id === 'left_toe_ik') {
        // Exact match with left_toe position so frame-0 ankle IK error is 0
        position = [leftToePos[0], leftToePos[1], leftToePos[2]];
      } else if (def.id === 'right_toe_ik') {
        position = [rightToePos[0], rightToePos[1], rightToePos[2]];
      }
    } else if (sourceNode) {
      position = detectedPositionsById.get(def.id)!;
      status = 'detected';
      statusReason = `تم الربط تلقائياً مع ${sourceNode.name || def.vrmBoneName}`;
      detectedHumanoidCount++;
      if (def.isFinger) fingerBonesDetected++;

      // Check L/R side sanity: character facing +Z => left (+X), right (-X)
      if (def.side === 'left' && position[0] < -0.02) {
        status = 'verify';
        statusReason = 'موضع العظمة اليسرى في الجانب السالب (X-) — يرجى التحقق';
      } else if (def.side === 'right' && position[0] > 0.02) {
        status = 'verify';
        statusReason = 'موضع العظمة اليمنى في الجانب الموجب (X+) — يرجى التحقق';
      }

      // Keep LowerBody aligned with hips pivot (tiny -0.01m offset for MMD hierarchy clarity)
      if (def.id === 'lower_body') {
        position = [position[0], Math.max(0.05, position[1] - 0.01), position[2]];
      }
    } else {
      // Missing bone: estimate fallback position for required bones so editor can visualize & place
      if (def.id === 'upper_body_2') {
        position = chestPos;
        status = 'verify';
        statusReason = 'غير موجودة في VRM — سيتم دمجها أو تقديرها من العمود الفقري';
      } else if (def.id === 'upper_body_3') {
        position = addVec3(chestPos, [0, 0.1, 0]);
        status = 'missing';
        statusReason = 'عظمة اختيارية غير موجودة (upperChest)';
      } else if (def.id === 'left_toe') {
        position = leftToePos;
      } else if (def.id === 'right_toe') {
        position = rightToePos;
      } else {
        // Walk up parent chain to find nearest detected ancestor position
        let ancestorId = def.parentId;
        let depth = 1;
        while (ancestorId && !detectedPositionsById.has(ancestorId)) {
          const ancDef = PMX_BONE_DATABASE.find((d) => d.id === ancestorId);
          ancestorId = ancDef?.parentId ?? null;
          depth++;
        }
        if (ancestorId && detectedPositionsById.has(ancestorId)) {
          const offsetScale = def.isFinger ? depth * 0.02 : 0.05;
          const dirX = def.side === 'left' ? offsetScale : def.side === 'right' ? -offsetScale : 0;
          position = addVec3(
            detectedPositionsById.get(ancestorId)!,
            def.defaultOffset ?? [dirX, 0, 0],
          );
        }
      }
      if (def.required) {
        missingRequiredCount++;
      }
    }

    mappings.push({
      id: def.id,
      pmxName: def.pmxName,
      pmxNameEn: def.pmxNameEn,
      arabicLabel: def.arabicLabel,
      vrmBoneName: def.vrmBoneName,
      sourceNodeName: sourceNode?.name || null,
      sourceNodeIndex: null,
      category: def.category,
      parentId: def.parentId,
      required: def.required,
      isControlBone: Boolean(def.isControlBone),
      isIKControl: Boolean(def.isIKControl),
      isFinger: Boolean(def.isFinger),
      side: def.side ?? 'center',
      position,
      originalPosition: [...position] as Vec3,
      status,
      statusReason,
      visible: true,
    });
  }

  // Detect non-humanoid spring bones and hair/accessory bones
  const springJointNodes = new Set<THREE.Object3D>();
  if (vrm.springBoneManager) {
    for (const joint of vrm.springBoneManager.joints) {
      if (joint.bone) springJointNodes.add(joint.bone);
    }
  }

  // Build fast map from source node name -> PMX bone id
  const sourceNameToPmxId = new Map<string, string>();
  for (const m of mappings) {
    if (m.sourceNodeName) {
      if (!sourceNameToPmxId.has(m.sourceNodeName) || m.id === 'upper_body') {
        sourceNameToPmxId.set(m.sourceNodeName, m.id);
      }
    }
  }

  const auxiliaryBones: AuxiliaryBoneInfo[] = [];
  const addedAuxNames = new Set<string>();

  for (const node of allBoneNodes) {
    if (!node.name || claimedSourceNodeNames.has(node.name) || addedAuxNames.has(node.name)) {
      continue;
    }
    const isSpring = springJointNodes.has(node);
    const isHairAcc = isHairOrAccessoryName(node.name);
    if (!isSpring && !isHairAcc) {
      // Also preserve if it's a child of a spring bone or has mesh weights? Keep relevant hair/acc/spring bones
      const parentIsSpring = node.parent && springJointNodes.has(node.parent);
      if (!parentIsSpring) continue;
    }

    // Walk up hierarchy to find nearest PMX parent id
    let parentPmxId = 'head';
    let curr: THREE.Object3D | null = node.parent;
    while (curr) {
      if (curr.name && sourceNameToPmxId.has(curr.name)) {
        parentPmxId = sourceNameToPmxId.get(curr.name)!;
        break;
      }
      curr = curr.parent;
    }

    addedAuxNames.add(node.name);
    auxiliaryBones.push({
      id: `aux_${auxiliaryBones.length}_${node.name}`,
      name: node.name,
      pmxName: node.name.slice(0, 32),
      parentSourceName: node.parent?.name || null,
      parentPmxId,
      position: getWorldPosTuple(node),
      isSpringBone: isSpring,
    });
  }

  return {
    mappings,
    auxiliaryBones,
    nodeParentMap,
    totalSourceNodes,
    detectedHumanoidCount,
    missingRequiredCount,
    fingerBonesDetected,
  };
}
