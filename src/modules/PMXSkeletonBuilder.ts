import type {
  AuxiliaryBoneInfo,
  BoneMappingEntry,
  PMXBoneData,
  PMXDisplayFrame,
  PMXMorphData,
  Vec3,
} from '../types/vrm2pmx';

export const PMX_SCALE = 12.5; // 1 meter = 12.5 MMD units (~20 units for 1.6m tall model)

/**
 * Converts a normalized Three.js world position (meters, facing +Z, +X = character left)
 * into MMD/PMX coordinate space (MMD units, facing -Z, +X = character left).
 */
export function threePosToPmxPos(pos: Vec3, scale = PMX_SCALE): Vec3 {
  return [
    pos[0] * scale,
    pos[1] * scale,
    -pos[2] * scale,
  ];
}

export function threeDirToPmxDir(dir: Vec3): Vec3 {
  return [dir[0], dir[1], -dir[2]];
}

export interface BuiltPMXSkeleton {
  bones: PMXBoneData[];
  idToBoneIndex: Map<string, number>;
  pmxNameToBoneIndex: Map<string, number>;
  vrmNodeNameToBoneIndex: Map<string, number>;
  includedMappings: BoneMappingEntry[];
}

// PMX Bone Flags
export const PMX_BONE_FLAG_TAIL_INDEX = 0x0001;
export const PMX_BONE_FLAG_ROTATABLE = 0x0002;
export const PMX_BONE_FLAG_TRANSLATABLE = 0x0004;
export const PMX_BONE_FLAG_VISIBLE = 0x0008;
export const PMX_BONE_FLAG_ENABLED = 0x0010;
export const PMX_BONE_FLAG_IK = 0x0020;
export const PMX_BONE_FLAG_INHERIT_ROT = 0x0100;
export const PMX_BONE_FLAG_FIXED_AXIS = 0x0400;
export const PMX_BONE_FLAG_LOCAL_AXIS = 0x0800;

function normalizeVec3(v: Vec3, fallback: Vec3 = [1, 0, 0]): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-6) return fallback;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Computes orthonormal MMD PMX local axis vectors (localAxisX along bone length,
 * localAxisZ perpendicular toward +Z back in PMX space).
 */
export function computeOrthonormalLocalAxis(
  bonePos: Vec3,
  tailPos: Vec3,
  refZ: Vec3 = [0, 0, 1],
): { localAxisX: Vec3; localAxisZ: Vec3 } {
  const x = normalizeVec3(
    [tailPos[0] - bonePos[0], tailPos[1] - bonePos[1], tailPos[2] - bonePos[2]],
    [1, 0, 0],
  );
  // Gram-Schmidt orthogonalization of refZ against localAxisX
  const d = dotVec3(refZ, x);
  let z: Vec3 = [refZ[0] - d * x[0], refZ[1] - d * x[1], refZ[2] - d * x[2]];
  if (Math.hypot(z[0], z[1], z[2]) < 1e-4) {
    // Fallback reference if bone is parallel to Z
    const altRef: Vec3 = [0, 1, 0];
    const d2 = dotVec3(altRef, x);
    z = [altRef[0] - d2 * x[0], altRef[1] - d2 * x[1], altRef[2] - d2 * x[2]];
  }
  return {
    localAxisX: x,
    localAxisZ: normalizeVec3(z, [0, 0, 1]),
  };
}

/**
 * Determines which BoneMappingEntry items should actually be emitted into the PMX skeleton.
 * Finger bones are omitted unless they were detected from the VRM or explicitly requested (`forceCreate`).
 */
export function selectBonesForPMXSkeleton(
  mappings: BoneMappingEntry[],
): BoneMappingEntry[] {
  const result: BoneMappingEntry[] = [];
  for (const m of mappings) {
    if (m.isFinger) {
      if (m.status !== 'missing' || m.forceCreate) {
        result.push(m);
      }
      continue;
    }
    if (m.isControlBone || m.required) {
      result.push(m);
      continue;
    }
    // Non-required optional bones (upperChest, shoulders, toes, eyes, jaw)
    if (m.status !== 'missing' || m.forceCreate) {
      result.push(m);
    }
  }
  return result;
}

/**
 * Builds the complete PMX bone array with valid parent ordering, IK settings,
 * local rotation inheritance for eyes, and reconnected auxiliary hair/accessory bones.
 */
export function buildPMXSkeleton(
  mappings: BoneMappingEntry[],
  auxiliaryBones: AuxiliaryBoneInfo[],
): BuiltPMXSkeleton {
  const activeMappings = selectBonesForPMXSkeleton(mappings);
  const activeById = new Map(activeMappings.map((m) => [m.id, m]));

  // Resolve nearest active parent if an optional parent (like upper_body_3 or left_shoulder) was skipped
  const resolveParentId = (entry: BoneMappingEntry): string | null => {
    let curr: string | null = entry.parentId;
    const guard = new Set<string>();
    while (curr) {
      if (guard.has(curr)) return null;
      guard.add(curr);
      if (activeById.has(curr)) return curr;
      const originalDef = mappings.find((m) => m.id === curr);
      curr = originalDef?.parentId ?? null;
    }
    return null;
  };

  // Topological sort so parents always precede children (important for MMD transform order)
  const orderedMappings: BoneMappingEntry[] = [];
  const visited = new Set<string>();
  const visit = (entry: BoneMappingEntry) => {
    if (visited.has(entry.id)) return;
    visited.add(entry.id);
    const pId = resolveParentId(entry);
    if (pId && activeById.has(pId)) {
      visit(activeById.get(pId)!);
    }
    orderedMappings.push(entry);
  };
  for (const m of activeMappings) {
    visit(m);
  }

  const bones: PMXBoneData[] = [];
  const idToBoneIndex = new Map<string, number>();
  const pmxNameToBoneIndex = new Map<string, number>();
  const vrmNodeNameToBoneIndex = new Map<string, number>();

  // First pass: allocate indices
  orderedMappings.forEach((m, idx) => {
    idToBoneIndex.set(m.id, idx);
    pmxNameToBoneIndex.set(m.pmxName, idx);
    if (m.sourceNodeName) {
      // Wait: waist and lower_body might both share hips in some models;
      // prefer lower_body for hips skinning in MMD unless waist is specifically weighted.
      if (!vrmNodeNameToBoneIndex.has(m.sourceNodeName) || m.id === 'lower_body') {
        vrmNodeNameToBoneIndex.set(m.sourceNodeName, idx);
      }
    }
  });

  // Allocate auxiliary hair/clothing bones after core skeleton
  const orderedAux: AuxiliaryBoneInfo[] = [];
  const auxVisited = new Set<string>();
  const auxByName = new Map(auxiliaryBones.map((a) => [a.name, a]));
  const visitAux = (aux: AuxiliaryBoneInfo) => {
    if (auxVisited.has(aux.id)) return;
    auxVisited.add(aux.id);
    if (aux.parentSourceName && auxByName.has(aux.parentSourceName)) {
      visitAux(auxByName.get(aux.parentSourceName)!);
    }
    orderedAux.push(aux);
  };
  for (const a of auxiliaryBones) visitAux(a);

  const usedNames = new Set(orderedMappings.map((m) => m.pmxName));
  orderedAux.forEach((aux) => {
    let uniqueName = aux.pmxName || aux.name;
    let suffix = 2;
    while (usedNames.has(uniqueName)) {
      uniqueName = `${aux.pmxName || aux.name}_${suffix++}`;
    }
    usedNames.add(uniqueName);
    const idx = orderedMappings.length + orderedAux.indexOf(aux);
    idToBoneIndex.set(aux.id, idx);
    pmxNameToBoneIndex.set(uniqueName, idx);
    vrmNodeNameToBoneIndex.set(aux.name, idx);
    aux.pmxName = uniqueName;
  });

  // Helper to resolve tail target index
  const getTailBoneIndex = (id: string): number => {
    const def = orderedMappings.find((m) => m.id === id);
    if (!def) return -1;
    // Standard tail targets
    const tailMap: Record<string, string[]> = {
      all_parent: ['center'],
      center: ['groove', 'waist'],
      groove: ['waist'],
      waist: ['upper_body'],
      upper_body: ['upper_body_2', 'upper_body_3', 'neck'],
      upper_body_2: ['upper_body_3', 'neck'],
      upper_body_3: ['neck'],
      neck: ['head'],
      left_shoulder: ['left_arm'],
      left_arm: ['left_elbow'],
      left_elbow: ['left_wrist'],
      right_shoulder: ['right_arm'],
      right_arm: ['right_elbow'],
      right_elbow: ['right_wrist'],
      left_leg: ['left_knee'],
      left_knee: ['left_ankle'],
      left_ankle: ['left_toe'],
      right_leg: ['right_knee'],
      right_knee: ['right_ankle'],
      right_ankle: ['right_toe'],
      left_thumb_0: ['left_thumb_1'],
      left_thumb_1: ['left_thumb_2'],
      left_index_1: ['left_index_2'],
      left_index_2: ['left_index_3'],
      left_middle_1: ['left_middle_2'],
      left_middle_2: ['left_middle_3'],
      left_ring_1: ['left_ring_2'],
      left_ring_2: ['left_ring_3'],
      left_little_1: ['left_little_2'],
      left_little_2: ['left_little_3'],
      right_thumb_0: ['right_thumb_1'],
      right_thumb_1: ['right_thumb_2'],
      right_index_1: ['right_index_2'],
      right_index_2: ['right_index_3'],
      right_middle_1: ['right_middle_2'],
      right_middle_2: ['right_middle_3'],
      right_ring_1: ['right_ring_2'],
      right_ring_2: ['right_ring_3'],
      right_little_1: ['right_little_2'],
      right_little_2: ['right_little_3'],
    };
    const candidates = tailMap[id];
    if (!candidates) return -1;
    for (const cand of candidates) {
      const targetIdx = idToBoneIndex.get(cand);
      if (targetIdx !== undefined) return targetIdx;
    }
    return -1;
  };

  // Fast position lookup in PMX space for local axis computation
  const pmxPosById = new Map<string, Vec3>();
  for (const m of orderedMappings) {
    pmxPosById.set(m.id, threePosToPmxPos(m.position));
  }

  // Second pass: create PMXBoneData for core mappings
  for (const m of orderedMappings) {
    const parentId = resolveParentId(m);
    const parentIndex = parentId ? (idToBoneIndex.get(parentId) ?? -1) : -1;
    const pmxPos = pmxPosById.get(m.id) ?? threePosToPmxPos(m.position);
    const tailBoneIndex = getTailBoneIndex(m.id);

    let flags = PMX_BONE_FLAG_ROTATABLE | PMX_BONE_FLAG_VISIBLE | PMX_BONE_FLAG_ENABLED;
    if (
      m.id === 'all_parent' ||
      m.id === 'center' ||
      m.id === 'groove' ||
      m.id === 'waist' ||
      m.isIKControl
    ) {
      flags |= PMX_BONE_FLAG_TRANSLATABLE;
    }

    if (tailBoneIndex >= 0) {
      flags |= PMX_BONE_FLAG_TAIL_INDEX;
    }

    let tailOffset: Vec3 = [0, 1.0, 0];
    if (m.id === 'lower_body') tailOffset = [0, -1.2, 0];
    else if (m.id === 'head') tailOffset = [0, 1.8, 0];
    else if (m.id === 'both_eyes' || m.id === 'left_eye' || m.id === 'right_eye') {
      tailOffset = [0, 0, -1.0];
    } else if (m.id === 'left_wrist') {
      const elb = pmxPosById.get('left_elbow');
      if (elb) {
        const dir = normalizeVec3([pmxPos[0] - elb[0], pmxPos[1] - elb[1], pmxPos[2] - elb[2]], [1, 0, 0]);
        tailOffset = [dir[0] * 1.0, dir[1] * 1.0, dir[2] * 1.0];
      } else {
        tailOffset = [1.0, 0, 0];
      }
    } else if (m.id === 'right_wrist') {
      const elb = pmxPosById.get('right_elbow');
      if (elb) {
        const dir = normalizeVec3([pmxPos[0] - elb[0], pmxPos[1] - elb[1], pmxPos[2] - elb[2]], [-1, 0, 0]);
        tailOffset = [dir[0] * 1.0, dir[1] * 1.0, dir[2] * 1.0];
      } else {
        tailOffset = [-1.0, 0, 0];
      }
    } else if (m.id === 'left_toe' || m.id === 'right_toe') tailOffset = [0, 0, -0.8];
    else if (m.isIKControl) tailOffset = [0, 0, 1.2];
    else if (m.isFinger) {
      tailOffset = [m.side === 'left' ? 0.35 : -0.35, 0, 0];
    }

    const bone: PMXBoneData = {
      name: m.pmxName,
      nameEn: m.pmxNameEn,
      position: pmxPos,
      parentIndex,
      transformLevel: 0,
      flags,
      tailOffset,
      tailBoneIndex,
    };

    // Set MMD Local Axis (0x0800) for arm chains & fingers so twist/elbow rotations stay aligned to bone direction
    if (m.category === 'arm' || m.category === 'finger') {
      let targetPos: Vec3 | null = null;
      if (tailBoneIndex >= 0 && tailBoneIndex < orderedMappings.length) {
        targetPos = pmxPosById.get(orderedMappings[tailBoneIndex].id) ?? null;
      } else {
        targetPos = [
          pmxPos[0] + tailOffset[0],
          pmxPos[1] + tailOffset[1],
          pmxPos[2] + tailOffset[2],
        ];
      }
      if (targetPos) {
        const axes = computeOrthonormalLocalAxis(pmxPos, targetPos, [0, 0, 1]);
        bone.flags |= PMX_BONE_FLAG_LOCAL_AXIS;
        bone.localAxisX = axes.localAxisX;
        bone.localAxisZ = axes.localAxisZ;
      }
    }

    // Inherit rotation for left/right eye from 両目
    if ((m.id === 'left_eye' || m.id === 'right_eye') && idToBoneIndex.has('both_eyes')) {
      bone.flags |= PMX_BONE_FLAG_INHERIT_ROT;
      bone.inheritParentIndex = idToBoneIndex.get('both_eyes')!;
      bone.inheritWeight = 1.0;
    }

    // Configure IK for leg and toe IK control bones
    if (m.id === 'left_leg_ik' && idToBoneIndex.has('left_ankle') && idToBoneIndex.has('left_knee') && idToBoneIndex.has('left_leg')) {
      bone.flags |= PMX_BONE_FLAG_IK;
      bone.ikTargetIndex = idToBoneIndex.get('left_ankle')!;
      bone.ikLoops = 40;
      bone.ikLimitAngle = 2.0; // ~114.6 deg per iteration
      bone.ikLinks = [
        {
          boneIndex: idToBoneIndex.get('left_knee')!,
          hasLimit: true,
          minLimit: [-Math.PI, 0, 0],
          maxLimit: [-0.00872665, 0, 0], // -0.5 degrees to prevent hyperextension
        },
        {
          boneIndex: idToBoneIndex.get('left_leg')!,
          hasLimit: false,
          minLimit: [0, 0, 0],
          maxLimit: [0, 0, 0],
        },
      ];
    } else if (m.id === 'right_leg_ik' && idToBoneIndex.has('right_ankle') && idToBoneIndex.has('right_knee') && idToBoneIndex.has('right_leg')) {
      bone.flags |= PMX_BONE_FLAG_IK;
      bone.ikTargetIndex = idToBoneIndex.get('right_ankle')!;
      bone.ikLoops = 40;
      bone.ikLimitAngle = 2.0;
      bone.ikLinks = [
        {
          boneIndex: idToBoneIndex.get('right_knee')!,
          hasLimit: true,
          minLimit: [-Math.PI, 0, 0],
          maxLimit: [-0.00872665, 0, 0],
        },
        {
          boneIndex: idToBoneIndex.get('right_leg')!,
          hasLimit: false,
          minLimit: [0, 0, 0],
          maxLimit: [0, 0, 0],
        },
      ];
    } else if (m.id === 'left_toe_ik' && idToBoneIndex.has('left_toe') && idToBoneIndex.has('left_ankle')) {
      bone.flags |= PMX_BONE_FLAG_IK;
      bone.ikTargetIndex = idToBoneIndex.get('left_toe')!;
      bone.ikLoops = 3;
      bone.ikLimitAngle = 4.0;
      bone.ikLinks = [
        {
          boneIndex: idToBoneIndex.get('left_ankle')!,
          hasLimit: false,
          minLimit: [0, 0, 0],
          maxLimit: [0, 0, 0],
        },
      ];
    } else if (m.id === 'right_toe_ik' && idToBoneIndex.has('right_toe') && idToBoneIndex.has('right_ankle')) {
      bone.flags |= PMX_BONE_FLAG_IK;
      bone.ikTargetIndex = idToBoneIndex.get('right_toe')!;
      bone.ikLoops = 3;
      bone.ikLimitAngle = 4.0;
      bone.ikLinks = [
        {
          boneIndex: idToBoneIndex.get('right_ankle')!,
          hasLimit: false,
          minLimit: [0, 0, 0],
          maxLimit: [0, 0, 0],
        },
      ];
    }

    bones.push(bone);
  }

  // Third pass: add auxiliary hair & accessory bones
  for (const aux of orderedAux) {
    let parentIndex = idToBoneIndex.get(aux.parentPmxId) ?? -1;
    if (aux.parentSourceName && vrmNodeNameToBoneIndex.has(aux.parentSourceName)) {
      parentIndex = vrmNodeNameToBoneIndex.get(aux.parentSourceName)!;
    }
    if (parentIndex < 0) {
      parentIndex = idToBoneIndex.get('head') ?? idToBoneIndex.get('upper_body_2') ?? 0;
    }

    bones.push({
      name: aux.pmxName,
      nameEn: aux.name,
      position: threePosToPmxPos(aux.position),
      parentIndex,
      transformLevel: 0,
      flags: PMX_BONE_FLAG_ROTATABLE | PMX_BONE_FLAG_VISIBLE | PMX_BONE_FLAG_ENABLED,
      tailOffset: [0, -0.8, 0],
      tailBoneIndex: -1,
    });
  }

  return {
    bones,
    idToBoneIndex,
    pmxNameToBoneIndex,
    vrmNodeNameToBoneIndex,
    includedMappings: orderedMappings,
  };
}

/**
 * Generates standard MMD Display Frames (Root, 表情, Body, Arms, Legs, Fingers, Aux)
 */
export function buildPMXDisplayFrames(
  skeleton: BuiltPMXSkeleton,
  morphs: PMXMorphData[],
  auxiliaryBones: AuxiliaryBoneInfo[],
): PMXDisplayFrame[] {
  const frames: PMXDisplayFrame[] = [];

  // 1. Special Root frame (contains 全ての親)
  const rootIdx = skeleton.idToBoneIndex.get('all_parent') ?? 0;
  frames.push({
    name: 'Root',
    nameEn: 'Root',
    isSpecial: true,
    items: [{ isMorph: false, index: rootIdx }],
  });

  // 2. Special Expression frame (表情)
  frames.push({
    name: '表情',
    nameEn: 'Exp',
    isSpecial: true,
    items: morphs.map((_, i) => ({ isMorph: true, index: i })),
  });

  const collectGroup = (
    name: string,
    nameEn: string,
    predicate: (m: BoneMappingEntry) => boolean,
  ) => {
    const items = skeleton.includedMappings
      .filter(predicate)
      .map((m) => ({
        isMorph: false,
        index: skeleton.idToBoneIndex.get(m.id)!,
      }))
      .filter((item) => item.index !== undefined && item.index !== rootIdx);
    if (items.length > 0) {
      frames.push({ name, nameEn, isSpecial: false, items });
    }
  };

  collectGroup(
    'センター・体',
    'Body',
    (m) => m.category === 'control' && !m.isIKControl || m.category === 'torso' || m.category === 'head',
  );
  collectGroup('腕', 'Arms', (m) => m.category === 'arm');
  collectGroup('足・IK', 'Legs', (m) => m.category === 'leg' || m.isIKControl);
  collectGroup('指', 'Fingers', (m) => m.category === 'finger');

  if (auxiliaryBones.length > 0) {
    const auxItems = auxiliaryBones
      .map((a) => ({
        isMorph: false,
        index: skeleton.idToBoneIndex.get(a.id) ?? -1,
      }))
      .filter((item) => item.index >= 0);
    if (auxItems.length > 0) {
      frames.push({
        name: '髪・装飾',
        nameEn: 'Hair & Accessories',
        isSpecial: false,
        items: auxItems,
      });
    }
  }

  return frames;
}
