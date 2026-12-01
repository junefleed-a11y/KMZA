import type {
  MeshTransferSummary,
  PMXBoneData,
  PMXVertexData,
  Vec3,
} from '../types/vrm2pmx';
import { threeDirToPmxDir, threePosToPmxPos } from './PMXSkeletonBuilder';

export interface SourceMeshTransferInput {
  name: string;
  positions: Float32Array; // World-space in normalized Three.js coords (meters, facing +Z)
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  skinIndices: Float32Array; // 4 per vertex
  skinWeights: Float32Array; // 4 per vertex
  boneNodeNames: string[]; // Mesh's skeleton bone names indexed by skinIndices
  materialSlices: Array<{
    start: number;
    count: number;
    materialIndex: number;
  }>;
}

export interface TransferredGeometryResult {
  vertices: PMXVertexData[];
  indicesByMaterial: Map<number, number[]>;
  summary: MeshTransferSummary;
  perMeshMappedSkinIndices: Float32Array[];
  perMeshMappedSkinWeights: Float32Array[];
}

// Pairs of PMX bone names eligible for SDEF spherical skinning (hinge joints)
const SDEF_ELIGIBLE_PAIRS = new Set<string>([
  '左腕|左ひじ',
  '左ひじ|左手首',
  '右腕|右ひじ',
  '右ひじ|右手首',
  '左足|左ひざ',
  '左ひざ|左足首',
  '右足|右ひざ',
  '右ひざ|右足首',
]);

function isSdefEligiblePair(nameA: string, nameB: string): boolean {
  return (
    SDEF_ELIGIBLE_PAIRS.has(`${nameA}|${nameB}`) ||
    SDEF_ELIGIBLE_PAIRS.has(`${nameB}|${nameA}`)
  );
}

/**
 * Resolves a source VRM bone name to the target PMX bone index by walking up the VRM node parent chain
 * until a mapped PMX bone is found. Falls back to `fallbackBoneIndex` (usually 下半身 or センター).
 */
export function resolveSourceBoneToPmxIndex(
  sourceBoneName: string,
  vrmNodeNameToBoneIndex: Map<string, number>,
  nodeParentMap: Map<string, string | null>,
  fallbackBoneIndex: number,
): number {
  let current: string | null = sourceBoneName;
  const visited = new Set<string>();
  while (current) {
    if (visited.has(current)) break;
    visited.add(current);
    const mapped = vrmNodeNameToBoneIndex.get(current);
    if (mapped !== undefined && mapped >= 0) {
      return mapped;
    }
    current = nodeParentMap.get(current) ?? null;
  }
  return fallbackBoneIndex;
}

/**
 * Transfers all vertex geometry & skinning data from the VRM meshes to the generated PMX skeleton.
 * Ensures:
 * - max 4 bone influences per vertex
 * - normalized weights summing to 1.0
 * - zero unweighted vertices
 * - proper BDEF1 / BDEF2 / BDEF4 / SDEF deformation classification
 * - left-handed MMD coordinate conversion + triangle winding reversal
 */
export function transferSkinWeightsAndGeometry(
  meshes: SourceMeshTransferInput[],
  pmxBones: PMXBoneData[],
  vrmNodeNameToBoneIndex: Map<string, number>,
  nodeParentMap: Map<string, string | null>,
  fallbackBoneIndex: number,
): TransferredGeometryResult {
  const vertices: PMXVertexData[] = [];
  const indicesByMaterial = new Map<number, number[]>();
  const perMeshMappedSkinIndices: Float32Array[] = [];
  const perMeshMappedSkinWeights: Float32Array[] = [];

  let bdef1Count = 0;
  let bdef2Count = 0;
  let bdef4Count = 0;
  let sdefCount = 0;
  let reassignedVertices = 0;
  let normalizedVertices = 0;
  let totalTriangles = 0;

  for (const mesh of meshes) {
    const baseVertexOffset = vertices.length;
    const vertCount = Math.floor(mesh.positions.length / 3);
    const mappedIndicesArr = new Float32Array(vertCount * 4);
    const mappedWeightsArr = new Float32Array(vertCount * 4);

    // Pre-resolve mesh's skeleton bone indices -> PMX bone indices
    const localBoneToPmx = mesh.boneNodeNames.map((bName) =>
      resolveSourceBoneToPmxIndex(
        bName,
        vrmNodeNameToBoneIndex,
        nodeParentMap,
        fallbackBoneIndex,
      ),
    );

    for (let v = 0; v < vertCount; v++) {
      const px = mesh.positions[v * 3];
      const py = mesh.positions[v * 3 + 1];
      const pz = mesh.positions[v * 3 + 2];
      const pmxPos = threePosToPmxPos([px, py, pz]);

      let nx = mesh.normals[v * 3] ?? 0;
      let ny = mesh.normals[v * 3 + 1] ?? 1;
      let nz = mesh.normals[v * 3 + 2] ?? 0;
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen > 1e-6) {
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;
      } else {
        nx = 0;
        ny = 1;
        nz = 0;
      }
      const pmxNormal = threeDirToPmxDir([nx, ny, nz]);

      const u = mesh.uvs[v * 2] ?? 0;
      const vCoord = mesh.uvs[v * 2 + 1] ?? 0;

      // Accumulate weights grouped by PMX bone index (merging bones mapped to the same PMX bone)
      const weightAccumulator = new Map<number, number>();
      let hadNonZeroRaw = false;

      for (let k = 0; k < 4; k++) {
        const rawIdx = Math.round(mesh.skinIndices[v * 4 + k] ?? 0);
        const rawW = mesh.skinWeights[v * 4 + k] ?? 0;
        if (rawW <= 1e-6) continue;
        hadNonZeroRaw = true;

        const pmxIdx =
          rawIdx >= 0 && rawIdx < localBoneToPmx.length
            ? localBoneToPmx[rawIdx]
            : fallbackBoneIndex;
        if (rawIdx >= localBoneToPmx.length) reassignedVertices++;
        weightAccumulator.set(pmxIdx, (weightAccumulator.get(pmxIdx) ?? 0) + rawW);
      }

      if (!hadNonZeroRaw || weightAccumulator.size === 0) {
        weightAccumulator.set(fallbackBoneIndex, 1.0);
        reassignedVertices++;
      }

      // Prune tiny dust weights (< 0.005) when stronger influences exist, sort descending, cap to 4
      const allEntries = Array.from(weightAccumulator.entries()).filter(
        ([, w]) => Number.isFinite(w) && w > 1e-6,
      );
      const meaningful = allEntries.filter(([, w]) => w >= 0.005);
      const influences = (meaningful.length > 0 ? meaningful : allEntries)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4);

      if (influences.length === 0) {
        influences.push([fallbackBoneIndex, 1.0]);
      }

      const sum = influences.reduce((acc, [, w]) => acc + w, 0);
      if (Math.abs(sum - 1.0) > 1e-4) {
        normalizedVertices++;
      }
      const invSum = sum > 1e-7 ? 1.0 / sum : 1.0;
      const normInfluences = influences.map(
        ([idx, w]) => [idx, w * invSum] as [number, number],
      );

      // Write back normalized mapped weights for Three.js merged skeleton preview
      for (let k = 0; k < 4; k++) {
        if (k < normInfluences.length) {
          mappedIndicesArr[v * 4 + k] = normInfluences[k][0];
          mappedWeightsArr[v * 4 + k] = normInfluences[k][1];
        } else {
          mappedIndicesArr[v * 4 + k] = 0;
          mappedWeightsArr[v * 4 + k] = 0;
        }
      }

      // Select PMX deformation type
      let weightType: 0 | 1 | 2 | 3 = 0;
      const boneIndices: [number, number, number, number] = [0, 0, 0, 0];
      const boneWeights: [number, number, number, number] = [0, 0, 0, 0];
      let sdefC: Vec3 | undefined;
      let sdefR0: Vec3 | undefined;
      let sdefR1: Vec3 | undefined;

      if (normInfluences.length === 1) {
        weightType = 0; // BDEF1
        boneIndices[0] = normInfluences[0][0];
        boneWeights[0] = 1.0;
        bdef1Count++;
      } else if (normInfluences.length === 2) {
        const [b0, w0] = normInfluences[0];
        const [b1, w1] = normInfluences[1];
        boneIndices[0] = b0;
        boneIndices[1] = b1;
        boneWeights[0] = w0;
        boneWeights[1] = w1;

        const name0 = pmxBones[b0]?.name ?? '';
        const name1 = pmxBones[b1]?.name ?? '';
        if (isSdefEligiblePair(name0, name1) && w0 > 0.05 && w0 < 0.95) {
          // Compute exact SDEF C, R0, R1 parameters preserving w0*R0 + w1*R1 === C
          const p0 = pmxBones[b0].position;
          const p1 = pmxBones[b1].position;
          const childPos = pmxBones[b1].parentIndex === b0 ? p1 : p0;
          const parentPos = pmxBones[b1].parentIndex === b0 ? p0 : p1;
          const dir: Vec3 = [
            childPos[0] - parentPos[0],
            childPos[1] - parentPos[1],
            childPos[2] - parentPos[2],
          ];
          const lenSq = dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2];
          if (lenSq > 1e-6) {
            const rawT =
              ((pmxPos[0] - parentPos[0]) * dir[0] +
                (pmxPos[1] - parentPos[1]) * dir[1] +
                (pmxPos[2] - parentPos[2]) * dir[2]) /
              lenSq;
            const t = Math.max(0, Math.min(1, rawT));
            const c: Vec3 = [
              parentPos[0] + dir[0] * t,
              parentPos[1] + dir[1] * t,
              parentPos[2] + dir[2] * t,
            ];
            const rw: Vec3 = [
              p0[0] * w0 + p1[0] * w1,
              p0[1] * w0 + p1[1] * w1,
              p0[2] * w0 + p1[2] * w1,
            ];
            const r0: Vec3 = [
              c[0] + (p0[0] - rw[0]) * 0.1,
              c[1] + (p0[1] - rw[1]) * 0.1,
              c[2] + (p0[2] - rw[2]) * 0.1,
            ];
            const r1: Vec3 = [
              c[0] + (p1[0] - rw[0]) * 0.1,
              c[1] + (p1[1] - rw[1]) * 0.1,
              c[2] + (p1[2] - rw[2]) * 0.1,
            ];
            weightType = 3; // SDEF
            sdefC = c;
            sdefR0 = r0;
            sdefR1 = r1;
            sdefCount++;
          } else {
            weightType = 1;
            bdef2Count++;
          }
        } else {
          weightType = 1; // BDEF2
          bdef2Count++;
        }
      } else {
        weightType = 2; // BDEF4
        for (let k = 0; k < normInfluences.length; k++) {
          boneIndices[k] = normInfluences[k][0];
          boneWeights[k] = normInfluences[k][1];
        }
        bdef4Count++;
      }

      vertices.push({
        position: pmxPos,
        normal: pmxNormal,
        uv: [u, vCoord],
        weightType,
        boneIndices,
        boneWeights,
        sdefC,
        sdefR0,
        sdefR1,
        edgeScale: 1.0,
      });
    }

    perMeshMappedSkinIndices.push(mappedIndicesArr);
    perMeshMappedSkinWeights.push(mappedWeightsArr);

    // Collect triangle indices per material slice with flipped winding (RH -> LH)
    for (const slice of mesh.materialSlices) {
      let arr = indicesByMaterial.get(slice.materialIndex);
      if (!arr) {
        arr = [];
        indicesByMaterial.set(slice.materialIndex, arr);
      }
      const end = Math.min(slice.start + slice.count, mesh.indices.length);
      for (let i = slice.start; i + 2 < end; i += 3) {
        const i0 = baseVertexOffset + mesh.indices[i];
        const i1 = baseVertexOffset + mesh.indices[i + 1];
        const i2 = baseVertexOffset + mesh.indices[i + 2];
        // Reverse winding [i0, i2, i1] because Z axis is negated
        arr.push(i0, i2, i1);
        totalTriangles++;
      }
    }
  }

  return {
    vertices,
    indicesByMaterial,
    summary: {
      meshCount: meshes.length,
      vertexCount: vertices.length,
      triangleCount: totalTriangles,
      bdef1Count,
      bdef2Count,
      bdef4Count,
      sdefCount,
      reassignedVertices,
      normalizedVertices,
    },
    perMeshMappedSkinIndices,
    perMeshMappedSkinWeights,
  };
}
