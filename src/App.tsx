import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  X,
} from 'lucide-react';
import { MainToolbar } from './components/MainToolbar';
import {
  Viewport3D,
  type BoneEditMode,
  type CameraPreset,
} from './components/Viewport3D';
import { BoneListPanel } from './components/BoneListPanel';
import { DetailsInspectorPanel } from './components/DetailsInspectorPanel';
import { RigTestPanel } from './components/RigTestPanel';
import {
  createSampleVRMBuffer,
  importVRMFromArrayBuffer,
  type ImportedVRMResult,
} from './modules/VRMImporter';
import { analyzeVRMSkeleton } from './modules/VRMSkeletonAnalyzer';
import {
  applyRestPoseCorrection,
  DEFAULT_REST_POSE_OPTIONS,
} from './modules/RestPoseCorrector';
import {
  applyRigTestPoseToThreeSkeleton,
  detectRigDeformations,
  type ManualBoneRotationsDeg,
} from './modules/RigAnimationTester';
import {
  resetBonePositions,
  toggleBoneVisibility,
  updateBonePositionWithHierarchy,
} from './modules/BonePlacementEditor';
import { convertMaterialsAndTextures } from './modules/MaterialConverter';
import { convertVRMMorphs } from './modules/MorphConverter';
import { convertVRMSpringPhysics } from './modules/PhysicsConverter';
import { PMX_SCALE, buildPMXSkeleton } from './modules/PMXSkeletonBuilder';
import type { SourceMeshTransferInput } from './modules/SkinWeightTransfer';
import { validatePMXModel } from './modules/ModelValidator';
import { parsePMX } from './modules/PMXExporter';
import { exportModelPackageZip } from './modules/ZipExporter';
import {
  runConversionPipeline,
  type ConversionWorkerError,
  type ConversionWorkerProgress,
  type ConversionWorkerRequest,
  type ConversionWorkerResult,
} from './workers/conversionWorker';
import type {
  AuxiliaryBoneInfo,
  BoneMappingEntry,
  DeformationDetectionReport,
  ExtractedTexture,
  MeshTransferSummary,
  PMXBoneData,
  PMXMaterialData,
  PMXModelData,
  PMXMorphData,
  PhysicsSummary,
  RestPoseDiagnostics,
  RigTestPoseId,
  VRMAnalysisReport,
  VRMExpressionSummary,
  ValidationReport,
  Vec3,
} from './types/vrm2pmx';

type SideTab = 'bones' | 'appearance' | 'physics_validation' | 'rig_test';

function downloadUint8Array(bytes: Uint8Array, fileName: string, mime: string) {
  const safeCopy = new Uint8Array(bytes);
  const blob = new Blob([safeCopy], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function App() {
  const [imported, setImported] = useState<ImportedVRMResult | null>(null);
  const [analysis, setAnalysis] = useState<VRMAnalysisReport | null>(null);
  const [mappings, setMappings] = useState<BoneMappingEntry[]>([]);
  const [auxiliaryBones, setAuxiliaryBones] = useState<AuxiliaryBoneInfo[]>([]);
  const [nodeParentEntries, setNodeParentEntries] = useState<
    Array<[string, string | null]>
  >([]);

  const [materials, setMaterials] = useState<PMXMaterialData[]>([]);
  const [textures, setTextures] = useState<ExtractedTexture[]>([]);
  const [texturePaths, setTexturePaths] = useState<string[]>([]);

  const [morphs, setMorphs] = useState<PMXMorphData[]>([]);
  const [expressionSummaries, setExpressionSummaries] = useState<
    VRMExpressionSummary[]
  >([]);
  const [expressionWeights, setExpressionWeights] = useState<
    Record<string, number>
  >({});

  const [physicsSummary, setPhysicsSummary] = useState<PhysicsSummary | null>(
    null,
  );
  const [transferSummary, setTransferSummary] =
    useState<MeshTransferSummary | null>(null);

  const [pmxModel, setPmxModel] = useState<PMXModelData | null>(null);
  const [pmxBytes, setPmxBytes] = useState<Uint8Array | null>(null);
  const [validationReport, setValidationReport] =
    useState<ValidationReport | null>(null);

  // Rest-Pose A-Pose Correction & Rig Testing States
  const [restPoseEnabled, setRestPoseEnabled] = useState(
    DEFAULT_REST_POSE_OPTIONS.enabled,
  );
  const [targetArmDropDeg, setTargetArmDropDeg] = useState(
    DEFAULT_REST_POSE_OPTIONS.targetArmDropDeg,
  );
  const [restPoseDiagnostics, setRestPoseDiagnostics] =
    useState<RestPoseDiagnostics | null>(null);
  const [activeRigPose, setActiveRigPose] = useState<RigTestPoseId>('neutral');
  const [manualRigRotations, setManualRigRotations] =
    useState<ManualBoneRotationsDeg>({});
  const [deformationReport, setDeformationReport] =
    useState<DeformationDetectionReport | null>(null);
  const [renderSignal, setRenderSignal] = useState(0);

  // Viewport & Editor States
  const [selectedBoneId, setSelectedBoneId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState<BoneEditMode>('gizmo');
  const [propagateChildren, setPropagateChildren] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [showVRMSkeleton, setShowVRMSkeleton] = useState(true);
  const [showPMXSkeleton, setShowPMXSkeleton] = useState(true);
  const [showBoneNames, setShowBoneNames] = useState(false);
  const [skeletonMerged, setSkeletonMerged] = useState(false);
  const [mergedSkeletonHelper, setMergedSkeletonHelper] =
    useState<THREE.SkeletonHelper | null>(null);
  const [cameraPresetTrigger, setCameraPresetTrigger] = useState<{
    preset: CameraPreset;
    seq: number;
  } | null>(null);

  // UI Tabs & Busy/Notice States
  const [activeTab, setActiveTab] = useState<SideTab>('bones');
  const [busyState, setBusyState] = useState<{
    active: boolean;
    percent: number;
    message: string;
  }>({ active: false, percent: 0, message: '' });
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const texturesRef = useRef<ExtractedTexture[]>([]);
  texturesRef.current = textures;

  // Immutable raw bind-pose snapshot for drift-free rest-pose correction
  const rawSnapshotRef = useRef<{
    rawMappings: BoneMappingEntry[];
    rawAuxBones: AuxiliaryBoneInfo[];
    rawMeshes: SourceMeshTransferInput[];
    nodeParentMap: Map<string, string | null>;
    meshOriginals: Array<{
      skinIndex: Float32Array | null;
      skinWeight: Float32Array | null;
      skeleton: THREE.Skeleton | null;
      bindMatrix: THREE.Matrix4;
    }>;
  } | null>(null);
  const bakedMeshesRef = useRef<SourceMeshTransferInput[]>([]);

  const liveThreeRigRef = useRef<{
    threeBones: THREE.Bone[];
    restLocalPositions: THREE.Vector3[];
    pmxBones: PMXBoneData[];
    pmxRootObj: THREE.Group;
  } | null>(null);

  useEffect(() => {
    return () => {
      for (const t of texturesRef.current) {
        if (t.previewUrl) URL.revokeObjectURL(t.previewUrl);
      }
    };
  }, []);

  const syncBakedGeometryToThreeMeshes = useCallback(
    (res: ImportedVRMResult, bakedInputs: SourceMeshTransferInput[]) => {
      const snap = rawSnapshotRef.current;
      const vTmp = new THREE.Vector3();
      const nTmp = new THREE.Vector3();

      // Remove stale merged PMX root if switching back to pre-merge rest pose
      const oldPmxRoot = res.vrm.scene.getObjectByName('GeneratedPMXSkeletonRoot');
      if (oldPmxRoot) {
        res.vrm.scene.remove(oldPmxRoot);
      }
      liveThreeRigRef.current = null;

      res.vrm.scene.updateMatrixWorld(true);
      res.meshes.forEach((mesh, mIdx) => {
        const baked = bakedInputs[mIdx];
        if (!baked) return;
        const orig = snap?.meshOriginals[mIdx];
        const sk = mesh as THREE.SkinnedMesh;
        if (sk.isSkinnedMesh && orig?.skeleton) {
          if (orig.skinIndex) {
            mesh.geometry.setAttribute(
              'skinIndex',
              new THREE.Float32BufferAttribute(new Float32Array(orig.skinIndex), 4),
            );
          }
          if (orig.skinWeight) {
            mesh.geometry.setAttribute(
              'skinWeight',
              new THREE.Float32BufferAttribute(new Float32Array(orig.skinWeight), 4),
            );
          }
          sk.bind(orig.skeleton, orig.bindMatrix.clone());
          orig.skeleton.pose();
        }

        const bindMat =
          sk.isSkinnedMesh && sk.bindMatrix ? sk.bindMatrix : mesh.matrixWorld;
        const invBind = bindMat.clone().invert();
        const invNormalMat = new THREE.Matrix3().getNormalMatrix(invBind);

        const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute;
        const normAttr = mesh.geometry.attributes.normal as
          | THREE.BufferAttribute
          | undefined;
        const count = Math.min(posAttr.count, Math.floor(baked.positions.length / 3));

        for (let i = 0; i < count; i++) {
          vTmp
            .set(
              baked.positions[i * 3],
              baked.positions[i * 3 + 1],
              baked.positions[i * 3 + 2],
            )
            .applyMatrix4(invBind);
          posAttr.setXYZ(i, vTmp.x, vTmp.y, vTmp.z);

          if (normAttr) {
            nTmp
              .set(
                baked.normals[i * 3],
                baked.normals[i * 3 + 1],
                baked.normals[i * 3 + 2],
              )
              .applyMatrix3(invNormalMat)
              .normalize();
            normAttr.setXYZ(i, nTmp.x, nTmp.y, nTmp.z);
          }
        }
        posAttr.needsUpdate = true;
        if (normAttr) normAttr.needsUpdate = true;
        mesh.geometry.computeBoundingSphere();
      });

      setRenderSignal((s) => s + 1);
    },
    [],
  );

  const applyRestPoseState = useCallback(
    (
      res: ImportedVRMResult,
      enabled: boolean,
      armDropDeg: number,
    ) => {
      const snap = rawSnapshotRef.current;
      if (!snap) return;
      const corrected = applyRestPoseCorrection(
        snap.rawMappings,
        snap.rawAuxBones,
        snap.rawMeshes,
        snap.nodeParentMap,
        {
          enabled,
          targetArmDropDeg: armDropDeg,
          enforceSymmetry: true,
          alignKneeHint: true,
        },
      );
      bakedMeshesRef.current = corrected.meshes;
      setMappings(corrected.mappings);
      setAuxiliaryBones(corrected.auxiliaryBones);
      setRestPoseDiagnostics(corrected.diagnostics);
      setSkeletonMerged(false);
      setMergedSkeletonHelper(null);
      setActiveRigPose('neutral');
      setManualRigRotations({});
      setDeformationReport(null);
      syncBakedGeometryToThreeMeshes(res, corrected.meshes);
    },
    [syncBakedGeometryToThreeMeshes],
  );

  const processLoadedVRM = useCallback(
    async (res: ImportedVRMResult) => {
      // Cleanup previous texture preview URLs
      for (const t of texturesRef.current) {
        if (t.previewUrl) URL.revokeObjectURL(t.previewUrl);
      }

      const analyzed = analyzeVRMSkeleton(res.vrm);

      rawSnapshotRef.current = {
        rawMappings: analyzed.mappings,
        rawAuxBones: analyzed.auxiliaryBones,
        rawMeshes: res.transferInputs,
        nodeParentMap: analyzed.nodeParentMap,
        meshOriginals: res.meshes.map((mesh) => {
          const sk = mesh as THREE.SkinnedMesh;
          const si = mesh.geometry.attributes.skinIndex;
          const sw = mesh.geometry.attributes.skinWeight;
          return {
            skinIndex: si ? new Float32Array(si.array as ArrayLike<number>) : null,
            skinWeight: sw ? new Float32Array(sw.array as ArrayLike<number>) : null,
            skeleton: sk.isSkinnedMesh ? sk.skeleton : null,
            bindMatrix:
              sk.isSkinnedMesh && sk.bindMatrix
                ? sk.bindMatrix.clone()
                : mesh.matrixWorld.clone(),
          };
        }),
      };

      const corrected = applyRestPoseCorrection(
        analyzed.mappings,
        analyzed.auxiliaryBones,
        res.transferInputs,
        analyzed.nodeParentMap,
        {
          enabled: restPoseEnabled,
          targetArmDropDeg,
          enforceSymmetry: true,
          alignKneeHint: true,
        },
      );
      bakedMeshesRef.current = corrected.meshes;

      // Count surfaces per material for material conversion preview
      const surfaceCountByMat = new Map<number, number>();
      let totalVerts = 0;
      let totalTris = 0;
      for (const ti of corrected.meshes) {
        totalVerts += ti.positions.length / 3;
        for (const s of ti.materialSlices) {
          surfaceCountByMat.set(
            s.materialIndex,
            (surfaceCountByMat.get(s.materialIndex) ?? 0) + s.count,
          );
          totalTris += Math.floor(s.count / 3);
        }
      }

      const matConv = await convertMaterialsAndTextures(
        res.sourceMaterials,
        surfaceCountByMat,
      );

      const morphConv = convertVRMMorphs(res.vrm, res.morphContexts);

      const preSkel = buildPMXSkeleton(
        corrected.mappings,
        corrected.auxiliaryBones,
      );
      const physConv = convertVRMSpringPhysics(
        res.vrm,
        preSkel.bones,
        preSkel.vrmNodeNameToBoneIndex,
      );

      const boxSize = new THREE.Vector3();
      res.boundingBox.getSize(boxSize);

      setImported(res);
      setMappings(corrected.mappings);
      setAuxiliaryBones(corrected.auxiliaryBones);
      setRestPoseDiagnostics(corrected.diagnostics);
      setNodeParentEntries(Array.from(analyzed.nodeParentMap.entries()));
      setMaterials(matConv.materials);
      setTextures(matConv.textures);
      setTexturePaths(matConv.texturePaths);
      setMorphs(morphConv.morphs);
      setExpressionSummaries(morphConv.summaries);
      setExpressionWeights({});
      setPhysicsSummary(physConv.summary);
      setTransferSummary(null);
      setPmxModel(null);
      setPmxBytes(null);
      setValidationReport(null);
      setDeformationReport(null);
      setActiveRigPose('neutral');
      setManualRigRotations({});
      setSkeletonMerged(false);
      setMergedSkeletonHelper(null);
      setShowVRMSkeleton(!restPoseEnabled);
      setShowPMXSkeleton(true);
      setSelectedBoneId('waist');

      syncBakedGeometryToThreeMeshes(res, corrected.meshes);

      setAnalysis({
        fileName: res.fileName,
        fileSize: res.fileSize,
        vrmVersion: res.version,
        modelName: res.modelName,
        author: res.author,
        meshCount: res.meshes.length,
        vertexCount: totalVerts,
        triangleCount: totalTris,
        materialCount: matConv.materials.length,
        textureCount: matConv.textures.length,
        sourceBoneCount: analyzed.totalSourceNodes,
        detectedHumanoidCount: analyzed.detectedHumanoidCount,
        missingRequiredCount: analyzed.missingRequiredCount,
        fingerBonesDetected: analyzed.fingerBonesDetected,
        auxiliaryBoneCount: corrected.auxiliaryBones.length,
        expressionCount: morphConv.morphs.length,
        springChainCount: physConv.summary.springChainCount,
        boundingBoxSize: [boxSize.x, boxSize.y, boxSize.z],
      });
    },
    [restPoseEnabled, targetArmDropDeg, syncBakedGeometryToThreeMeshes],
  );

  const handleImportBuffer = useCallback(
    async (buffer: ArrayBuffer, fileName: string) => {
      setErrorBanner(null);
      setStatusNotice(null);
      setBusyState({
        active: true,
        percent: 25,
        message: `جاري تحليل ملف ${fileName}...`,
      });
      try {
        const res = await importVRMFromArrayBuffer(buffer, fileName);
        setBusyState({
          active: true,
          percent: 75,
          message: 'جاري اكتشاف العظام واستخراج المواد والتعابير...',
        });
        await processLoadedVRM(res);
        setStatusNotice(
          `تم استيراد الشخصية "${res.modelName}" (VRM ${res.version}) واكتشاف العظام تلقائياً.`,
        );
      } catch (err) {
        setErrorBanner(
          err instanceof Error
            ? err.message
            : 'حدث خطأ غير متوقع أثناء استيراد ملف VRM.',
        );
      } finally {
        setBusyState({ active: false, percent: 0, message: '' });
      }
    },
    [processLoadedVRM],
  );

  const handleImportFile = useCallback(
    async (file: File) => {
      const buf = await file.arrayBuffer();
      await handleImportBuffer(buf, file.name);
    },
    [handleImportBuffer],
  );

  const handleLoadSampleVRM = useCallback(async () => {
    setErrorBanner(null);
    setBusyState({
      active: true,
      percent: 15,
      message: 'جاري إنشاء وتحميل شخصية VRM 1.0 التجريبية...',
    });
    try {
      const buffer = await createSampleVRMBuffer();
      await handleImportBuffer(buffer, 'Aoi_Sample_v1.vrm');
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'فشل تحميل النموذج التجريبي.',
      );
      setBusyState({ active: false, percent: 0, message: '' });
    }
  }, [handleImportBuffer]);

  // Support ?autostart=1 for automated testing flows
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      void handleLoadSampleVRM();
    }
  }, [handleLoadSampleVRM]);

  const handleAutoDetectBones = useCallback(() => {
    if (!imported) return;
    const analyzed = analyzeVRMSkeleton(imported.vrm);
    if (rawSnapshotRef.current) {
      rawSnapshotRef.current.rawMappings = analyzed.mappings;
      rawSnapshotRef.current.rawAuxBones = analyzed.auxiliaryBones;
      rawSnapshotRef.current.nodeParentMap = analyzed.nodeParentMap;
    }
    setNodeParentEntries(Array.from(analyzed.nodeParentMap.entries()));
    applyRestPoseState(imported, restPoseEnabled, targetArmDropDeg);
    setStatusNotice(
      `تم إعادة اكتشاف ${analyzed.detectedHumanoidCount} عظمة بشرية و${analyzed.auxiliaryBones.length} عظمة شعر/ملحقات.`,
    );
  }, [imported, restPoseEnabled, targetArmDropDeg, applyRestPoseState]);

  const handleBonePositionChange = useCallback(
    (boneId: string, pos: Vec3) => {
      setMappings((prev) =>
        updateBonePositionWithHierarchy(prev, boneId, pos, propagateChildren),
      );
      setSkeletonMerged(false);
    },
    [propagateChildren],
  );

  const handleExpressionPreviewChange = useCallback(
    (expressionName: string, weight: number) => {
      setExpressionWeights((prev) => ({ ...prev, [expressionName]: weight }));
      const mgr = imported?.vrm.expressionManager;
      if (mgr) {
        mgr.setValue(expressionName, weight);
        mgr.update();
      }
      setRenderSignal((s) => s + 1);
    },
    [imported],
  );

  /**
   * MERGE SKELETON:
   * Executes skin weight transfer & PMX 2.0 binary serialization inside a Web Worker,
   * validates via independent binary parser & ModelValidator, and binds the live Three.js
   * SkinnedMeshes to the newly generated PMX skeleton while preserving visual appearance.
   */
  const handleMergeSkeleton = useCallback(async () => {
    if (!imported || !analysis) return;
    setErrorBanner(null);
    setStatusNotice(null);
    setBusyState({
      active: true,
      percent: 10,
      message: 'بدء دمج الهيكل العظمي ونقل أوزان الجلد...',
    });

    try {
      const meshesForTransfer =
        bakedMeshesRef.current.length > 0
          ? bakedMeshesRef.current
          : imported.transferInputs;

      // Ensure live Three.js geometry matches the exact baked meshes before rebinding
      syncBakedGeometryToThreeMeshes(imported, meshesForTransfer);

      // Build physics against final PMX bone layout
      const finalSkelPreview = buildPMXSkeleton(mappings, auxiliaryBones);
      const physConv = convertVRMSpringPhysics(
        imported.vrm,
        finalSkelPreview.bones,
        finalSkelPreview.vrmNodeNameToBoneIndex,
      );
      setPhysicsSummary(physConv.summary);

      const workerReq: ConversionWorkerRequest = {
        type: 'convert',
        modelName: analysis.modelName,
        modelNameEn: analysis.modelName,
        mappings,
        auxiliaryBones,
        meshes: meshesForTransfer,
        nodeParentEntries,
        materials,
        texturePaths,
        morphs,
        rigidBodies: physConv.rigidBodies,
        joints: physConv.joints,
      };

      const workerResult = await new Promise<Omit<ConversionWorkerResult, 'type'>>(
        (resolve, reject) => {
          if (typeof Worker !== 'undefined') {
            try {
              const worker = new Worker(
                new URL('./workers/conversionWorker.ts', import.meta.url),
                { type: 'module' },
              );
              worker.onmessage = (
                ev: MessageEvent<
                  | ConversionWorkerProgress
                  | ConversionWorkerResult
                  | ConversionWorkerError
                >,
              ) => {
                const msg = ev.data;
                if (msg.type === 'progress') {
                  setBusyState({
                    active: true,
                    percent: msg.percent,
                    message: msg.stageArabic,
                  });
                } else if (msg.type === 'done') {
                  worker.terminate();
                  resolve(msg);
                } else if (msg.type === 'error') {
                  worker.terminate();
                  reject(new Error(msg.message));
                }
              };
              worker.onerror = () => {
                worker.terminate();
                // Fallback to synchronous execution if worker fails to spawn
                resolve(
                  runConversionPipeline(workerReq, (percent, stageArabic) =>
                    setBusyState({ active: true, percent, message: stageArabic }),
                  ),
                );
              };
              worker.postMessage(workerReq);
              return;
            } catch {
              // Fallback below
            }
          }
          resolve(
            runConversionPipeline(workerReq, (percent, stageArabic) =>
              setBusyState({ active: true, percent, message: stageArabic }),
            ),
          );
        },
      );

      // Verify generated PMX binary with independent parser before accepting
      const parsedCheck = parsePMX(workerResult.pmxBytes);
      if (parsedCheck.bytesRead !== parsedCheck.totalBytes) {
        throw new Error('فشل التحقق الثنائي من ملف PMX الناتج.');
      }

      // Remove any previous merged skeleton root before adding fresh one
      const prevRoot = imported.vrm.scene.getObjectByName('GeneratedPMXSkeletonRoot');
      if (prevRoot) {
        imported.vrm.scene.remove(prevRoot);
      }

      // Bind Three.js scene SkinnedMeshes to the newly generated PMX skeleton
      // (keeping A-Pose corrected visual bind pose identical!)
      const threePmxBones: THREE.Bone[] = workerResult.pmxModel.bones.map(
        (b) => {
          const tb = new THREE.Bone();
          tb.name = b.name;
          return tb;
        },
      );
      const pmxRootObj = new THREE.Group();
      pmxRootObj.name = 'GeneratedPMXSkeletonRoot';

      const worldPosByIdx = workerResult.pmxModel.bones.map(
        (b) =>
          new THREE.Vector3(
            b.position[0] / PMX_SCALE,
            b.position[1] / PMX_SCALE,
            -b.position[2] / PMX_SCALE,
          ),
      );

      const restLocalPositions: THREE.Vector3[] = [];
      workerResult.pmxModel.bones.forEach((b, idx) => {
        const tb = threePmxBones[idx];
        if (b.parentIndex >= 0 && b.parentIndex < threePmxBones.length) {
          threePmxBones[b.parentIndex].add(tb);
          tb.position.copy(worldPosByIdx[idx]).sub(worldPosByIdx[b.parentIndex]);
        } else {
          pmxRootObj.add(tb);
          tb.position.copy(worldPosByIdx[idx]);
        }
        restLocalPositions.push(tb.position.clone());
      });

      pmxRootObj.updateMatrixWorld(true);

      // Update each SkinnedMesh to use the new PMX skeleton and transferred normalized weights
      imported.meshes.forEach((mesh, mIdx) => {
        const skinned = mesh as THREE.SkinnedMesh;
        if (!skinned.isSkinnedMesh) return;

        const mappedIndices = workerResult.perMeshMappedSkinIndices[mIdx];
        const mappedWeights = workerResult.perMeshMappedSkinWeights[mIdx];
        if (mappedIndices && mappedWeights) {
          mesh.geometry.setAttribute(
            'skinIndex',
            new THREE.Float32BufferAttribute(mappedIndices, 4),
          );
          mesh.geometry.setAttribute(
            'skinWeight',
            new THREE.Float32BufferAttribute(mappedWeights, 4),
          );
        }

        // Recalculate inverse bind matrices in mesh bind space: boneInverse = bone.matrixWorld^-1 * bindMatrix
        const bindMat = mesh.matrixWorld.clone();
        const boneInverses = threePmxBones.map((tb) =>
          tb.matrixWorld.clone().invert().multiply(bindMat),
        );
        const meshSkel = new THREE.Skeleton(threePmxBones, boneInverses);
        skinned.bind(meshSkel, bindMat);
      });

      imported.vrm.scene.add(pmxRootObj);
      const pmxHelper = new THREE.SkeletonHelper(pmxRootObj);
      (pmxHelper.material as THREE.LineBasicMaterial).color.setHex(0x10b981);
      (pmxHelper.material as THREE.LineBasicMaterial).depthTest = false;
      pmxHelper.renderOrder = 8;

      liveThreeRigRef.current = {
        threeBones: threePmxBones,
        restLocalPositions,
        pmxBones: workerResult.pmxModel.bones,
        pmxRootObj,
      };

      const report = validatePMXModel(
        workerResult.pmxModel,
        mappings,
        textures,
        {
          reassignedVertices: workerResult.summary.reassignedVertices,
          normalizedVertices: workerResult.summary.normalizedVertices,
        },
      );
      const deformCheck = detectRigDeformations(workerResult.pmxModel);

      setPmxModel(workerResult.pmxModel);
      setPmxBytes(workerResult.pmxBytes);
      setTransferSummary(workerResult.summary);
      setValidationReport(report);
      setDeformationReport(deformCheck);
      setActiveRigPose('neutral');
      setManualRigRotations({});
      setMergedSkeletonHelper(pmxHelper);
      setSkeletonMerged(true);
      setShowVRMSkeleton(false);
      setShowPMXSkeleton(true);
      setRenderSignal((s) => s + 1);
      setStatusNotice(
        `تم دمج الهيكل العظمي بنجاح (${workerResult.pmxModel.bones.length} عظمة، ${workerResult.summary.vertexCount} نقطة).`,
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'فشل دمج الهيكل العظمي.',
      );
    } finally {
      setBusyState({ active: false, percent: 0, message: '' });
    }
  }, [
    imported,
    analysis,
    mappings,
    auxiliaryBones,
    nodeParentEntries,
    materials,
    texturePaths,
    morphs,
    textures,
    syncBakedGeometryToThreeMeshes,
  ]);

  const applyLivePose = useCallback(
    (
      poseId: RigTestPoseId,
      manual: ManualBoneRotationsDeg,
      timeSec = 0,
    ) => {
      const rig = liveThreeRigRef.current;
      if (!rig) return;
      applyRigTestPoseToThreeSkeleton(
        rig.threeBones,
        rig.restLocalPositions,
        rig.pmxBones,
        poseId,
        timeSec,
        manual,
      );
      rig.pmxRootObj.updateMatrixWorld(true);
    },
    [],
  );

  const handleSelectRigPose = useCallback(
    (poseId: RigTestPoseId) => {
      setActiveRigPose(poseId);
      if (poseId === 'neutral') {
        setManualRigRotations({});
        applyLivePose('neutral', {}, 0);
      } else {
        applyLivePose(poseId, manualRigRotations, 0);
      }
      setRenderSignal((s) => s + 1);
    },
    [applyLivePose, manualRigRotations],
  );

  const handleUpdateManualRigRotation = useCallback(
    (boneName: string, eulerDeg: Vec3) => {
      const next: ManualBoneRotationsDeg = {
        ...manualRigRotations,
        [boneName]: eulerDeg,
      };
      setManualRigRotations(next);
      applyLivePose(activeRigPose, next, 0);
      setRenderSignal((s) => s + 1);
    },
    [activeRigPose, manualRigRotations, applyLivePose],
  );

  const handleResetRigToNeutral = useCallback(() => {
    setActiveRigPose('neutral');
    setManualRigRotations({});
    applyLivePose('neutral', {}, 0);
    setRenderSignal((s) => s + 1);
  }, [applyLivePose]);

  const handleAnimationTick = useCallback(
    (timeSec: number) => {
      applyLivePose(activeRigPose, manualRigRotations, timeSec);
    },
    [activeRigPose, manualRigRotations, applyLivePose],
  );

  const handleRunDeformationCheck = useCallback(() => {
    if (!pmxModel) return;
    const report = detectRigDeformations(pmxModel);
    setDeformationReport(report);
    if (report.passed) {
      setStatusNotice('اكتمل فحص التشوهات التلقائي: الهيكل العظمي ونظام IK سليمان.');
    }
  }, [pmxModel]);

  const handleValidateModel = useCallback(() => {
    if (!pmxModel) {
      // Run pre-merge skeleton preview validation
      const previewSkel = buildPMXSkeleton(mappings, auxiliaryBones);
      const previewReport = validatePMXModel(
        {
          modelName: analysis?.modelName || 'Model',
          modelNameEn: 'Model',
          comment: '',
          commentEn: '',
          vertices: [],
          indices: [],
          textures: texturePaths,
          materials,
          bones: previewSkel.bones,
          morphs,
          displayFrames: [],
          rigidBodies: [],
          joints: [],
        },
        mappings,
        textures,
      );
      setValidationReport(previewReport);
      setActiveTab('physics_validation');
      setStatusNotice('يرجى الضغط على "دمج الهيكل العظمي" لإتمام نقل الأوزان قبل التصدير.');
      return;
    }

    const report = validatePMXModel(
      pmxModel,
      mappings,
      textures,
      transferSummary
        ? {
            reassignedVertices: transferSummary.reassignedVertices,
            normalizedVertices: transferSummary.normalizedVertices,
          }
        : undefined,
    );
    setValidationReport(report);
    setActiveTab('physics_validation');
  }, [
    pmxModel,
    mappings,
    auxiliaryBones,
    analysis,
    texturePaths,
    materials,
    morphs,
    textures,
    transferSummary,
  ]);

  const handleExportPMX = useCallback(() => {
    if (!pmxModel || !pmxBytes) {
      setErrorBanner('يرجى دمج الهيكل العظمي وفحص الشخصية قبل تصدير PMX.');
      return;
    }
    const report = validatePMXModel(pmxModel, mappings, textures);
    setValidationReport(report);
    if (!report.valid) {
      setActiveTab('physics_validation');
      setErrorBanner(
        'تم إيقاف التصدير لوجود أخطاء حرجة في فحص الشخصية. راجع تبويب الفحص لإصلاحها.',
      );
      return;
    }

    const safeName =
      (pmxModel.modelNameEn || pmxModel.modelName || 'Character')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/_+/g, '_') || 'Character';
    downloadUint8Array(pmxBytes, `${safeName}.pmx`, 'application/octet-stream');
    setStatusNotice(`تم تصدير ملف ${safeName}.pmx (PMX 2.0) بنجاح.`);
  }, [pmxModel, pmxBytes, mappings, textures]);

  const handleExportZip = useCallback(async () => {
    if (!pmxModel || !pmxBytes) {
      setErrorBanner('يرجى دمج الهيكل العظمي قبل تصدير الحزمة المضغوطة.');
      return;
    }
    const report = validatePMXModel(pmxModel, mappings, textures);
    setValidationReport(report);
    if (!report.valid) {
      setActiveTab('physics_validation');
      setErrorBanner(
        'تم إيقاف التصدير لوجود أخطاء حرجة في فحص الشخصية.',
      );
      return;
    }

    setBusyState({
      active: true,
      percent: 50,
      message: 'جاري تجميع ملف PMX والخامات في أرشيف ZIP...',
    });
    try {
      const zipBytes = await exportModelPackageZip(pmxModel, textures, pmxBytes);
      const safeName =
        (pmxModel.modelNameEn || pmxModel.modelName || 'Character')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .replace(/_+/g, '_') || 'Character';
      downloadUint8Array(zipBytes, `${safeName}_MMD.zip`, 'application/zip');
      setStatusNotice(`تم تصدير الحزمة الكاملة ${safeName}_MMD.zip بنجاح.`);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'فشل إنشاء الأرشيف المضغوط ZIP.',
      );
    } finally {
      setBusyState({ active: false, percent: 0, message: '' });
    }
  }, [pmxModel, pmxBytes, mappings, textures]);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#0e1217] text-slate-100">
      {/* Top Toolbar */}
      <MainToolbar
        hasModel={Boolean(imported)}
        skeletonMerged={skeletonMerged}
        isBusy={busyState.active}
        editModeActive={editMode === 'gizmo' || editMode === 'pickOnMesh'}
        onImportFile={handleImportFile}
        onLoadSampleVRM={handleLoadSampleVRM}
        onAutoDetectBones={handleAutoDetectBones}
        onToggleBoneEdit={() =>
          setEditMode((m) => (m === 'gizmo' ? 'select' : 'gizmo'))
        }
        onMergeSkeleton={handleMergeSkeleton}
        onValidateModel={handleValidateModel}
        onExportPMX={handleExportPMX}
        onExportZip={handleExportZip}
      />

      {/* Alerts / Progress Bar */}
      {(errorBanner || statusNotice || busyState.active) && (
        <div className="px-4 py-2 bg-[#141920] border-b border-white/10 flex items-center justify-between gap-4 text-xs shrink-0">
          {busyState.active ? (
            <div className="flex items-center gap-3 w-full">
              <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
              <span className="text-slate-200">{busyState.message}</span>
              <div className="flex-1 max-w-xs h-1.5 bg-[#0f1318] rounded-full overflow-hidden">
                <div
                  className="h-full bg-sky-500 transition-all duration-200"
                  style={{ width: `${busyState.percent}%` }}
                />
              </div>
              <span className="font-mono-num text-sky-300">{busyState.percent}%</span>
            </div>
          ) : errorBanner ? (
            <div className="flex items-center justify-between w-full text-rose-200">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{errorBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                aria-label="إغلاق التنبيه"
                className="p-1 hover:bg-white/10 rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between w-full text-emerald-200">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{statusNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setStatusNotice(null)}
                aria-label="إغلاق الإشعار"
                className="p-1 hover:bg-white/10 rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Split Workspace: Side Inspector + 3D Viewport */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Side Inspector Panel (Fixed 390px on desktop) */}
        <aside className="w-full lg:w-[400px] h-[44vh] lg:h-full bg-[#151a22] border-b lg:border-b-0 lg:border-l border-white/10 flex flex-col shrink-0 overflow-hidden">
          {/* Model Metadata Summary Strip */}
          {analysis && (
            <div className="px-3.5 py-2.5 bg-[#12161d] border-b border-white/10 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-white truncate">
                  {analysis.modelName}
                </h2>
                <span className="text-[11px] font-mono-num text-sky-400 shrink-0">
                  VRM {analysis.vrmVersion}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 font-mono-num">
                <span>{analysis.vertexCount.toLocaleString()} نقطة</span>
                <span>·</span>
                <span>{analysis.triangleCount.toLocaleString()} مثلث</span>
                <span>·</span>
                <span>{analysis.detectedHumanoidCount} عظمة</span>
                <span>·</span>
                <span>{analysis.textureCount} خامة</span>
                <span>·</span>
                <span>{analysis.expressionCount} تعبير</span>
              </div>
            </div>
          )}

          {/* Inspector Section Tabs */}
          <nav
            aria-label="أقسام المحرر"
            className="grid grid-cols-4 gap-1 p-1.5 bg-[#10141a] border-b border-white/10 shrink-0"
          >
            <button
              type="button"
              onClick={() => setActiveTab('bones')}
              className={`py-1.5 px-1.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'bones'
                  ? 'bg-[#1f2733] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              العظام
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('rig_test')}
              className={`py-1.5 px-1.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'rig_test'
                  ? 'bg-[#1f2733] text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              اختبار الحركة
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('appearance')}
              className={`py-1.5 px-1.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'appearance'
                  ? 'bg-[#1f2733] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              المظهر
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('physics_validation')}
              className={`py-1.5 px-1.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'physics_validation'
                  ? 'bg-[#1f2733] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              الفحص
            </button>
          </nav>

          {/* Active Inspector Content */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {activeTab === 'bones' ? (
              <BoneListPanel
                mappings={mappings}
                auxiliaryBones={auxiliaryBones}
                selectedBoneId={selectedBoneId}
                editMode={editMode}
                propagateChildren={propagateChildren}
                restPoseDiagnostics={restPoseDiagnostics}
                restPoseEnabled={restPoseEnabled}
                targetArmDropDeg={targetArmDropDeg}
                onToggleRestPose={(enabled) => {
                  setRestPoseEnabled(enabled);
                  if (imported) applyRestPoseState(imported, enabled, targetArmDropDeg);
                }}
                onChangeArmDropDeg={(deg) => {
                  setTargetArmDropDeg(deg);
                  if (imported && restPoseEnabled) {
                    applyRestPoseState(imported, restPoseEnabled, deg);
                  }
                }}
                onSelectBone={(id) => setSelectedBoneId(id)}
                onEditBonePosition={(id, mode) => {
                  setSelectedBoneId(id);
                  setEditMode(mode);
                }}
                onUpdateBoneCoords={handleBonePositionChange}
                onToggleBoneVisibility={(id) =>
                  setMappings((prev) => toggleBoneVisibility(prev, id))
                }
                onToggleForceCreate={(id) =>
                  setMappings((prev) =>
                    prev.map((m) =>
                      m.id === id ? { ...m, forceCreate: !m.forceCreate } : m,
                    ),
                  )
                }
                onResetBonePosition={(id) =>
                  setMappings((prev) => resetBonePositions(prev, id))
                }
                onTogglePropagateChildren={() =>
                  setPropagateChildren((v) => !v)
                }
              />
            ) : activeTab === 'rig_test' ? (
              <RigTestPanel
                hasModel={Boolean(imported)}
                skeletonMerged={skeletonMerged}
                pmxBones={pmxModel?.bones ?? []}
                activePose={activeRigPose}
                manualRotations={manualRigRotations}
                deformationReport={deformationReport}
                onSelectPose={handleSelectRigPose}
                onUpdateManualRotation={handleUpdateManualRigRotation}
                onResetToNeutral={handleResetRigToNeutral}
                onRunDeformationCheck={handleRunDeformationCheck}
                onRequestMerge={handleMergeSkeleton}
              />
            ) : (
              <DetailsInspectorPanel
                activeSection={activeTab}
                analysis={analysis}
                expressions={expressionSummaries}
                expressionWeights={expressionWeights}
                materials={materials}
                textures={textures}
                physicsSummary={physicsSummary}
                transferSummary={transferSummary}
                validationReport={validationReport}
                onExpressionPreviewChange={handleExpressionPreviewChange}
                onRunValidation={handleValidateModel}
              />
            )}
          </div>
        </aside>

        {/* Main 3D Viewport */}
        <main className="flex-1 min-w-0 min-h-0 relative">
          <Viewport3D
            vrm={imported?.vrm ?? null}
            meshes={imported?.meshes ?? []}
            mappings={mappings}
            auxiliaryBones={auxiliaryBones}
            selectedBoneId={selectedBoneId}
            editMode={editMode}
            wireframe={wireframe}
            showVRMSkeleton={showVRMSkeleton}
            showPMXSkeleton={showPMXSkeleton}
            showBoneNames={showBoneNames}
            skeletonMerged={skeletonMerged}
            mergedSkeletonHelper={mergedSkeletonHelper}
            hideEditGizmos={skeletonMerged && activeTab === 'rig_test'}
            isAnimatingPose={skeletonMerged && activeRigPose === 'full_body_test'}
            renderSignal={renderSignal}
            onAnimationTick={handleAnimationTick}
            cameraPresetTrigger={cameraPresetTrigger}
            onSelectBone={(id) => setSelectedBoneId(id)}
            onBonePositionChange={handleBonePositionChange}
            onCameraPreset={(preset) =>
              setCameraPresetTrigger((prev) => ({
                preset,
                seq: (prev?.seq ?? 0) + 1,
              }))
            }
            onToggleWireframe={() => setWireframe((v) => !v)}
            onToggleVRMSkeleton={() => setShowVRMSkeleton((v) => !v)}
            onTogglePMXSkeleton={() => setShowPMXSkeleton((v) => !v)}
            onToggleBoneNames={() => setShowBoneNames((v) => !v)}
            onSetEditMode={(mode) => setEditMode(mode)}
            onDropVRMFile={handleImportFile}
          />
        </main>
      </div>
    </div>
  );
}
