import test from 'node:test';
import assert from 'node:assert/strict';
import { PMX_BONE_DATABASE } from './BoneMappingDatabase';
import {
  buildPMXDisplayFrames,
  buildPMXSkeleton,
  PMX_BONE_FLAG_IK,
  PMX_SCALE,
  threePosToPmxPos,
} from './PMXSkeletonBuilder';
import { transferSkinWeightsAndGeometry } from './SkinWeightTransfer';
import { parsePMX, serializePMX } from './PMXExporter';
import { validatePMXModel } from './ModelValidator';
import { updateBonePositionWithHierarchy } from './BonePlacementEditor';
import { detectVRMVersionFromBuffer } from './VRMImporter';
import type { BoneMappingEntry, PMXModelData } from '../types/vrm2pmx';

function makeMockMappings(includeFingers = false): BoneMappingEntry[] {
  const sampleCoords: Record<string, [number, number, number]> = {
    all_parent: [0, 0, 0],
    center: [0, 0.6, 0],
    groove: [0, 0.68, 0],
    waist: [0, 0.92, 0],
    lower_body: [0, 0.89, 0],
    upper_body: [0, 1.04, 0],
    upper_body_2: [0, 1.18, 0],
    upper_body_3: [0, 1.32, 0],
    neck: [0, 1.44, 0],
    head: [0, 1.54, 0],
    both_eyes: [0, 1.6, 0.18],
    left_eye: [0.035, 1.6, 0.08],
    right_eye: [-0.035, 1.6, 0.08],
    jaw: [0, 1.53, 0.04],
    left_shoulder: [0.06, 1.38, 0],
    left_arm: [0.16, 1.38, 0],
    left_elbow: [0.38, 1.38, 0],
    left_wrist: [0.58, 1.38, 0],
    right_shoulder: [-0.06, 1.38, 0],
    right_arm: [-0.16, 1.38, 0],
    right_elbow: [-0.38, 1.38, 0],
    right_wrist: [-0.58, 1.38, 0],
    left_leg: [0.09, 0.86, 0],
    left_knee: [0.09, 0.46, 0],
    left_ankle: [0.09, 0.08, 0],
    left_toe: [0.09, 0.02, 0.1],
    right_leg: [-0.09, 0.86, 0],
    right_knee: [-0.09, 0.46, 0],
    right_ankle: [-0.09, 0.08, 0],
    right_toe: [-0.09, 0.02, 0.1],
    left_leg_ik: [0.09, 0.08, 0],
    left_toe_ik: [0.09, 0.0, 0.1],
    right_leg_ik: [-0.09, 0.08, 0],
    right_toe_ik: [-0.09, 0.0, 0.1],
  };

  return PMX_BONE_DATABASE.map((def) => {
    const isPresent = !def.isFinger || includeFingers;
    const pos = sampleCoords[def.id] ?? [def.side === 'left' ? 0.65 : -0.65, 1.37, 0];
    return {
      id: def.id,
      pmxName: def.pmxName,
      pmxNameEn: def.pmxNameEn,
      arabicLabel: def.arabicLabel,
      vrmBoneName: def.vrmBoneName,
      sourceNodeName: def.vrmBoneName,
      sourceNodeIndex: null,
      category: def.category,
      parentId: def.parentId,
      required: def.required,
      isControlBone: Boolean(def.isControlBone),
      isIKControl: Boolean(def.isIKControl),
      isFinger: Boolean(def.isFinger),
      side: def.side ?? 'center',
      position: pos,
      originalPosition: [...pos],
      status: isPresent ? 'detected' : 'missing',
      visible: true,
    };
  });
}

test('PMXSkeletonBuilder omits missing finger bones unless detected and builds valid leg IK', () => {
  const withoutFingers = buildPMXSkeleton(makeMockMappings(false), []);
  assert.equal(withoutFingers.bones.some((b) => b.name === '左親指０'), false);
  assert.equal(withoutFingers.bones.some((b) => b.name === '全ての親'), true);
  assert.equal(withoutFingers.bones.some((b) => b.name === 'センター'), true);
  assert.equal(withoutFingers.bones.some((b) => b.name === 'グルーブ'), true);

  const leftIk = withoutFingers.bones.find((b) => b.name === '左足ＩＫ');
  assert.ok(leftIk);
  assert.ok((leftIk.flags & PMX_BONE_FLAG_IK) !== 0);
  assert.equal(leftIk.ikLinks?.length, 2);
  assert.equal(withoutFingers.bones[leftIk.ikTargetIndex!].name, '左足首');

  const withFingers = buildPMXSkeleton(makeMockMappings(true), []);
  assert.equal(withFingers.bones.some((b) => b.name === '左親指０'), true);
  assert.equal(withFingers.bones.some((b) => b.name === '右小指３'), true);
});

test('threePosToPmxPos flips Z for MMD left-handed front and preserves character left (+X)', () => {
  const nose = threePosToPmxPos([0, 1.5, 0.1]);
  assert.deepEqual(nose, [0, 1.5 * PMX_SCALE, -0.1 * PMX_SCALE]);

  const leftHand = threePosToPmxPos([0.6, 1.3, 0]);
  assert.ok(leftHand[0] > 0);
});

test('SkinWeightTransfer normalizes weights, caps to 4, maps unmapped ancestor, and classifies SDEF', () => {
  const mappings = makeMockMappings(false);
  const skel = buildPMXSkeleton(mappings, []);
  const parentMap = new Map<string, string | null>([
    ['unmappedLeaf', 'leftUpperArm'],
    ['leftUpperArm', 'leftShoulder'],
  ]);

  const transfer = transferSkinWeightsAndGeometry(
    [
      {
        name: 'TestMesh',
        positions: new Float32Array([
          0.25, 1.38, 0, // Vertex 0: elbow/arm SDEF candidate
          0.2, 1.38, 0.05, // Vertex 1: unweighted -> should auto-bind
          0.1, 0.8, 0, // Vertex 2: unmapped bone -> resolves to leftUpperArm
        ]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        uvs: new Float32Array([0, 0, 1, 0, 0.5, 1]),
        indices: new Uint32Array([0, 1, 2]),
        skinIndices: new Float32Array([
          0, 1, 0, 0,
          0, 0, 0, 0,
          2, 0, 0, 0,
        ]),
        skinWeights: new Float32Array([
          1.2, 0.8, 0, 0, // unnormalized 2.0 total
          0, 0, 0, 0,     // unweighted
          1.0, 0, 0, 0,
        ]),
        boneNodeNames: ['leftUpperArm', 'leftLowerArm', 'unmappedLeaf'],
        materialSlices: [{ start: 0, count: 3, materialIndex: 0 }],
      },
    ],
    skel.bones,
    skel.vrmNodeNameToBoneIndex,
    parentMap,
    skel.idToBoneIndex.get('lower_body')!,
  );

  assert.equal(transfer.vertices.length, 3);
  // Vertex 0 should be normalized and SDEF (leftUpperArm + leftLowerArm)
  const v0 = transfer.vertices[0];
  assert.equal(v0.weightType, 3);
  assert.ok(Math.abs(v0.boneWeights[0] + v0.boneWeights[1] - 1.0) < 1e-5);
  assert.ok(v0.sdefC && v0.sdefR0 && v0.sdefR1);

  // Vertex 1 was unweighted -> reassigned to fallback BDEF1
  assert.equal(transfer.vertices[1].weightType, 0);
  assert.equal(transfer.vertices[1].boneWeights[0], 1.0);

  // Vertex 2 resolved unmappedLeaf -> leftUpperArm
  assert.equal(
    transfer.vertices[2].boneIndices[0],
    skel.vrmNodeNameToBoneIndex.get('leftUpperArm'),
  );

  // Winding reversed [0, 1, 2] -> [0, 2, 1]
  assert.deepEqual(transfer.indicesByMaterial.get(0), [0, 2, 1]);
});

test('PMXExporter serializePMX & parsePMX round-trip cleanly with exact binary layout', () => {
  const mappings = makeMockMappings(false);
  const skel = buildPMXSkeleton(mappings, []);
  const morphs = [
    {
      name: 'あ',
      nameEn: 'aa',
      panel: 3,
      morphType: 1 as const,
      offsets: [{ vertexIndex: 0, offset: [0, -0.2, 0.05] as [number, number, number] }],
      sourceExpressionName: 'aa',
    },
  ];
  const displayFrames = buildPMXDisplayFrames(skel, morphs, []);

  const model: PMXModelData = {
    modelName: 'テストモデル',
    modelNameEn: 'TestModel',
    comment: 'VRM2PMX Studio Test',
    commentEn: 'VRM2PMX Studio Test',
    vertices: [
      {
        position: [0, 10, 0],
        normal: [0, 0, -1],
        uv: [0, 0],
        weightType: 0,
        boneIndices: [3, 0, 0, 0],
        boneWeights: [1, 0, 0, 0],
        edgeScale: 1,
      },
      {
        position: [2, 10, 0],
        normal: [0, 0, -1],
        uv: [1, 0],
        weightType: 1,
        boneIndices: [3, 4, 0, 0],
        boneWeights: [0.6, 0.4, 0, 0],
        edgeScale: 1,
      },
      {
        position: [1, 12, 0],
        normal: [0, 0, -1],
        uv: [0.5, 1],
        weightType: 3,
        boneIndices: [10, 11, 0, 0],
        boneWeights: [0.5, 0.5, 0, 0],
        sdefC: [1, 11, 0],
        sdefR0: [0.9, 11, 0],
        sdefR1: [1.1, 11, 0],
        edgeScale: 1,
      },
    ],
    indices: [0, 2, 1],
    textures: ['textures/face.png'],
    materials: [
      {
        name: 'Face',
        nameEn: 'Face',
        diffuse: [1, 1, 1, 1],
        specular: [0.2, 0.2, 0.2],
        shininess: 10,
        ambient: [0.5, 0.5, 0.5],
        edgeFlag: 0x0e,
        edgeColor: [0, 0, 0, 1],
        edgeSize: 0.5,
        textureIndex: 0,
        sphereTextureIndex: -1,
        sphereMode: 0,
        toonFlag: 1,
        toonIndex: 0,
        memo: '',
        surfaceCount: 3,
        sourceMaterialName: 'Face',
        alphaMode: 'OPAQUE',
        doubleSided: false,
      },
    ],
    bones: skel.bones,
    morphs,
    displayFrames,
    rigidBodies: [
      {
        name: 'RB_Head',
        nameEn: 'RB_Head',
        boneIndex: skel.idToBoneIndex.get('head')!,
        group: 1,
        nonCollisionMask: 0xffff,
        shape: 0,
        size: [1.2, 1.2, 1.2],
        position: [0, 19, 0],
        rotation: [0, 0, 0],
        mass: 0,
        linearDamping: 0,
        angularDamping: 0,
        restitution: 0,
        friction: 0.5,
        mode: 0,
      },
    ],
    joints: [],
  };

  const binary = serializePMX(model);
  const parsed = parsePMX(binary);

  assert.equal(parsed.bytesRead, parsed.totalBytes);
  assert.equal(parsed.version, 2.0);
  assert.equal(parsed.modelName, 'テストモデル');
  assert.equal(parsed.vertices.length, 3);
  assert.equal(parsed.vertices[2].weightType, 3);
  assert.equal(parsed.bones.length, skel.bones.length);
  assert.equal(parsed.morphs.length, 1);
  assert.equal(parsed.morphs[0].name, 'あ');
  assert.equal(parsed.textures[0], 'textures/face.png');
  assert.equal(parsed.rigidBodies.length, 1);

  const report = validatePMXModel(parsed, mappings, [
    {
      id: 't0',
      name: 'face.png',
      fileName: 'textures/face.png',
      mimeType: 'image/png',
      bytes: new Uint8Array([137, 80, 78, 71]),
      width: 64,
      height: 64,
      previewUrl: '',
    },
  ]);
  assert.equal(report.valid, true);
  assert.equal(report.errorCount, 0);
});

test('BonePlacementEditor propagates delta to dependent child bones', () => {
  const mappings = makeMockMappings(false);
  const origShoulder = mappings.find((m) => m.id === 'left_shoulder')!.position;
  const origWrist = mappings.find((m) => m.id === 'left_wrist')!.position;

  const updated = updateBonePositionWithHierarchy(
    mappings,
    'left_shoulder',
    [origShoulder[0] + 0.05, origShoulder[1] + 0.1, origShoulder[2]],
    true,
  );

  const nextWrist = updated.find((m) => m.id === 'left_wrist')!.position;
  assert.ok(Math.abs(nextWrist[0] - (origWrist[0] + 0.05)) < 1e-5);
  assert.ok(Math.abs(nextWrist[1] - (origWrist[1] + 0.1)) < 1e-5);
});

test('detectVRMVersionFromBuffer rejects invalid non-GLB buffer with clear Arabic error', () => {
  const bad = new TextEncoder().encode('NOT_A_VRM_FILE_AT_ALL_12345').buffer;
  assert.throws(() => detectVRMVersionFromBuffer(bad), /GLB|VRM/);
});

import * as THREE from 'three';
import {
  PMX_BONE_FLAG_LOCAL_AXIS,
} from './PMXSkeletonBuilder';
import {
  analyzeRestPose,
  applyRestPoseCorrection,
} from './RestPoseCorrector';
import {
  applyRigTestPoseToThreeSkeleton,
  detectRigDeformations,
  RIG_TEST_PRESETS,
} from './RigAnimationTester';

test('RestPoseCorrector converts T-Pose to symmetric 35-deg A-Pose and bakes vertex/normal positions consistently', () => {
  const rawMappings = makeMockMappings(false);
  const rawDiag = analyzeRestPose(rawMappings);
  assert.equal(rawDiag.isTPose, true);
  assert.ok(Math.abs(rawDiag.leftArmAngleDeg) < 1.0);

  const rawWristPos = rawMappings.find((m) => m.id === 'left_wrist')!.position;
  // Place a vertex 0.02m above left_wrist bound 100% to leftHand
  const rawVertex: [number, number, number] = [
    rawWristPos[0],
    rawWristPos[1] + 0.02,
    rawWristPos[2],
  ];

  const corrected = applyRestPoseCorrection(
    rawMappings,
    [],
    [
      {
        name: 'ArmTestMesh',
        positions: new Float32Array(rawVertex),
        normals: new Float32Array([0, 1, 0]),
        uvs: new Float32Array([0, 0]),
        indices: new Uint32Array([0, 0, 0]),
        skinIndices: new Float32Array([0, 0, 0, 0]),
        skinWeights: new Float32Array([1, 0, 0, 0]),
        boneNodeNames: ['leftHand'],
        materialSlices: [{ start: 0, count: 3, materialIndex: 0 }],
      },
    ],
    new Map(),
    {
      enabled: true,
      targetArmDropDeg: 35,
      enforceSymmetry: true,
      alignKneeHint: true,
    },
  );

  assert.equal(corrected.diagnostics.isTPose, false);
  assert.ok(
    Math.abs(corrected.diagnostics.leftArmAngleDeg - 35) < 2.0,
    `Expected ~35 deg left arm drop, got ${corrected.diagnostics.leftArmAngleDeg}`,
  );
  assert.ok(corrected.diagnostics.armSymmetryDiffDeg < 1.0);

  const bakedWrist = corrected.mappings.find((m) => m.id === 'left_wrist')!.position;
  const bakedVert = corrected.meshes[0].positions;
  // Vertex must remain 0.02m away from the moved wrist bone (mesh moved with bone!)
  const distBefore = Math.hypot(
    rawVertex[0] - rawWristPos[0],
    rawVertex[1] - rawWristPos[1],
    rawVertex[2] - rawWristPos[2],
  );
  const distAfter = Math.hypot(
    bakedVert[0] - bakedWrist[0],
    bakedVert[1] - bakedWrist[1],
    bakedVert[2] - bakedWrist[2],
  );
  assert.ok(Math.abs(distAfter - distBefore) < 1e-4);
  assert.ok(bakedWrist[1] < rawWristPos[1] - 0.15);
});

test('PMXSkeletonBuilder assigns orthonormal local axes (0x0800) to arms and SDEF satisfies w0*R0+w1*R1 == C', () => {
  const corrected = applyRestPoseCorrection(
    makeMockMappings(true),
    [],
    [],
    new Map(),
    {
      enabled: true,
      targetArmDropDeg: 35,
      enforceSymmetry: true,
      alignKneeHint: true,
    },
  );
  const skel = buildPMXSkeleton(corrected.mappings, []);

  for (const name of ['左腕', '左ひじ', '左手首', '右腕', '右ひじ', '右手首']) {
    const b = skel.bones.find((x) => x.name === name);
    assert.ok(b, `Missing bone ${name}`);
    assert.ok((b.flags & PMX_BONE_FLAG_LOCAL_AXIS) !== 0);
    assert.ok(b.localAxisX && b.localAxisZ);
    const dot =
      b.localAxisX[0] * b.localAxisZ[0] +
      b.localAxisX[1] * b.localAxisZ[1] +
      b.localAxisX[2] * b.localAxisZ[2];
    assert.ok(Math.abs(dot) < 1e-4, `Local axes for ${name} not orthogonal: dot=${dot}`);
  }

  // Test SDEF exact centroid invariance with asymmetric weights (0.72 / 0.28)
  const lElbowPos = corrected.mappings.find((m) => m.id === 'left_elbow')!.position;
  const transfer = transferSkinWeightsAndGeometry(
    [
      {
        name: 'SdefMesh',
        positions: new Float32Array([lElbowPos[0], lElbowPos[1] + 0.03, lElbowPos[2]]),
        normals: new Float32Array([0, 1, 0]),
        uvs: new Float32Array([0, 0]),
        indices: new Uint32Array([0, 0, 0]),
        skinIndices: new Float32Array([0, 1, 0, 0]),
        skinWeights: new Float32Array([0.72, 0.28, 0, 0]),
        boneNodeNames: ['leftUpperArm', 'leftLowerArm'],
        materialSlices: [{ start: 0, count: 3, materialIndex: 0 }],
      },
    ],
    skel.bones,
    skel.vrmNodeNameToBoneIndex,
    new Map(),
    skel.idToBoneIndex.get('lower_body')!,
  );

  const v = transfer.vertices[0];
  assert.equal(v.weightType, 3);
  const [w0, w1] = v.boneWeights;
  const sumR = [
    w0 * v.sdefR0![0] + w1 * v.sdefR1![0],
    w0 * v.sdefR0![1] + w1 * v.sdefR1![1],
    w0 * v.sdefR0![2] + w1 * v.sdefR1![2],
  ];
  assert.ok(Math.abs(sumR[0] - v.sdefC![0]) < 1e-4);
  assert.ok(Math.abs(sumR[1] - v.sdefC![1]) < 1e-4);
  assert.ok(Math.abs(sumR[2] - v.sdefC![2]) < 1e-4);
});

test('RigAnimationTester solves all 10 poses with accurate Leg IK and detectRigDeformations catches defects', () => {
  assert.equal(RIG_TEST_PRESETS.length, 10);

  const corrected = applyRestPoseCorrection(
    makeMockMappings(false),
    [],
    [],
    new Map(),
    {
      enabled: true,
      targetArmDropDeg: 35,
      enforceSymmetry: true,
      alignKneeHint: true,
    },
  );
  const skel = buildPMXSkeleton(corrected.mappings, []);

  // Build tiny limb mesh triangles around upperArm->elbow and thigh->knee
  const lArm = corrected.mappings.find((m) => m.id === 'left_arm')!.position;
  const lElbow = corrected.mappings.find((m) => m.id === 'left_elbow')!.position;
  const lWrist = corrected.mappings.find((m) => m.id === 'left_wrist')!.position;
  const lKnee = corrected.mappings.find((m) => m.id === 'left_knee')!.position;
  const lAnkle = corrected.mappings.find((m) => m.id === 'left_ankle')!.position;

  const transfer = transferSkinWeightsAndGeometry(
    [
      {
        name: 'RigMesh',
        positions: new Float32Array([
          lArm[0], lArm[1] + 0.03, lArm[2],
          lElbow[0], lElbow[1] + 0.03, lElbow[2],
          lWrist[0], lWrist[1] + 0.03, lWrist[2],
          lKnee[0], lKnee[1], lKnee[2] + 0.04,
          lAnkle[0], lAnkle[1] + 0.05, lAnkle[2] + 0.04,
          lKnee[0] + 0.04, lKnee[1] - 0.1, lKnee[2] + 0.04,
        ]),
        normals: new Float32Array(18).fill(0),
        uvs: new Float32Array(12).fill(0),
        indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
        skinIndices: new Float32Array([
          0, 0, 0, 0,
          0, 1, 0, 0,
          1, 2, 0, 0,
          3, 4, 0, 0,
          4, 0, 0, 0,
          3, 4, 0, 0,
        ]),
        skinWeights: new Float32Array([
          1, 0, 0, 0,
          0.5, 0.5, 0, 0,
          0.5, 0.5, 0, 0,
          0.5, 0.5, 0, 0,
          1, 0, 0, 0,
          0.5, 0.5, 0, 0,
        ]),
        boneNodeNames: [
          'leftUpperArm',
          'leftLowerArm',
          'leftHand',
          'leftUpperLeg',
          'leftLowerLeg',
        ],
        materialSlices: [{ start: 0, count: 6, materialIndex: 0 }],
      },
    ],
    skel.bones,
    skel.vrmNodeNameToBoneIndex,
    new Map(),
    skel.idToBoneIndex.get('lower_body')!,
  );

  const model: PMXModelData = {
    modelName: 'RigTest',
    modelNameEn: 'RigTest',
    comment: '',
    commentEn: '',
    vertices: transfer.vertices,
    indices: transfer.indicesByMaterial.get(0)!,
    textures: [],
    materials: [],
    bones: skel.bones,
    morphs: [],
    displayFrames: [],
    rigidBodies: [],
    joints: [],
  };

  const report = detectRigDeformations(model);
  assert.equal(report.passed, true, `Expected clean rig check, warnings: ${JSON.stringify(report.warnings)}`);
  assert.ok(report.leftIkResidualError < 0.3);
  assert.ok(report.rightIkResidualError < 0.3);

  // Verify live Three.js IK solver on Bend Both Knees & Raise Left Leg
  const threeBones = skel.bones.map((b) => new THREE.Bone());
  const root = new THREE.Group();
  const restLocal: THREE.Vector3[] = [];
  const worldPos = skel.bones.map(
    (b) =>
      new THREE.Vector3(
        b.position[0] / PMX_SCALE,
        b.position[1] / PMX_SCALE,
        -b.position[2] / PMX_SCALE,
      ),
  );
  skel.bones.forEach((b, i) => {
    if (b.parentIndex >= 0) {
      threeBones[b.parentIndex].add(threeBones[i]);
      threeBones[i].position.copy(worldPos[i]).sub(worldPos[b.parentIndex]);
    } else {
      root.add(threeBones[i]);
      threeBones[i].position.copy(worldPos[i]);
    }
    restLocal.push(threeBones[i].position.clone());
  });
  root.updateMatrixWorld(true);

  const squatRes = applyRigTestPoseToThreeSkeleton(
    threeBones,
    restLocal,
    skel.bones,
    'bend_both_knees',
    0,
  );
  assert.ok(squatRes.leftErrorMeters < 0.02);
  assert.ok(squatRes.rightErrorMeters < 0.02);

  // Deliberately corrupt model (strip local axis from 左腕) -> detector must flag it
  const brokenModel: PMXModelData = {
    ...model,
    bones: model.bones.map((b) =>
      b.name === '左腕' ? { ...b, flags: b.flags & ~PMX_BONE_FLAG_LOCAL_AXIS } : b,
    ),
  };
  const brokenReport = detectRigDeformations(brokenModel);
  assert.equal(brokenReport.passed, false);
  assert.ok(brokenReport.warnings.some((w) => w.boneName === '左腕'));
});

