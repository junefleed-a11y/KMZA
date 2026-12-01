import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type {
  PMXMorphData,
  PMXVertexMorphOffset,
  VRMExpressionSummary,
} from '../types/vrm2pmx';
import { EXPRESSION_TO_PMX_MORPH } from './BoneMappingDatabase';
import { threeDirToPmxDir, PMX_SCALE } from './PMXSkeletonBuilder';

export interface ExtractedMeshMorphContext {
  mesh: THREE.Mesh;
  baseVertexOffset: number;
}

export interface MorphConversionResult {
  morphs: PMXMorphData[];
  summaries: VRMExpressionSummary[];
}

/**
 * Converts VRM expressions and mesh blendShapes (morphAttributes.position) into PMX vertex morphs.
 * Never creates empty morphs: expressions without non-zero vertex deltas are omitted from PMX
 * and reported honestly in the summary.
 */
export function convertVRMMorphs(
  vrm: VRM,
  meshContexts: ExtractedMeshMorphContext[],
): MorphConversionResult {
  const morphs: PMXMorphData[] = [];
  const summaries: VRMExpressionSummary[] = [];
  const usedNames = new Set<string>();

  const expressionManager = vrm.expressionManager;

  // Map mesh uuid -> baseVertexOffset for fast lookup
  const meshOffsetByUuid = new Map<string, number>();
  for (const ctx of meshContexts) {
    meshOffsetByUuid.set(ctx.mesh.uuid, ctx.baseVertexOffset);
  }

  // Track morph target indices & names already consumed by VRM expressions
  const consumedMorphKeys = new Set<string>();
  const seenExprNames = new Set<string>();

  const buildOffsetsFromBindings = (
    bindings: Array<{ mesh: THREE.Mesh; index: number; weight: number }>,
  ): PMXVertexMorphOffset[] => {
    const accum = new Map<number, [number, number, number]>();

    for (const b of bindings) {
      const baseOffset = meshOffsetByUuid.get(b.mesh.uuid);
      if (baseOffset === undefined) continue;
      const posMorphs = b.mesh.geometry.morphAttributes?.position;
      if (!posMorphs || !posMorphs[b.index]) continue;

      const attr = posMorphs[b.index];
      const worldMat = b.mesh.matrixWorld;
      const rotMat = new THREE.Matrix3().getNormalMatrix(worldMat);
      const scaleVec = new THREE.Vector3();
      b.mesh.getWorldScale(scaleVec);
      const tmp = new THREE.Vector3();

      for (let v = 0; v < attr.count; v++) {
        const dx = attr.getX(v);
        const dy = attr.getY(v);
        const dz = attr.getZ(v);
        if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6 && Math.abs(dz) < 1e-6) {
          continue;
        }
        tmp.set(dx * scaleVec.x, dy * scaleVec.y, dz * scaleVec.z).applyMatrix3(rotMat);
        // Scale by expression weight & PMX scale + Z flip for left-handed MMD
        const pmxDelta = threeDirToPmxDir([
          tmp.x * b.weight * PMX_SCALE,
          tmp.y * b.weight * PMX_SCALE,
          tmp.z * b.weight * PMX_SCALE,
        ]);

        const globalVertIdx = baseOffset + v;
        const prev = accum.get(globalVertIdx);
        if (prev) {
          prev[0] += pmxDelta[0];
          prev[1] += pmxDelta[1];
          prev[2] += pmxDelta[2];
        } else {
          accum.set(globalVertIdx, [pmxDelta[0], pmxDelta[1], pmxDelta[2]]);
        }
      }
    }

    const offsets: PMXVertexMorphOffset[] = [];
    for (const [vertexIndex, offset] of accum.entries()) {
      if (
        Math.abs(offset[0]) > 1e-5 ||
        Math.abs(offset[1]) > 1e-5 ||
        Math.abs(offset[2]) > 1e-5
      ) {
        offsets.push({ vertexIndex, offset });
      }
    }
    return offsets;
  };

  if (expressionManager && expressionManager.expressions.length > 0) {
    for (const expr of expressionManager.expressions) {
      const mapping = EXPRESSION_TO_PMX_MORPH[expr.expressionName] ??
        EXPRESSION_TO_PMX_MORPH[expr.expressionName.toLowerCase()] ?? {
          pmxName: expr.expressionName,
          arabicLabel: expr.expressionName,
          panel: 4,
        };

      const bindings: Array<{ mesh: THREE.Mesh; index: number; weight: number }> = [];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rawBinds = (expr as any).binds ?? [];
      for (const bind of rawBinds) {
        if (bind.primitives && typeof bind.index === 'number') {
          for (const prim of bind.primitives) {
            if (prim && (prim as THREE.Mesh).isMesh) {
              bindings.push({
                mesh: prim as THREE.Mesh,
                index: bind.index,
                weight: typeof bind.weight === 'number' ? bind.weight : 1.0,
              });
              consumedMorphKeys.add(`${prim.uuid}:${bind.index}`);
            }
          }
        }
      }

      const offsets = buildOffsetsFromBindings(bindings);
      const nonEmpty = offsets.length > 0;
      seenExprNames.add(expr.expressionName.toLowerCase());

      summaries.push({
        name: expr.expressionName,
        pmxName: mapping.pmxName,
        arabicLabel: mapping.arabicLabel,
        panel: mapping.panel,
        bindingCount: bindings.length,
        nonEmpty,
        deltaVertexCount: offsets.length,
      });

      if (!nonEmpty) continue;

      let uniquePmxName = mapping.pmxName;
      let suffix = 2;
      while (usedNames.has(uniquePmxName)) {
        uniquePmxName = `${mapping.pmxName}_${suffix++}`;
      }
      usedNames.add(uniquePmxName);

      morphs.push({
        name: uniquePmxName,
        nameEn: expr.expressionName,
        panel: mapping.panel,
        morphType: 1,
        offsets,
        sourceExpressionName: expr.expressionName,
      });
    }
  }

  // Also capture any raw mesh morph targets not explicitly bound by ExpressionManager
  for (const ctx of meshContexts) {
    const dict = ctx.mesh.morphTargetDictionary;
    const posMorphs = ctx.mesh.geometry.morphAttributes?.position;
    if (!dict || !posMorphs) continue;

    for (const [targetName, idx] of Object.entries(dict)) {
      if (
        consumedMorphKeys.has(`${ctx.mesh.uuid}:${idx}`) ||
        seenExprNames.has(targetName.toLowerCase())
      ) {
        continue;
      }
      const offsets = buildOffsetsFromBindings([
        { mesh: ctx.mesh, index: idx, weight: 1.0 },
      ]);
      if (offsets.length === 0) continue;

      const mapping = EXPRESSION_TO_PMX_MORPH[targetName] ??
        EXPRESSION_TO_PMX_MORPH[targetName.toLowerCase()] ?? {
          pmxName: targetName,
          arabicLabel: targetName,
          panel: 4,
        };

      let uniquePmxName = mapping.pmxName;
      let suffix = 2;
      while (usedNames.has(uniquePmxName)) {
        uniquePmxName = `${mapping.pmxName}_${suffix++}`;
      }
      usedNames.add(uniquePmxName);

      morphs.push({
        name: uniquePmxName,
        nameEn: targetName,
        panel: mapping.panel,
        morphType: 1,
        offsets,
        sourceExpressionName: targetName,
      });

      summaries.push({
        name: targetName,
        pmxName: uniquePmxName,
        arabicLabel: mapping.arabicLabel,
        panel: mapping.panel,
        bindingCount: 1,
        nonEmpty: true,
        deltaVertexCount: offsets.length,
      });
    }
  }

  return { morphs, summaries };
}
