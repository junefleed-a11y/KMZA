import type {
  AuxiliaryBoneInfo,
  BoneMappingEntry,
  PMXJointData,
  PMXMaterialData,
  PMXModelData,
  PMXMorphData,
  PMXRigidBodyData,
  MeshTransferSummary,
} from '../types/vrm2pmx';
import {
  buildPMXDisplayFrames,
  buildPMXSkeleton,
} from '../modules/PMXSkeletonBuilder';
import {
  transferSkinWeightsAndGeometry,
  type SourceMeshTransferInput,
} from '../modules/SkinWeightTransfer';
import { serializePMX } from '../modules/PMXExporter';

export interface ConversionWorkerRequest {
  type: 'convert';
  modelName: string;
  modelNameEn: string;
  mappings: BoneMappingEntry[];
  auxiliaryBones: AuxiliaryBoneInfo[];
  meshes: SourceMeshTransferInput[];
  nodeParentEntries: Array<[string, string | null]>;
  materials: PMXMaterialData[];
  texturePaths: string[];
  morphs: PMXMorphData[];
  rigidBodies: PMXRigidBodyData[];
  joints: PMXJointData[];
}

export interface ConversionWorkerProgress {
  type: 'progress';
  percent: number;
  stageArabic: string;
}

export interface ConversionWorkerResult {
  type: 'done';
  pmxModel: PMXModelData;
  pmxBytes: Uint8Array;
  summary: MeshTransferSummary;
  perMeshMappedSkinIndices: Float32Array[];
  perMeshMappedSkinWeights: Float32Array[];
}

export interface ConversionWorkerError {
  type: 'error';
  message: string;
}

export function runConversionPipeline(
  req: ConversionWorkerRequest,
  onProgress?: (percent: number, stageArabic: string) => void,
): Omit<ConversionWorkerResult, 'type'> {
  onProgress?.(15, 'بناء هيكل عظام PMX وعلاقات IK...');
  const builtSkel = buildPMXSkeleton(req.mappings, req.auxiliaryBones);
  const nodeParentMap = new Map(req.nodeParentEntries);
  const fallbackBoneIndex =
    builtSkel.idToBoneIndex.get('lower_body') ??
    builtSkel.idToBoneIndex.get('center') ??
    0;

  onProgress?.(45, 'نقل أوزان الجلد وتطبيع التأثيرات (BDEF/SDEF)...');
  const transferResult = transferSkinWeightsAndGeometry(
    req.meshes,
    builtSkel.bones,
    builtSkel.vrmNodeNameToBoneIndex,
    nodeParentMap,
    fallbackBoneIndex,
  );

  // Assemble ordered triangle index buffer grouped by material
  onProgress?.(70, 'ترتيب المضلعات والمواد والتعابير...');
  const finalIndices: number[] = [];
  const finalMaterials: PMXMaterialData[] = [];

  for (let i = 0; i < req.materials.length; i++) {
    const mat = req.materials[i];
    const matIndices = transferResult.indicesByMaterial.get(i) ?? [];
    if (matIndices.length === 0) continue;
    for (let k = 0; k < matIndices.length; k++) {
      finalIndices.push(matIndices[k]);
    }
    finalMaterials.push({
      ...mat,
      surfaceCount: matIndices.length,
    });
  }

  // Fallback if any material index wasn't in req.materials
  for (const [matIdx, matIndices] of transferResult.indicesByMaterial.entries()) {
    if (matIdx >= req.materials.length && matIndices.length > 0) {
      for (let k = 0; k < matIndices.length; k++) finalIndices.push(matIndices[k]);
      finalMaterials.push({
        name: `Material_${matIdx + 1}`,
        nameEn: `Material_${matIdx + 1}`,
        diffuse: [0.9, 0.9, 0.9, 1.0],
        specular: [0.2, 0.2, 0.2],
        shininess: 16,
        ambient: [0.5, 0.5, 0.5],
        edgeFlag: 0x0e,
        edgeColor: [0.1, 0.1, 0.1, 1.0],
        edgeSize: 0.5,
        textureIndex: -1,
        sphereTextureIndex: -1,
        sphereMode: 0,
        toonFlag: 1,
        toonIndex: 0,
        memo: '',
        surfaceCount: matIndices.length,
        sourceMaterialName: `Material_${matIdx + 1}`,
        alphaMode: 'OPAQUE',
        doubleSided: false,
      });
    }
  }

  const displayFrames = buildPMXDisplayFrames(
    builtSkel,
    req.morphs,
    req.auxiliaryBones,
  );

  const pmxModel: PMXModelData = {
    modelName: req.modelName,
    modelNameEn: req.modelNameEn,
    comment: `تم التحويل بواسطة VRM2PMX Studio\nالعظام: ${builtSkel.bones.length} | التعابير: ${req.morphs.length}`,
    commentEn: `Converted with VRM2PMX Studio`,
    vertices: transferResult.vertices,
    indices: finalIndices,
    textures: req.texturePaths,
    materials: finalMaterials,
    bones: builtSkel.bones,
    morphs: req.morphs,
    displayFrames,
    rigidBodies: req.rigidBodies,
    joints: req.joints,
  };

  onProgress?.(90, 'تشفير الملف الثنائي PMX 2.0...');
  const pmxBytes = serializePMX(pmxModel);

  onProgress?.(100, 'اكتمل التحويل بنجاح');
  return {
    pmxModel,
    pmxBytes,
    summary: transferResult.summary,
    perMeshMappedSkinIndices: transferResult.perMeshMappedSkinIndices,
    perMeshMappedSkinWeights: transferResult.perMeshMappedSkinWeights,
  };
}

// Web Worker message handler
if (typeof self !== 'undefined' && typeof (self as { postMessage?: unknown }).postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = (e: MessageEvent<ConversionWorkerRequest>) => {
    const req = e.data;
    if (!req || req.type !== 'convert') return;
    try {
      const result = runConversionPipeline(req, (percent, stageArabic) => {
        const msg: ConversionWorkerProgress = {
          type: 'progress',
          percent,
          stageArabic,
        };
        self.postMessage(msg);
      });
      const doneMsg: ConversionWorkerResult = {
        type: 'done',
        ...result,
      };
      self.postMessage(doneMsg);
    } catch (err) {
      const errMsg: ConversionWorkerError = {
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      };
      self.postMessage(errMsg);
    }
  };
}
