import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import type { VRMVersion } from '../types/vrm2pmx';
import type { SourceMeshTransferInput } from './SkinWeightTransfer';
import type { ExtractedMeshMorphContext } from './MorphConverter';

export interface ImportedVRMResult {
  vrm: VRM;
  version: VRMVersion;
  modelName: string;
  author: string;
  fileName: string;
  fileSize: number;
  meshes: THREE.Mesh[];
  transferInputs: SourceMeshTransferInput[];
  morphContexts: ExtractedMeshMorphContext[];
  sourceMaterials: THREE.Material[];
  boundingBox: THREE.Box3;
}

/**
 * Inspects a GLB/VRM ArrayBuffer header and JSON chunk to determine VRM version before Three.js loading.
 */
export function detectVRMVersionFromBuffer(buffer: ArrayBuffer): {
  version: VRMVersion;
  modelName: string;
  author: string;
} {
  if (buffer.byteLength < 20) {
    throw new Error('الملف صغير جداً ولا يطابق تنسيق GLB / VRM الصالح.');
  }

  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== 0x46546c67) {
    // 'glTF'
    throw new Error('صيغة الملف غير مدعومة: الملف ليس بتنسيق VRM / GLB الثنائي.');
  }

  const gltfVersion = view.getUint32(4, true);
  if (gltfVersion !== 2) {
    throw new Error(`إصدار glTF غير مدعوم (${gltfVersion}). يتطلب VRM ملفات glTF 2.0.`);
  }

  const chunk0Length = view.getUint32(12, true);
  const chunk0Type = view.getUint32(16, true);
  if (chunk0Type !== 0x4e4f534a || 20 + chunk0Length > buffer.byteLength) {
    throw new Error('بنية بيانات JSON داخل ملف VRM تالفة أو غير مكتملة.');
  }

  const jsonBytes = new Uint8Array(buffer, 20, chunk0Length);
  const jsonText = new TextDecoder('utf-8').decode(jsonBytes);
  let gltfJson: Record<string, unknown>;
  try {
    gltfJson = JSON.parse(jsonText);
  } catch {
    throw new Error('فشل تحليل بيانات JSON داخل ملف VRM.');
  }

  const extensions = (gltfJson.extensions ?? {}) as Record<string, unknown>;
  if (extensions.VRMC_vrm) {
    const vrm1 = extensions.VRMC_vrm as {
      specVersion?: string;
      meta?: { name?: string; authors?: string[] };
    };
    const spec = vrm1.specVersion ?? '1.0';
    if (!spec.startsWith('1.')) {
      throw new Error(`إصدار VRM غير مدعوم: ${spec}`);
    }
    return {
      version: '1.0',
      modelName: vrm1.meta?.name || 'VRM 1.0 Character',
      author: vrm1.meta?.authors?.join(', ') || 'غير محدد',
    };
  }

  if (extensions.VRM) {
    const vrm0 = extensions.VRM as {
      exporterVersion?: string;
      meta?: { title?: string; author?: string };
    };
    return {
      version: '0.x',
      modelName: vrm0.meta?.title || 'VRM 0.x Character',
      author: vrm0.meta?.author || 'غير محدد',
    };
  }

  throw new Error(
    'هذا الملف هو نموذج GLB قياسي ولا يحتوي على بيانات VRM Humanoid (VRM 0.x أو VRM 1.0).',
  );
}

/**
 * Extracts mesh geometry in normalized world coordinates, skinning indices/weights,
 * and material slice ranges from the loaded VRM scene.
 */
export function extractVRMGeometryAndMaterials(vrm: VRM): {
  meshes: THREE.Mesh[];
  transferInputs: SourceMeshTransferInput[];
  morphContexts: ExtractedMeshMorphContext[];
  sourceMaterials: THREE.Material[];
  boundingBox: THREE.Box3;
} {
  if (vrm.humanoid && typeof vrm.humanoid.resetNormalizedPose === 'function') {
    vrm.humanoid.resetNormalizedPose();
  }
  vrm.scene.traverse((obj) => {
    const sk = obj as THREE.SkinnedMesh;
    if (sk.isSkinnedMesh && sk.skeleton) {
      sk.skeleton.pose();
    }
  });
  vrm.scene.updateMatrixWorld(true);

  const meshes: THREE.Mesh[] = [];
  const transferInputs: SourceMeshTransferInput[] = [];
  const morphContexts: ExtractedMeshMorphContext[] = [];
  const sourceMaterials: THREE.Material[] = [];
  const materialIndexByUuid = new Map<string, number>();

  const registerMaterial = (mat: THREE.Material): number => {
    const existing = materialIndexByUuid.get(mat.uuid);
    if (existing !== undefined) return existing;
    const idx = sourceMaterials.length;
    sourceMaterials.push(mat);
    materialIndexByUuid.set(mat.uuid, idx);
    return idx;
  };

  let runningVertexOffset = 0;
  const boundingBox = new THREE.Box3();
  const vTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();

  vrm.scene.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const geom = mesh.geometry;
    if (!geom || !geom.attributes.position) return;

    meshes.push(mesh);
    morphContexts.push({ mesh, baseVertexOffset: runningVertexOffset });

    const posAttr = geom.attributes.position;
    const normAttr = geom.attributes.normal;
    const uvAttr = geom.attributes.uv;
    const vertCount = posAttr.count;

    const worldPositions = new Float32Array(vertCount * 3);
    const worldNormals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);

    const skMesh = mesh as THREE.SkinnedMesh;
    const bindMat =
      skMesh.isSkinnedMesh && skMesh.bindMatrix
        ? skMesh.bindMatrix
        : mesh.matrixWorld;
    const normalMat = new THREE.Matrix3().getNormalMatrix(bindMat);

    for (let i = 0; i < vertCount; i++) {
      vTmp.fromBufferAttribute(posAttr, i).applyMatrix4(bindMat);
      worldPositions[i * 3] = vTmp.x;
      worldPositions[i * 3 + 1] = vTmp.y;
      worldPositions[i * 3 + 2] = vTmp.z;
      boundingBox.expandByPoint(vTmp);

      if (normAttr) {
        nTmp.fromBufferAttribute(normAttr, i).applyMatrix3(normalMat).normalize();
      } else {
        nTmp.set(0, 1, 0);
      }
      worldNormals[i * 3] = nTmp.x;
      worldNormals[i * 3 + 1] = nTmp.y;
      worldNormals[i * 3 + 2] = nTmp.z;

      if (uvAttr) {
        uvs[i * 2] = uvAttr.getX(i);
        uvs[i * 2 + 1] = uvAttr.getY(i);
      }
    }

    // Indices
    let indices: Uint32Array;
    if (geom.index) {
      indices = new Uint32Array(geom.index.count);
      for (let i = 0; i < geom.index.count; i++) {
        indices[i] = geom.index.getX(i);
      }
    } else {
      indices = new Uint32Array(vertCount);
      for (let i = 0; i < vertCount; i++) indices[i] = i;
    }

    // Skinning data
    const skinnedMesh = mesh as THREE.SkinnedMesh;
    let skinIndices = new Float32Array(vertCount * 4);
    let skinWeights = new Float32Array(vertCount * 4);
    let boneNodeNames: string[] = [];

    if (
      skinnedMesh.isSkinnedMesh &&
      skinnedMesh.skeleton &&
      geom.attributes.skinIndex &&
      geom.attributes.skinWeight
    ) {
      const siAttr = geom.attributes.skinIndex;
      const swAttr = geom.attributes.skinWeight;
      boneNodeNames = skinnedMesh.skeleton.bones.map((b) => b.name);
      for (let i = 0; i < vertCount; i++) {
        skinIndices[i * 4] = siAttr.getX(i);
        skinIndices[i * 4 + 1] = siAttr.getY(i);
        skinIndices[i * 4 + 2] = siAttr.getZ(i);
        skinIndices[i * 4 + 3] = siAttr.getW(i);

        skinWeights[i * 4] = swAttr.getX(i);
        skinWeights[i * 4 + 1] = swAttr.getY(i);
        skinWeights[i * 4 + 2] = swAttr.getZ(i);
        skinWeights[i * 4 + 3] = swAttr.getW(i);
      }
    } else {
      // Rigid mesh attached to a bone/node (e.g. glasses, hair accessory): bind 100% to parent node
      let ownerNode: THREE.Object3D | null = mesh;
      while (ownerNode && !ownerNode.name && ownerNode.parent) {
        ownerNode = ownerNode.parent;
      }
      boneNodeNames = [ownerNode?.name || 'hips'];
      for (let i = 0; i < vertCount; i++) {
        skinIndices[i * 4] = 0;
        skinWeights[i * 4] = 1.0;
      }
    }

    // Material groups
    const matList = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const materialSlices: Array<{
      start: number;
      count: number;
      materialIndex: number;
    }> = [];

    if (geom.groups && geom.groups.length > 0) {
      for (const grp of geom.groups) {
        const mat = matList[grp.materialIndex ?? 0] ?? matList[0];
        if (!mat) continue;
        const globalMatIdx = registerMaterial(mat);
        materialSlices.push({
          start: grp.start,
          count: grp.count,
          materialIndex: globalMatIdx,
        });
      }
    } else if (matList[0]) {
      const globalMatIdx = registerMaterial(matList[0]);
      materialSlices.push({
        start: 0,
        count: indices.length,
        materialIndex: globalMatIdx,
      });
    }

    transferInputs.push({
      name: mesh.name || `Mesh_${transferInputs.length}`,
      positions: worldPositions,
      normals: worldNormals,
      uvs,
      indices,
      skinIndices,
      skinWeights,
      boneNodeNames,
      materialSlices,
    });

    runningVertexOffset += vertCount;
  });

  if (boundingBox.isEmpty()) {
    boundingBox.setFromCenterAndSize(
      new THREE.Vector3(0, 0.85, 0),
      new THREE.Vector3(0.8, 1.7, 0.5),
    );
  }

  return {
    meshes,
    transferInputs,
    morphContexts,
    sourceMaterials,
    boundingBox,
  };
}

/**
 * Loads a VRM file from an ArrayBuffer using GLTFLoader + VRMLoaderPlugin.
 */
export async function importVRMFromArrayBuffer(
  buffer: ArrayBuffer,
  fileName: string,
): Promise<ImportedVRMResult> {
  const { version, modelName, author } = detectVRMVersionFromBuffer(buffer);

  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));

  const gltf = await new Promise<{ userData: { vrm?: VRM } }>((resolve, reject) => {
    loader.parse(
      buffer,
      '',
      (result) => resolve(result as { userData: { vrm?: VRM } }),
      (err) =>
        reject(
          new Error(
            `فشل تحميل نموذج VRM: ${err instanceof Error ? err.message : String(err)}`,
          ),
        ),
    );
  });

  const vrm = gltf.userData.vrm;
  if (!vrm) {
    throw new Error('لم يتم العثور على بيانات VRM صالحة بعد التحليل.');
  }

  // Normalize VRM 0.x orientation so all models face +Z (+X = character left)
  if (version === '0.x') {
    VRMUtils.rotateVRM0(vrm);
  }
  vrm.scene.updateMatrixWorld(true);

  const extracted = extractVRMGeometryAndMaterials(vrm);

  return {
    vrm,
    version,
    modelName,
    author,
    fileName,
    fileSize: buffer.byteLength,
    ...extracted,
  };
}

// ============================================================================
// Built-in Sample VRM 1.0 Binary Generator (for instant testing & demo flow)
// ============================================================================

async function renderCanvasTextureToPngBytes(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, width, height);
  const blob = await new Promise<Blob>((res) =>
    canvas.toBlob((b) => res(b!), 'image/png'),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Generates a genuine binary VRM 1.0 (.vrm / GLB) humanoid character with:
 * - Full VRM humanoid skeleton + finger joints + hair spring bone chains
 * - Skinned multi-part body/head/hair/clothing meshes
 * - Real PNG textures (face, hair, outfit, skin)
 * - Real facial morph targets (aa, ih, ou, ee, oh, blink, blinkLeft, blinkRight, happy, sad, angry, surprised)
 * - VRMC_vrm + VRMC_springBone extensions
 */
export async function createSampleVRMBuffer(): Promise<ArrayBuffer> {
  // 1. Generate 3 crisp PNG textures
  const facePng = await renderCanvasTextureToPngBytes(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#fde6d8';
    ctx.fillRect(0, 0, w, h);
    // Soft blush
    const blushL = ctx.createRadialGradient(84, 152, 2, 84, 152, 26);
    blushL.addColorStop(0, 'rgba(244, 114, 128, 0.45)');
    blushL.addColorStop(1, 'rgba(244, 114, 128, 0)');
    ctx.fillStyle = blushL;
    ctx.fillRect(50, 125, 70, 55);
    const blushR = ctx.createRadialGradient(172, 152, 2, 172, 152, 26);
    blushR.addColorStop(0, 'rgba(244, 114, 128, 0.45)');
    blushR.addColorStop(1, 'rgba(244, 114, 128, 0)');
    ctx.fillStyle = blushR;
    ctx.fillRect(136, 125, 70, 55);
    // Eyes (Left & Right)
    for (const ex of [90, 166]) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(ex, 118, 22, 26, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1e3a8a';
      ctx.beginPath();
      ctx.ellipse(ex, 120, 14, 19, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.ellipse(ex, 124, 10, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(ex, 118, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 5, 110, 4, 0, Math.PI * 2);
      ctx.fill();
      // Upper lash & brow
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(ex, 122, 23, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(ex - 16, 82);
      ctx.quadraticCurveTo(ex, 76, ex + 16, 82);
      ctx.stroke();
    }
    // Nose & Mouth
    ctx.fillStyle = '#e5a996';
    ctx.fillRect(127, 145, 2, 6);
    ctx.strokeStyle = '#b4534a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(116, 174);
    ctx.quadraticCurveTo(128, 179, 140, 174);
    ctx.stroke();
  });

  const outfitPng = await renderCanvasTextureToPngBytes(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, w, h);
    // White shirt collar & trim
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, 56);
    // Teal tie / ribbon stripe
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(96, 48, 64, 48);
    // Skirt pleats pattern
    ctx.fillStyle = '#334155';
    for (let x = 0; x < w; x += 32) {
      ctx.fillRect(x, 140, 14, 116);
    }
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(0, 232, w, 10);
  });

  const hairPng = await renderCanvasTextureToPngBytes(256, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.55, '#1e3a5f');
    grad.addColorStop(1, '#38bdf8');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 3;
    for (let x = 12; x < w; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 6, h);
      ctx.stroke();
    }
  });

  // 2. Define humanoid bone hierarchy (VRM 1.0: facing +Z, +X = char left, -X = char right)
  interface JointDef {
    name: string;
    vrmName?: string;
    parent: number;
    worldPos: [number, number, number];
  }

  const joints: JointDef[] = [
    /* 0 */ { name: 'Root', parent: -1, worldPos: [0, 0, 0] },
    /* 1 */ { name: 'hips', vrmName: 'hips', parent: 0, worldPos: [0, 0.9, 0] },
    /* 2 */ { name: 'spine', vrmName: 'spine', parent: 1, worldPos: [0, 1.03, 0] },
    /* 3 */ { name: 'chest', vrmName: 'chest', parent: 2, worldPos: [0, 1.18, 0] },
    /* 4 */ { name: 'upperChest', vrmName: 'upperChest', parent: 3, worldPos: [0, 1.32, 0] },
    /* 5 */ { name: 'neck', vrmName: 'neck', parent: 4, worldPos: [0, 1.43, 0] },
    /* 6 */ { name: 'head', vrmName: 'head', parent: 5, worldPos: [0, 1.52, 0] },
    /* 7 */ { name: 'leftEye', vrmName: 'leftEye', parent: 6, worldPos: [0.036, 1.60, 0.08] },
    /* 8 */ { name: 'rightEye', vrmName: 'rightEye', parent: 6, worldPos: [-0.036, 1.60, 0.08] },
    /* 9 */ { name: 'jaw', vrmName: 'jaw', parent: 6, worldPos: [0, 1.53, 0.04] },
    // Left arm (+X)
    /* 10 */ { name: 'leftShoulder', vrmName: 'leftShoulder', parent: 4, worldPos: [0.07, 1.37, 0] },
    /* 11 */ { name: 'leftUpperArm', vrmName: 'leftUpperArm', parent: 10, worldPos: [0.16, 1.37, 0] },
    /* 12 */ { name: 'leftLowerArm', vrmName: 'leftLowerArm', parent: 11, worldPos: [0.39, 1.37, 0] },
    /* 13 */ { name: 'leftHand', vrmName: 'leftHand', parent: 12, worldPos: [0.60, 1.37, 0] },
    // Right arm (-X)
    /* 14 */ { name: 'rightShoulder', vrmName: 'rightShoulder', parent: 4, worldPos: [-0.07, 1.37, 0] },
    /* 15 */ { name: 'rightUpperArm', vrmName: 'rightUpperArm', parent: 14, worldPos: [-0.16, 1.37, 0] },
    /* 16 */ { name: 'rightLowerArm', vrmName: 'rightLowerArm', parent: 15, worldPos: [-0.39, 1.37, 0] },
    /* 17 */ { name: 'rightHand', vrmName: 'rightHand', parent: 16, worldPos: [-0.60, 1.37, 0] },
    // Left leg (+X)
    /* 18 */ { name: 'leftUpperLeg', vrmName: 'leftUpperLeg', parent: 1, worldPos: [0.095, 0.86, 0] },
    /* 19 */ { name: 'leftLowerLeg', vrmName: 'leftLowerLeg', parent: 18, worldPos: [0.095, 0.46, 0] },
    /* 20 */ { name: 'leftFoot', vrmName: 'leftFoot', parent: 19, worldPos: [0.095, 0.08, 0] },
    /* 21 */ { name: 'leftToes', vrmName: 'leftToes', parent: 20, worldPos: [0.095, 0.02, 0.11] },
    // Right leg (-X)
    /* 22 */ { name: 'rightUpperLeg', vrmName: 'rightUpperLeg', parent: 1, worldPos: [-0.095, 0.86, 0] },
    /* 23 */ { name: 'rightLowerLeg', vrmName: 'rightLowerLeg', parent: 22, worldPos: [-0.095, 0.46, 0] },
    /* 24 */ { name: 'rightFoot', vrmName: 'rightFoot', parent: 23, worldPos: [-0.095, 0.08, 0] },
    /* 25 */ { name: 'rightToes', vrmName: 'rightToes', parent: 24, worldPos: [-0.095, 0.02, 0.11] },
    // Fingers (Left)
    /* 26 */ { name: 'leftThumbMetacarpal', vrmName: 'leftThumbMetacarpal', parent: 13, worldPos: [0.62, 1.36, 0.025] },
    /* 27 */ { name: 'leftThumbProximal', vrmName: 'leftThumbProximal', parent: 26, worldPos: [0.64, 1.35, 0.045] },
    /* 28 */ { name: 'leftThumbDistal', vrmName: 'leftThumbDistal', parent: 27, worldPos: [0.66, 1.34, 0.06] },
    /* 29 */ { name: 'leftIndexProximal', vrmName: 'leftIndexProximal', parent: 13, worldPos: [0.66, 1.37, 0.025] },
    /* 30 */ { name: 'leftIndexIntermediate', vrmName: 'leftIndexIntermediate', parent: 29, worldPos: [0.69, 1.37, 0.025] },
    /* 31 */ { name: 'leftIndexDistal', vrmName: 'leftIndexDistal', parent: 30, worldPos: [0.715, 1.37, 0.025] },
    // Fingers (Right)
    /* 32 */ { name: 'rightThumbMetacarpal', vrmName: 'rightThumbMetacarpal', parent: 17, worldPos: [-0.62, 1.36, 0.025] },
    /* 33 */ { name: 'rightThumbProximal', vrmName: 'rightThumbProximal', parent: 32, worldPos: [-0.64, 1.35, 0.045] },
    /* 34 */ { name: 'rightThumbDistal', vrmName: 'rightThumbDistal', parent: 33, worldPos: [-0.66, 1.34, 0.06] },
    /* 35 */ { name: 'rightIndexProximal', vrmName: 'rightIndexProximal', parent: 17, worldPos: [-0.66, 1.37, 0.025] },
    /* 36 */ { name: 'rightIndexIntermediate', vrmName: 'rightIndexIntermediate', parent: 35, worldPos: [-0.69, 1.37, 0.025] },
    /* 37 */ { name: 'rightIndexDistal', vrmName: 'rightIndexDistal', parent: 36, worldPos: [-0.715, 1.37, 0.025] },
    // Spring Hair Bones
    /* 38 */ { name: 'Hair_L_01', parent: 6, worldPos: [0.11, 1.58, -0.04] },
    /* 39 */ { name: 'Hair_L_02', parent: 38, worldPos: [0.13, 1.38, -0.05] },
    /* 40 */ { name: 'Hair_R_01', parent: 6, worldPos: [-0.11, 1.58, -0.04] },
    /* 41 */ { name: 'Hair_R_02', parent: 40, worldPos: [-0.13, 1.38, -0.05] },
  ];

  // Build helper to append Three.js BufferGeometry into a skinned primitive
  interface PrimBuffer {
    positions: number[];
    normals: number[];
    uvs: number[];
    joints0: number[];
    weights0: number[];
    indices: number[];
    materialIndex: number;
    morphDeltas?: number[][]; // 12 expressions
  }

  const exprNames = [
    'aa', 'ih', 'ou', 'ee', 'oh',
    'blink', 'blinkLeft', 'blinkRight',
    'happy', 'sad', 'angry', 'surprised',
  ];

  const appendGeom = (
    target: PrimBuffer,
    geom: THREE.BufferGeometry,
    center: [number, number, number],
    boneA: number,
    boneB?: number,
    weightA = 1.0,
    isFace = false,
    gradient?: {
      startPos: [number, number, number];
      endPos: [number, number, number];
      startBone: number;
      midBone: number;
      endBone: number;
    },
    flatSkinUv = false,
  ) => {
    const base = target.positions.length / 3;
    const pos = geom.attributes.position;
    const norm = geom.attributes.normal;
    const uv = geom.attributes.uv;

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i) + center[0];
      const vy = pos.getY(i) + center[1];
      const vz = pos.getZ(i) + center[2];
      target.positions.push(vx, vy, vz);
      target.normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      target.uvs.push(
        flatSkinUv ? 0.04 : uv ? uv.getX(i) : 0.5,
        flatSkinUv ? 0.04 : uv ? uv.getY(i) : 0.5,
      );

      if (gradient) {
        const dx = gradient.endPos[0] - gradient.startPos[0];
        const dy = gradient.endPos[1] - gradient.startPos[1];
        const dz = gradient.endPos[2] - gradient.startPos[2];
        const lenSq = Math.max(1e-6, dx * dx + dy * dy + dz * dz);
        const rawT =
          ((vx - gradient.startPos[0]) * dx +
            (vy - gradient.startPos[1]) * dy +
            (vz - gradient.startPos[2]) * dz) /
          lenSq;
        const t = Math.max(0, Math.min(1, rawT));
        // Smooth blend at proximal (t < 0.25) and distal (t > 0.75) ends for natural SDEF/BDEF2 joint bending
        if (t < 0.25) {
          const wStart = 0.5 * (1 - t / 0.25);
          const wMid = 1 - wStart;
          target.joints0.push(gradient.midBone, gradient.startBone, 0, 0);
          target.weights0.push(wMid, wStart, 0, 0);
        } else if (t > 0.75) {
          const wEnd = 0.5 * ((t - 0.75) / 0.25);
          const wMid = 1 - wEnd;
          target.joints0.push(gradient.midBone, gradient.endBone, 0, 0);
          target.weights0.push(wMid, wEnd, 0, 0);
        } else {
          target.joints0.push(gradient.midBone, 0, 0, 0);
          target.weights0.push(1.0, 0, 0, 0);
        }
      } else if (boneB !== undefined && weightA < 1.0) {
        target.joints0.push(boneA, boneB, 0, 0);
        target.weights0.push(weightA, 1 - weightA, 0, 0);
      } else {
        target.joints0.push(boneA, 0, 0, 0);
        target.weights0.push(1.0, 0, 0, 0);
      }

      if (isFace && target.morphDeltas) {
        const isLowerFace = vy < center[1] - 0.02 && vz > center[2] + 0.03;
        const isUpperEye = vy > center[1] - 0.01 && vy < center[1] + 0.05 && vz > center[2] + 0.03;
        const isLeftSide = vx > 0;

        for (let m = 0; m < exprNames.length; m++) {
          const eName = exprNames[m];
          let dx = 0;
          let dy = 0;
          let dz = 0;
          if (['aa', 'ih', 'ou', 'ee', 'oh'].includes(eName) && isLowerFace) {
            dy = eName === 'aa' ? -0.018 : eName === 'oh' ? -0.014 : -0.008;
            dz = eName === 'ou' ? 0.01 : 0.004;
          } else if (eName === 'blink' && isUpperEye) {
            dy = -0.012;
          } else if (eName === 'blinkLeft' && isUpperEye && isLeftSide) {
            dy = -0.012;
          } else if (eName === 'blinkRight' && isUpperEye && !isLeftSide) {
            dy = -0.012;
          } else if ((eName === 'happy' || eName === 'surprised') && (isUpperEye || isLowerFace)) {
            dy = eName === 'happy' ? 0.008 : 0.012;
            dz = 0.004;
          } else if ((eName === 'sad' || eName === 'angry') && isUpperEye) {
            dy = -0.007;
            dx = isLeftSide ? (eName === 'angry' ? -0.005 : 0.005) : (eName === 'angry' ? 0.005 : -0.005);
          }
          target.morphDeltas[m].push(dx, dy, dz);
        }
      }
    }

    if (geom.index) {
      for (let i = 0; i < geom.index.count; i++) {
        target.indices.push(base + geom.index.getX(i));
      }
    } else {
      for (let i = 0; i < pos.count; i++) {
        target.indices.push(base + i);
      }
    }
    geom.dispose();
  };

  const facePrim: PrimBuffer = {
    positions: [],
    normals: [],
    uvs: [],
    joints0: [],
    weights0: [],
    indices: [],
    materialIndex: 0,
    morphDeltas: exprNames.map(() => []),
  };
  const outfitPrim: PrimBuffer = {
    positions: [],
    normals: [],
    uvs: [],
    joints0: [],
    weights0: [],
    indices: [],
    materialIndex: 1,
  };
  const hairPrim: PrimBuffer = {
    positions: [],
    normals: [],
    uvs: [],
    joints0: [],
    weights0: [],
    indices: [],
    materialIndex: 2,
  };

  // Head & Neck
  const headSphere = new THREE.SphereGeometry(0.115, 24, 20);
  headSphere.rotateY(-Math.PI / 2); // Align UV seam to back (-Z) so face texture centers at +Z
  appendGeom(facePrim, headSphere, [0, 1.61, 0], 6, 5, 0.9, true);
  appendGeom(facePrim, new THREE.CylinderGeometry(0.042, 0.046, 0.11, 14, 4), [0, 1.46, 0], 5, 4, 0.75, false, undefined, true);

  // Torso & Skirt (outfit)
  appendGeom(outfitPrim, new THREE.CylinderGeometry(0.11, 0.09, 0.24, 18, 6), [0, 1.27, 0], 3, 4, 0.55);
  appendGeom(outfitPrim, new THREE.CylinderGeometry(0.09, 0.105, 0.20, 18, 5), [0, 1.05, 0], 2, 1, 0.65);
  appendGeom(outfitPrim, new THREE.CylinderGeometry(0.11, 0.19, 0.24, 20, 4), [0, 0.85, 0], 1);

  // Left Arm & Hand (smoothly segmented for natural shoulder/elbow/wrist bending)
  appendGeom(
    outfitPrim,
    new THREE.CylinderGeometry(0.036, 0.042, 0.23, 12, 8).rotateZ(Math.PI / 2),
    [0.275, 1.37, 0],
    11,
    12,
    0.75,
    false,
    {
      startPos: [0.16, 1.37, 0],
      endPos: [0.39, 1.37, 0],
      startBone: 10, // leftShoulder
      midBone: 11,   // leftUpperArm
      endBone: 12,   // leftLowerArm
    },
  );
  appendGeom(
    facePrim,
    new THREE.CylinderGeometry(0.028, 0.035, 0.21, 12, 8).rotateZ(Math.PI / 2),
    [0.495, 1.37, 0],
    12,
    13,
    0.75,
    false,
    {
      startPos: [0.39, 1.37, 0],
      endPos: [0.60, 1.37, 0],
      startBone: 11, // leftUpperArm
      midBone: 12,   // leftLowerArm
      endBone: 13,   // leftHand
    },
    true,
  );
  appendGeom(facePrim, new THREE.BoxGeometry(0.09, 0.03, 0.065), [0.64, 1.37, 0], 13, 29, 0.85, false, undefined, true);

  // Right Arm & Hand
  appendGeom(
    outfitPrim,
    new THREE.CylinderGeometry(0.042, 0.036, 0.23, 12, 8).rotateZ(Math.PI / 2),
    [-0.275, 1.37, 0],
    15,
    16,
    0.75,
    false,
    {
      startPos: [-0.16, 1.37, 0],
      endPos: [-0.39, 1.37, 0],
      startBone: 14, // rightShoulder
      midBone: 15,   // rightUpperArm
      endBone: 16,   // rightLowerArm
    },
  );
  appendGeom(
    facePrim,
    new THREE.CylinderGeometry(0.035, 0.028, 0.21, 12, 8).rotateZ(Math.PI / 2),
    [-0.495, 1.37, 0],
    16,
    17,
    0.75,
    false,
    {
      startPos: [-0.39, 1.37, 0],
      endPos: [-0.60, 1.37, 0],
      startBone: 15, // rightUpperArm
      midBone: 16,   // rightLowerArm
      endBone: 17,   // rightHand
    },
    true,
  );
  appendGeom(facePrim, new THREE.BoxGeometry(0.09, 0.03, 0.065), [-0.64, 1.37, 0], 17, 35, 0.85, false, undefined, true);

  // Left Leg & Shoe (smoothly segmented for natural hip/knee/ankle bending)
  appendGeom(
    facePrim,
    new THREE.CylinderGeometry(0.056, 0.045, 0.40, 14, 8),
    [0.095, 0.66, 0],
    18,
    19,
    0.75,
    false,
    {
      startPos: [0.095, 0.86, 0],
      endPos: [0.095, 0.46, 0],
      startBone: 1,  // hips
      midBone: 18,   // leftUpperLeg
      endBone: 19,   // leftLowerLeg
    },
    true,
  );
  appendGeom(
    facePrim,
    new THREE.CylinderGeometry(0.044, 0.034, 0.38, 14, 8),
    [0.095, 0.27, 0],
    19,
    20,
    0.75,
    false,
    {
      startPos: [0.095, 0.46, 0],
      endPos: [0.095, 0.08, 0],
      startBone: 18, // leftUpperLeg
      midBone: 19,   // leftLowerLeg
      endBone: 20,   // leftFoot
    },
    true,
  );
  appendGeom(outfitPrim, new THREE.BoxGeometry(0.08, 0.07, 0.17), [0.095, 0.04, 0.045], 20, 21, 0.85);

  // Right Leg & Shoe
  appendGeom(
    facePrim,
    new THREE.CylinderGeometry(0.056, 0.045, 0.40, 14, 8),
    [-0.095, 0.66, 0],
    22,
    23,
    0.75,
    false,
    {
      startPos: [-0.095, 0.86, 0],
      endPos: [-0.095, 0.46, 0],
      startBone: 1,  // hips
      midBone: 22,   // rightUpperLeg
      endBone: 23,   // rightLowerLeg
    },
    true,
  );
  appendGeom(
    facePrim,
    new THREE.CylinderGeometry(0.044, 0.034, 0.38, 14, 8),
    [-0.095, 0.27, 0],
    23,
    24,
    0.75,
    false,
    {
      startPos: [-0.095, 0.46, 0],
      endPos: [-0.095, 0.08, 0],
      startBone: 22, // rightUpperLeg
      midBone: 23,   // rightLowerLeg
      endBone: 24,   // rightFoot
    },
    true,
  );
  appendGeom(outfitPrim, new THREE.BoxGeometry(0.08, 0.07, 0.17), [-0.095, 0.04, 0.045], 24, 25, 0.85);

  // Hair cap + Twin-tails (bound to spring bones!)
  appendGeom(hairPrim, new THREE.SphereGeometry(0.125, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.62), [0, 1.62, -0.015], 6);
  appendGeom(hairPrim, new THREE.ConeGeometry(0.05, 0.36, 12).rotateX(Math.PI), [0.135, 1.43, -0.05], 38, 39, 0.5);
  appendGeom(hairPrim, new THREE.ConeGeometry(0.05, 0.36, 12).rotateX(Math.PI), [-0.135, 1.43, -0.05], 40, 41, 0.5);

  // Build binary buffer for GLB
  const binChunks: Uint8Array[] = [];
  let binLength = 0;
  const bufferViews: Array<{ buffer: number; byteOffset: number; byteLength: number; target?: number }> = [];
  const accessors: Array<Record<string, unknown>> = [];

  const pushBufferView = (bytes: Uint8Array, target?: number): number => {
    const pad = (4 - (binLength % 4)) % 4;
    if (pad > 0) {
      binChunks.push(new Uint8Array(pad));
      binLength += pad;
    }
    const idx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: binLength,
      byteLength: bytes.byteLength,
      ...(target ? { target } : {}),
    });
    binChunks.push(bytes);
    binLength += bytes.byteLength;
    return idx;
  };

  const pushAccessor = (
    typed: ArrayBufferView,
    componentType: number,
    type: string,
    count: number,
    target?: number,
    min?: number[],
    max?: number[],
  ): number => {
    const bv = pushBufferView(
      new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength),
      target,
    );
    const accIdx = accessors.length;
    accessors.push({
      bufferView: bv,
      componentType,
      count,
      type,
      ...(min ? { min } : {}),
      ...(max ? { max } : {}),
    });
    return accIdx;
  };

  const computeMinMax3 = (arr: number[]): { min: number[]; max: number[] } => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < arr.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (arr[i + k] < min[k]) min[k] = arr[i + k];
        if (arr[i + k] > max[k]) max[k] = arr[i + k];
      }
    }
    return { min, max };
  };

  // Inverse Bind Matrices (column-major translation by -worldPos)
  const ibmArray = new Float32Array(joints.length * 16);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < joints.length; i++) {
    const [x, y, z] = joints[i].worldPos;
    m4.makeTranslation(-x, -y, -z);
    ibmArray.set(m4.elements, i * 16);
  }
  const ibmAccessor = pushAccessor(ibmArray, 5126, 'MAT4', joints.length);

  // Images
  const imgBv0 = pushBufferView(facePng);
  const imgBv1 = pushBufferView(outfitPng);
  const imgBv2 = pushBufferView(hairPng);

  // Primitives
  const buildPrimJson = (p: PrimBuffer) => {
    const posF = new Float32Array(p.positions);
    const normF = new Float32Array(p.normals);
    const uvF = new Float32Array(p.uvs);
    const jU16 = new Uint16Array(p.joints0);
    const wF = new Float32Array(p.weights0);
    const idxU16 = new Uint16Array(p.indices);

    const { min, max } = computeMinMax3(p.positions);
    const posAcc = pushAccessor(posF, 5126, 'VEC3', p.positions.length / 3, 34962, min, max);
    const normAcc = pushAccessor(normF, 5126, 'VEC3', p.normals.length / 3, 34962);
    const uvAcc = pushAccessor(uvF, 5126, 'VEC2', p.uvs.length / 2, 34962);
    const jAcc = pushAccessor(jU16, 5123, 'VEC4', p.joints0.length / 4, 34962);
    const wAcc = pushAccessor(wF, 5126, 'VEC4', p.weights0.length / 4, 34962);
    const idxAcc = pushAccessor(idxU16, 5123, 'SCALAR', p.indices.length, 34963);

    const targets: Array<{ POSITION: number }> = [];
    if (p.morphDeltas) {
      for (const deltaArr of p.morphDeltas) {
        const dMinMax = computeMinMax3(deltaArr);
        const dAcc = pushAccessor(
          new Float32Array(deltaArr),
          5126,
          'VEC3',
          deltaArr.length / 3,
          34962,
          dMinMax.min,
          dMinMax.max,
        );
        targets.push({ POSITION: dAcc });
      }
    }

    return {
      attributes: {
        POSITION: posAcc,
        NORMAL: normAcc,
        TEXCOORD_0: uvAcc,
        JOINTS_0: jAcc,
        WEIGHTS_0: wAcc,
      },
      indices: idxAcc,
      material: p.materialIndex,
      ...(targets.length > 0 ? { targets } : {}),
    };
  };

  const facePrimJson = buildPrimJson(facePrim);
  const outfitPrimJson = buildPrimJson(outfitPrim);
  const hairPrimJson = buildPrimJson(hairPrim);

  // Nodes: 0..joints.length-1 are joints, then FaceMesh node, then BodyMesh node
  const nodes: Array<Record<string, unknown>> = joints.map((j, idx) => {
    const children: number[] = [];
    joints.forEach((other, cIdx) => {
      if (other.parent === idx) children.push(cIdx);
    });
    const parentPos = j.parent >= 0 ? joints[j.parent].worldPos : [0, 0, 0];
    const relPos = [
      j.worldPos[0] - parentPos[0],
      j.worldPos[1] - parentPos[1],
      j.worldPos[2] - parentPos[2],
    ];
    return {
      name: j.name,
      translation: relPos,
      ...(children.length > 0 ? { children } : {}),
    };
  });

  const faceNodeIndex = nodes.length;
  nodes.push({
    name: 'FaceMesh',
    mesh: 0,
    skin: 0,
  });

  const bodyNodeIndex = nodes.length;
  nodes.push({
    name: 'BodyMesh',
    mesh: 1,
    skin: 0,
  });

  // Humanoid map
  const humanBones: Record<string, { node: number }> = {};
  joints.forEach((j, idx) => {
    if (j.vrmName) humanBones[j.vrmName] = { node: idx };
  });

  // Expressions map pointing directly to the FaceMesh node (single primitive with 12 morph targets)
  const presetExpressions: Record<string, unknown> = {};
  exprNames.forEach((name, idx) => {
    presetExpressions[name] = {
      isBinary: false,
      morphTargetBinds: [
        {
          node: faceNodeIndex,
          index: idx,
          weight: 1.0,
        },
      ],
    };
  });

  const gltfJson = {
    asset: {
      version: '2.0',
      generator: 'VRM2PMX Studio Sample Generator',
    },
    extensionsUsed: ['VRMC_vrm', 'VRMC_springBone'],
    scene: 0,
    scenes: [{ nodes: [0, faceNodeIndex, bodyNodeIndex] }],
    nodes,
    meshes: [
      {
        name: 'FaceMesh',
        primitives: [facePrimJson],
        extras: { targetNames: exprNames },
      },
      {
        name: 'BodyMesh',
        primitives: [outfitPrimJson, hairPrimJson],
      },
    ],
    skins: [
      {
        inverseBindMatrices: ibmAccessor,
        skeleton: 0,
        joints: joints.map((_, i) => i),
      },
    ],
    images: [
      { name: 'face_skin', mimeType: 'image/png', bufferView: imgBv0 },
      { name: 'clothing', mimeType: 'image/png', bufferView: imgBv1 },
      { name: 'hair', mimeType: 'image/png', bufferView: imgBv2 },
    ],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    textures: [
      { sampler: 0, source: 0 },
      { sampler: 0, source: 1 },
      { sampler: 0, source: 2 },
    ],
    materials: [
      {
        name: 'Face_Skin',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0.0,
          roughnessFactor: 0.72,
        },
      },
      {
        name: 'Clothing',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 1 },
          metallicFactor: 0.05,
          roughnessFactor: 0.65,
        },
        doubleSided: true,
      },
      {
        name: 'Hair',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 2 },
          metallicFactor: 0.1,
          roughnessFactor: 0.45,
        },
        doubleSided: true,
      },
    ],
    buffers: [{ byteLength: binLength }],
    bufferViews,
    accessors,
    extensions: {
      VRMC_vrm: {
        specVersion: '1.0',
        meta: {
          name: 'شخصية تجريبية (Aoi Sample)',
          version: '1.0',
          authors: ['VRM2PMX Studio'],
          licenseUrl: 'https://vrm.dev/licenses/1.0/',
        },
        humanoid: {
          humanBones,
        },
        expressions: {
          preset: presetExpressions,
        },
      },
      VRMC_springBone: {
        specVersion: '1.0',
        colliders: [
          {
            node: 6, // head
            shape: { sphere: { offset: [0, 0.08, 0], radius: 0.12 } },
          },
        ],
        colliderGroups: [{ name: 'HeadCollider', colliders: [0] }],
        springs: [
          {
            name: 'LeftHairSpring',
            joints: [
              { node: 38, hitRadius: 0.03, stiffness: 1.2, gravityPower: 0.3, dragForce: 0.4 },
              { node: 39, hitRadius: 0.03, stiffness: 0.9, gravityPower: 0.3, dragForce: 0.45 },
            ],
            colliderGroups: [0],
          },
          {
            name: 'RightHairSpring',
            joints: [
              { node: 40, hitRadius: 0.03, stiffness: 1.2, gravityPower: 0.3, dragForce: 0.4 },
              { node: 41, hitRadius: 0.03, stiffness: 0.9, gravityPower: 0.3, dragForce: 0.45 },
            ],
            colliderGroups: [0],
          },
        ],
      },
    },
  };

  // Assemble final GLB binary
  const jsonStr = JSON.stringify(gltfJson);
  const jsonRaw = new TextEncoder().encode(jsonStr);
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunkLen = jsonRaw.byteLength + jsonPad;

  const binPad = (4 - (binLength % 4)) % 4;
  const binChunkLen = binLength + binPad;

  const totalLen = 12 + 8 + jsonChunkLen + 8 + binChunkLen;
  const out = new ArrayBuffer(totalLen);
  const outView = new DataView(out);
  const outBytes = new Uint8Array(out);

  // Header
  outView.setUint32(0, 0x46546c67, true); // glTF
  outView.setUint32(4, 2, true);
  outView.setUint32(8, totalLen, true);

  // JSON chunk
  outView.setUint32(12, jsonChunkLen, true);
  outView.setUint32(16, 0x4e4f534a, true); // JSON
  outBytes.set(jsonRaw, 20);
  for (let i = 0; i < jsonPad; i++) outBytes[20 + jsonRaw.byteLength + i] = 0x20;

  // BIN chunk
  const binHeaderOffset = 20 + jsonChunkLen;
  outView.setUint32(binHeaderOffset, binChunkLen, true);
  outView.setUint32(binHeaderOffset + 4, 0x004e4942, true); // BIN
  let cursor = binHeaderOffset + 8;
  for (const chunk of binChunks) {
    outBytes.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  return out;
}
