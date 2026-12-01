import * as THREE from 'three';
import type {
  AuxiliaryBoneInfo,
  BoneMappingEntry,
  RestPoseDiagnostics,
  Vec3,
} from '../types/vrm2pmx';
import type { SourceMeshTransferInput } from './SkinWeightTransfer';

export interface RestPoseCorrectionOptions {
  enabled: boolean;
  targetArmDropDeg: number; // e.g., 35 degrees below horizontal (MMD A-Pose)
  enforceSymmetry: boolean;
  alignKneeHint: boolean;
}

export const DEFAULT_REST_POSE_OPTIONS: RestPoseCorrectionOptions = {
  enabled: true,
  targetArmDropDeg: 35,
  enforceSymmetry: true,
  alignKneeHint: true,
};

function getPos(map: Map<string, BoneMappingEntry>, id: string): THREE.Vector3 | null {
  const m = map.get(id);
  if (!m) return null;
  return new THREE.Vector3(m.position[0], m.position[1], m.position[2]);
}

function measureArmDropDeg(
  shoulder: THREE.Vector3 | null,
  elbow: THREE.Vector3 | null,
): number {
  if (!shoulder || !elbow) return 0;
  const d = elbow.clone().sub(shoulder);
  const horiz = Math.hypot(d.x, d.z);
  if (horiz < 1e-5 && Math.abs(d.y) < 1e-5) return 0;
  // Positive = arm angled downward from horizontal
  return (Math.atan2(-d.y, Math.max(horiz, 1e-5)) * 180) / Math.PI;
}

/**
 * Inspects a skeleton's current rest pose (in normalized Three.js world space, +Z front, +X char left).
 */
export function analyzeRestPose(
  mappings: BoneMappingEntry[],
  appliedArmDropDeg = 0,
  hasCorrection = false,
): RestPoseDiagnostics {
  const byId = new Map(mappings.map((m) => [m.id, m]));
  const lArm = getPos(byId, 'left_arm');
  const lElbow = getPos(byId, 'left_elbow');
  const rArm = getPos(byId, 'right_arm');
  const rElbow = getPos(byId, 'right_elbow');
  const waist = getPos(byId, 'waist');
  const neck = getPos(byId, 'neck');

  const leftArmAngleDeg = Number(measureArmDropDeg(lArm, lElbow).toFixed(1));
  const rightArmAngleDeg = Number(measureArmDropDeg(rArm, rElbow).toFixed(1));
  const armSymmetryDiffDeg = Number(
    Math.abs(leftArmAngleDeg - rightArmAngleDeg).toFixed(1),
  );

  let spineTiltDeg = 0;
  if (waist && neck) {
    const d = neck.clone().sub(waist);
    spineTiltDeg = Number(
      ((Math.atan2(Math.abs(d.x), Math.max(d.y, 1e-4)) * 180) / Math.PI).toFixed(1),
    );
  }

  const avgArm = (leftArmAngleDeg + rightArmAngleDeg) * 0.5;
  const isTPose = avgArm < 14;
  const isAsymmetric = armSymmetryDiffDeg > 4.0;

  let summaryArabic = 'وضعية A-Pose متوازنة ومناسبة لـ MMD.';
  if (isTPose) {
    summaryArabic =
      'الشخصية في وضعية T-Pose أفقية — يُنصح بتفعيل تصحيح A-Pose لثني المرفقين والأكتاف بشكل طبيعي في MMD.';
  } else if (isAsymmetric) {
    summaryArabic =
      'تم رصد عدم تماثل بين الذراعين في وضعية الراحة — سيتم موازنتهما تلقائياً.';
  }

  return {
    leftArmAngleDeg,
    rightArmAngleDeg,
    armSymmetryDiffDeg,
    spineTiltDeg,
    isTPose,
    isAsymmetric,
    appliedArmDropDeg,
    hasRestPoseCorrection: hasCorrection,
    summaryArabic,
  };
}

function buildChainDeltaMatrix(
  pivot: THREE.Vector3,
  fromDir: THREE.Vector3,
  toDir: THREE.Vector3,
): THREE.Matrix4 {
  const f = fromDir.clone().normalize();
  const t = toDir.clone().normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(f, t);
  const toOrigin = new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z);
  const rot = new THREE.Matrix4().makeRotationFromQuaternion(q);
  const back = new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z);
  return back.multiply(rot).multiply(toOrigin);
}

/**
 * Applies controlled rest-pose correction (e.g. T-Pose -> natural symmetric A-Pose,
 * forearm alignment, and subtle forward knee hint) and bakes the exact deformation
 * into all mesh vertex positions, normals, bone positions, and auxiliary bones.
 *
 * Always run from the immutable raw bind-pose snapshot so repeated adjustments never drift.
 */
export function applyRestPoseCorrection(
  rawMappings: BoneMappingEntry[],
  rawAuxBones: AuxiliaryBoneInfo[],
  rawMeshes: SourceMeshTransferInput[],
  nodeParentMap: Map<string, string | null>,
  options: RestPoseCorrectionOptions,
): {
  mappings: BoneMappingEntry[];
  auxiliaryBones: AuxiliaryBoneInfo[];
  meshes: SourceMeshTransferInput[];
  diagnostics: RestPoseDiagnostics;
} {
  const cloneMappings = (): BoneMappingEntry[] =>
    rawMappings.map((m) => ({
      ...m,
      position: [...m.position] as Vec3,
      originalPosition: [...m.originalPosition] as Vec3,
    }));

  const cloneAux = (): AuxiliaryBoneInfo[] =>
    rawAuxBones.map((a) => ({
      ...a,
      position: [...a.position] as Vec3,
    }));

  if (!options.enabled) {
    const mappings = cloneMappings();
    return {
      mappings,
      auxiliaryBones: cloneAux(),
      meshes: rawMeshes,
      diagnostics: analyzeRestPose(mappings, 0, false),
    };
  }

  const byId = new Map(rawMappings.map((m) => [m.id, m]));
  const dropRad = THREE.MathUtils.degToRad(
    THREE.MathUtils.clamp(options.targetArmDropDeg, 0, 50),
  );

  // Per PMX bone id corrective world delta matrix
  const deltaByBoneId = new Map<string, THREE.Matrix4>();

  // 1. Left Arm Chain (upperArm -> elbow -> wrist -> fingers)
  const lArmPos = getPos(byId, 'left_arm');
  const lElbowPos = getPos(byId, 'left_elbow');
  const lWristPos = getPos(byId, 'left_wrist');

  if (lArmPos && lElbowPos) {
    const curUpperDir = lElbowPos.clone().sub(lArmPos);
    if (curUpperDir.lengthSq() > 1e-8) {
      curUpperDir.normalize();
      // Target direction: lowered by dropRad in XY plane (with tiny natural 2 deg forward Z angle)
      const targetUpperDir = new THREE.Vector3(
        Math.cos(dropRad),
        -Math.sin(dropRad),
        0.02,
      ).normalize();

      const upperMat = buildChainDeltaMatrix(lArmPos, curUpperDir, targetUpperDir);
      deltaByBoneId.set('left_arm', upperMat);
      deltaByBoneId.set('left_elbow', upperMat.clone());

      // Align forearm + wrist + fingers cleanly along target arm line (with slight 2.5 deg natural forward bend)
      let forearmMat = upperMat.clone();
      if (lWristPos) {
        const rotatedElbow = lElbowPos.clone().applyMatrix4(upperMat);
        const rotatedWrist = lWristPos.clone().applyMatrix4(upperMat);
        const curForeDir = rotatedWrist.sub(rotatedElbow);
        if (curForeDir.lengthSq() > 1e-8) {
          curForeDir.normalize();
          const targetForeDir = new THREE.Vector3(
            Math.cos(dropRad),
            -Math.sin(dropRad),
            0.055,
          ).normalize();
          const alignFore = buildChainDeltaMatrix(
            rotatedElbow,
            curForeDir,
            targetForeDir,
          );
          forearmMat = alignFore.multiply(upperMat);
        }
      }
      deltaByBoneId.set('left_elbow', forearmMat);
      deltaByBoneId.set('left_wrist', forearmMat.clone());
      for (const m of rawMappings) {
        if (m.isFinger && m.side === 'left') {
          deltaByBoneId.set(m.id, forearmMat.clone());
        }
      }
    }
  }

  // 2. Right Arm Chain (symmetric)
  const rArmPos = getPos(byId, 'right_arm');
  const rElbowPos = getPos(byId, 'right_elbow');
  const rWristPos = getPos(byId, 'right_wrist');

  if (rArmPos && rElbowPos) {
    const curUpperDir = rElbowPos.clone().sub(rArmPos);
    if (curUpperDir.lengthSq() > 1e-8) {
      curUpperDir.normalize();
      const targetUpperDir = new THREE.Vector3(
        -Math.cos(dropRad),
        -Math.sin(dropRad),
        0.02,
      ).normalize();

      const upperMat = buildChainDeltaMatrix(rArmPos, curUpperDir, targetUpperDir);
      deltaByBoneId.set('right_arm', upperMat);
      deltaByBoneId.set('right_elbow', upperMat.clone());

      let forearmMat = upperMat.clone();
      if (rWristPos) {
        const rotatedElbow = rElbowPos.clone().applyMatrix4(upperMat);
        const rotatedWrist = rWristPos.clone().applyMatrix4(upperMat);
        const curForeDir = rotatedWrist.sub(rotatedElbow);
        if (curForeDir.lengthSq() > 1e-8) {
          curForeDir.normalize();
          const targetForeDir = new THREE.Vector3(
            -Math.cos(dropRad),
            -Math.sin(dropRad),
            0.055,
          ).normalize();
          const alignFore = buildChainDeltaMatrix(
            rotatedElbow,
            curForeDir,
            targetForeDir,
          );
          forearmMat = alignFore.multiply(upperMat);
        }
      }
      deltaByBoneId.set('right_elbow', forearmMat);
      deltaByBoneId.set('right_wrist', forearmMat.clone());
      for (const m of rawMappings) {
        if (m.isFinger && m.side === 'right') {
          deltaByBoneId.set(m.id, forearmMat.clone());
        }
      }
    }
  }

  // 3. Subtle forward knee hint if legs are dead-straight (prevents MMD CCD IK singularity)
  if (options.alignKneeHint) {
    for (const side of ['left', 'right'] as const) {
      const hip = getPos(byId, `${side}_leg`);
      const knee = getPos(byId, `${side}_knee`);
      const ankle = getPos(byId, `${side}_ankle`);
      if (hip && knee && ankle) {
        const midZ = (hip.z + ankle.z) * 0.5;
        if (knee.z - midZ < 0.004) {
          // Rotate thigh slightly forward (+Z) around hip, and shin back so ankle stays planted
          const hintZ = 0.008;
          const thighLen = Math.max(0.1, hip.y - knee.y);
          const angle = Math.atan2(hintZ, thighLen);
          const qThigh = new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(1, 0, 0),
            -angle,
          );
          const thighMat = new THREE.Matrix4()
            .makeTranslation(hip.x, hip.y, hip.z)
            .multiply(new THREE.Matrix4().makeRotationFromQuaternion(qThigh))
            .multiply(new THREE.Matrix4().makeTranslation(-hip.x, -hip.y, -hip.z));

          const shiftedKnee = knee.clone().applyMatrix4(thighMat);
          const curShinDir = ankle
            .clone()
            .applyMatrix4(thighMat)
            .sub(shiftedKnee)
            .normalize();
          const desiredShinDir = ankle.clone().sub(shiftedKnee).normalize();
          const shinAlign = buildChainDeltaMatrix(
            shiftedKnee,
            curShinDir,
            desiredShinDir,
          );
          const shinMat = shinAlign.multiply(thighMat);

          deltaByBoneId.set(`${side}_leg`, thighMat);
          deltaByBoneId.set(`${side}_knee`, shinMat);
        }
      }
    }
  }

  // If no actual delta matrices were produced, return clean clone
  if (deltaByBoneId.size === 0) {
    const mappings = cloneMappings();
    return {
      mappings,
      auxiliaryBones: cloneAux(),
      meshes: rawMeshes,
      diagnostics: analyzeRestPose(mappings, options.targetArmDropDeg, false),
    };
  }

  // Map sourceNodeName -> delta matrix (walk up parent hierarchy if needed)
  const sourceNodeToDelta = new Map<string, THREE.Matrix4>();
  const sourceNodeToPmxId = new Map<string, string>();
  for (const m of rawMappings) {
    if (m.sourceNodeName) {
      if (!sourceNodeToPmxId.has(m.sourceNodeName) || m.id === 'lower_body') {
        sourceNodeToPmxId.set(m.sourceNodeName, m.id);
      }
    }
  }

  const resolveDeltaForSourceNode = (nodeName: string): THREE.Matrix4 | null => {
    if (sourceNodeToDelta.has(nodeName)) {
      return sourceNodeToDelta.get(nodeName)!;
    }
    let curr: string | null = nodeName;
    const guard = new Set<string>();
    while (curr) {
      if (guard.has(curr)) break;
      guard.add(curr);
      const pmxId = sourceNodeToPmxId.get(curr);
      if (pmxId && deltaByBoneId.has(pmxId)) {
        const mat = deltaByBoneId.get(pmxId)!;
        sourceNodeToDelta.set(nodeName, mat);
        return mat;
      }
      curr = nodeParentMap.get(curr) ?? null;
    }
    return null;
  };

  // Update BoneMappingEntry positions
  const nextMappings = cloneMappings();
  const vTmp = new THREE.Vector3();
  for (const m of nextMappings) {
    const mat = deltaByBoneId.get(m.id);
    if (mat) {
      vTmp.set(m.position[0], m.position[1], m.position[2]).applyMatrix4(mat);
      m.position = [vTmp.x, vTmp.y, vTmp.z];
      m.originalPosition = [vTmp.x, vTmp.y, vTmp.z];
    }
  }

  // Keep IK controls aligned with target ankle/toe positions
  const nextById = new Map(nextMappings.map((m) => [m.id, m]));
  for (const side of ['left', 'right'] as const) {
    const ankle = nextById.get(`${side}_ankle`);
    const legIk = nextById.get(`${side}_leg_ik`);
    if (ankle && legIk) {
      legIk.position = [...ankle.position] as Vec3;
      legIk.originalPosition = [...ankle.position] as Vec3;
    }
    const toe = nextById.get(`${side}_toe`);
    const toeIk = nextById.get(`${side}_toe_ik`);
    if (toe && toeIk) {
      toeIk.position = [...toe.position] as Vec3;
      toeIk.originalPosition = [...toe.position] as Vec3;
    }
  }

  // Update Auxiliary bone positions if parented under corrected arm/leg bones
  const nextAux = cloneAux();
  for (const aux of nextAux) {
    const mat =
      (aux.parentSourceName && resolveDeltaForSourceNode(aux.parentSourceName)) ||
      deltaByBoneId.get(aux.parentPmxId) ||
      null;
    if (mat) {
      vTmp.set(aux.position[0], aux.position[1], aux.position[2]).applyMatrix4(mat);
      aux.position = [vTmp.x, vTmp.y, vTmp.z];
    }
  }

  // Deform all mesh vertex positions & normals via Linear Blend Skinning (matching GPU skinning)
  const identityMat = new THREE.Matrix4();
  const nextMeshes: SourceMeshTransferInput[] = rawMeshes.map((mesh) => {
    const localBoneDeltas = mesh.boneNodeNames.map(
      (bName) => resolveDeltaForSourceNode(bName) ?? identityMat,
    );
    const hasAnyNonIdentity = localBoneDeltas.some((m) => m !== identityMat);
    if (!hasAnyNonIdentity) {
      return mesh;
    }

    const vertCount = Math.floor(mesh.positions.length / 3);
    const outPositions = new Float32Array(mesh.positions.length);
    const outNormals = new Float32Array(mesh.normals.length);

    for (let v = 0; v < vertCount; v++) {
      const px = mesh.positions[v * 3];
      const py = mesh.positions[v * 3 + 1];
      const pz = mesh.positions[v * 3 + 2];

      const nx = mesh.normals[v * 3] ?? 0;
      const ny = mesh.normals[v * 3 + 1] ?? 1;
      const nz = mesh.normals[v * 3 + 2] ?? 0;

      // Accumulate weighted matrix elements M = sum(w_k * M_k)
      let m00 = 0, m01 = 0, m02 = 0, m03 = 0;
      let m10 = 0, m11 = 0, m12 = 0, m13 = 0;
      let m20 = 0, m21 = 0, m22 = 0, m23 = 0;
      let wTotal = 0;

      for (let k = 0; k < 4; k++) {
        const w = mesh.skinWeights[v * 4 + k] ?? 0;
        if (w <= 1e-6) continue;
        const bIdx = Math.round(mesh.skinIndices[v * 4 + k] ?? 0);
        const mat =
          bIdx >= 0 && bIdx < localBoneDeltas.length
            ? localBoneDeltas[bIdx]
            : identityMat;
        const e = mat.elements; // column-major
        m00 += w * e[0];  m01 += w * e[4];  m02 += w * e[8];  m03 += w * e[12];
        m10 += w * e[1];  m11 += w * e[5];  m12 += w * e[9];  m13 += w * e[13];
        m20 += w * e[2];  m21 += w * e[6];  m22 += w * e[10]; m23 += w * e[14];
        wTotal += w;
      }

      if (wTotal <= 1e-6) {
        outPositions[v * 3] = px;
        outPositions[v * 3 + 1] = py;
        outPositions[v * 3 + 2] = pz;
        outNormals[v * 3] = nx;
        outNormals[v * 3 + 1] = ny;
        outNormals[v * 3 + 2] = nz;
        continue;
      }

      if (Math.abs(wTotal - 1.0) > 1e-4) {
        const inv = 1.0 / wTotal;
        m00 *= inv; m01 *= inv; m02 *= inv; m03 *= inv;
        m10 *= inv; m11 *= inv; m12 *= inv; m13 *= inv;
        m20 *= inv; m21 *= inv; m22 *= inv; m23 *= inv;
      }

      outPositions[v * 3] = m00 * px + m01 * py + m02 * pz + m03;
      outPositions[v * 3 + 1] = m10 * px + m11 * py + m12 * pz + m13;
      outPositions[v * 3 + 2] = m20 * px + m21 * py + m22 * pz + m23;

      const rnx = m00 * nx + m01 * ny + m02 * nz;
      const rny = m10 * nx + m11 * ny + m12 * nz;
      const rnz = m20 * nx + m21 * ny + m22 * nz;
      const nLen = Math.hypot(rnx, rny, rnz);
      if (nLen > 1e-6) {
        outNormals[v * 3] = rnx / nLen;
        outNormals[v * 3 + 1] = rny / nLen;
        outNormals[v * 3 + 2] = rnz / nLen;
      } else {
        outNormals[v * 3] = 0;
        outNormals[v * 3 + 1] = 1;
        outNormals[v * 3 + 2] = 0;
      }
    }

    return {
      ...mesh,
      positions: outPositions,
      normals: outNormals,
    };
  });

  return {
    mappings: nextMappings,
    auxiliaryBones: nextAux,
    meshes: nextMeshes,
    diagnostics: analyzeRestPose(nextMappings, options.targetArmDropDeg, true),
  };
}
