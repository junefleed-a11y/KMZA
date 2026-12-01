export type Vec3 = [number, number, number];
export type Vec2 = [number, number];
export type Vec4 = [number, number, number, number];

export type VRMVersion = '0.x' | '1.0';

export type BoneMappingStatus = 'detected' | 'verify' | 'missing';

export type BoneCategory =
  | 'control'
  | 'torso'
  | 'head'
  | 'arm'
  | 'leg'
  | 'finger'
  | 'auxiliary';

export interface PMXBoneDefinition {
  id: string;
  pmxName: string;
  pmxNameEn: string;
  arabicLabel: string;
  vrmBoneName: string | null;
  category: BoneCategory;
  parentId: string | null;
  required: boolean;
  isIKControl?: boolean;
  isControlBone?: boolean;
  isFinger?: boolean;
  side?: 'left' | 'right' | 'center';
  tailTargetId?: string | null;
  defaultOffset?: Vec3;
}

export interface BoneMappingEntry {
  id: string;
  pmxName: string;
  pmxNameEn: string;
  arabicLabel: string;
  vrmBoneName: string | null;
  sourceNodeName: string | null;
  sourceNodeIndex: number | null;
  category: BoneCategory;
  parentId: string | null;
  required: boolean;
  isControlBone: boolean;
  isIKControl: boolean;
  isFinger: boolean;
  side: 'left' | 'right' | 'center';
  position: Vec3; // World position in normalized Three.js space (meters, facing +Z, +X = char left)
  originalPosition: Vec3;
  status: BoneMappingStatus;
  statusReason?: string;
  visible: boolean;
  forceCreate?: boolean;
}

export interface AuxiliaryBoneInfo {
  id: string;
  name: string;
  pmxName: string;
  parentSourceName: string | null;
  parentPmxId: string;
  position: Vec3;
  isSpringBone: boolean;
  chainName?: string;
}

export interface ExtractedTexture {
  id: string;
  name: string;
  fileName: string; // e.g., "textures/body.png"
  mimeType: string;
  bytes: Uint8Array;
  width: number;
  height: number;
  previewUrl: string;
}

export interface PMXMaterialData {
  name: string;
  nameEn: string;
  diffuse: Vec4;
  specular: Vec3;
  shininess: number;
  ambient: Vec3;
  edgeFlag: number;
  edgeColor: Vec4;
  edgeSize: number;
  textureIndex: number; // -1 if none
  sphereTextureIndex: number;
  sphereMode: number; // 0: disabled, 1: mul, 2: add, 3: sub-tex
  toonFlag: number;
  toonIndex: number;
  memo: string;
  surfaceCount: number; // Number of vertex indices (multiple of 3)
  sourceMaterialName: string;
  alphaMode: 'OPAQUE' | 'MASK' | 'BLEND';
  doubleSided: boolean;
  notes?: string;
}

export interface PMXIKLink {
  boneIndex: number;
  hasLimit: boolean;
  minLimit: Vec3; // radians
  maxLimit: Vec3; // radians
}

export interface PMXBoneData {
  name: string;
  nameEn: string;
  position: Vec3; // PMX coordinate space (scaled, -Z front, +X char left)
  parentIndex: number;
  transformLevel: number;
  flags: number;
  tailOffset: Vec3;
  tailBoneIndex: number;
  inheritParentIndex?: number;
  inheritWeight?: number;
  fixedAxis?: Vec3;
  localAxisX?: Vec3;
  localAxisZ?: Vec3;
  externalParentKey?: number;
  ikTargetIndex?: number;
  ikLoops?: number;
  ikLimitAngle?: number;
  ikLinks?: PMXIKLink[];
}

export interface PMXVertexData {
  position: Vec3;
  normal: Vec3;
  uv: Vec2;
  weightType: 0 | 1 | 2 | 3; // 0: BDEF1, 1: BDEF2, 2: BDEF4, 3: SDEF
  boneIndices: [number, number, number, number];
  boneWeights: [number, number, number, number];
  sdefC?: Vec3;
  sdefR0?: Vec3;
  sdefR1?: Vec3;
  edgeScale: number;
}

export interface PMXVertexMorphOffset {
  vertexIndex: number;
  offset: Vec3;
}

export interface PMXMorphData {
  name: string;
  nameEn: string;
  panel: number; // 0: system, 1: eyebrow, 2: eye, 3: mouth, 4: other
  morphType: 1; // 1 = vertex morph
  offsets: PMXVertexMorphOffset[];
  sourceExpressionName: string;
}

export interface PMXDisplayFrameItem {
  isMorph: boolean;
  index: number;
}

export interface PMXDisplayFrame {
  name: string;
  nameEn: string;
  isSpecial: boolean;
  items: PMXDisplayFrameItem[];
}

export interface PMXRigidBodyData {
  name: string;
  nameEn: string;
  boneIndex: number;
  group: number; // 0..15
  nonCollisionMask: number; // uint16 bitmask
  shape: 0 | 1 | 2; // 0: sphere, 1: box, 2: capsule
  size: Vec3; // [radius, height, depth]
  position: Vec3;
  rotation: Vec3; // Euler radians
  mass: number;
  linearDamping: number;
  angularDamping: number;
  restitution: number;
  friction: number;
  mode: 0 | 1 | 2; // 0: follow bone, 1: physics, 2: physics+bone
}

export interface PMXJointData {
  name: string;
  nameEn: string;
  jointType: 0; // 0 = spring 6DOF
  rigidBodyA: number;
  rigidBodyB: number;
  position: Vec3;
  rotation: Vec3;
  translationMin: Vec3;
  translationMax: Vec3;
  rotationMin: Vec3;
  rotationMax: Vec3;
  springTranslation: Vec3;
  springRotation: Vec3;
}

export interface PMXModelData {
  modelName: string;
  modelNameEn: string;
  comment: string;
  commentEn: string;
  vertices: PMXVertexData[];
  indices: number[]; // flat triangles [i0, i1, i2, ...]
  textures: string[]; // relative paths e.g. ["textures/body.png"]
  materials: PMXMaterialData[];
  bones: PMXBoneData[];
  morphs: PMXMorphData[];
  displayFrames: PMXDisplayFrame[];
  rigidBodies: PMXRigidBodyData[];
  joints: PMXJointData[];
}

export interface ValidationIssue {
  id: string;
  severity: 'error' | 'warning' | 'fixed' | 'info';
  category: string;
  title: string;
  detail: string;
}

export interface ValidationReport {
  valid: boolean;
  errorCount: number;
  warningCount: number;
  fixedCount: number;
  issues: ValidationIssue[];
  checkedAt: string;
}

export interface VRMExpressionSummary {
  name: string;
  pmxName: string;
  arabicLabel: string;
  panel: number;
  bindingCount: number;
  nonEmpty: boolean;
  deltaVertexCount: number;
}

export interface PhysicsSummary {
  supported: boolean;
  springChainCount: number;
  springJointCount: number;
  colliderCount: number;
  generatedRigidBodies: number;
  generatedJoints: number;
  notes: string[];
}

export interface MeshTransferSummary {
  meshCount: number;
  vertexCount: number;
  triangleCount: number;
  bdef1Count: number;
  bdef2Count: number;
  bdef4Count: number;
  sdefCount: number;
  reassignedVertices: number;
  normalizedVertices: number;
}

export interface VRMAnalysisReport {
  fileName: string;
  fileSize: number;
  vrmVersion: VRMVersion;
  modelName: string;
  author: string;
  meshCount: number;
  vertexCount: number;
  triangleCount: number;
  materialCount: number;
  textureCount: number;
  sourceBoneCount: number;
  detectedHumanoidCount: number;
  missingRequiredCount: number;
  fingerBonesDetected: number;
  auxiliaryBoneCount: number;
  expressionCount: number;
  springChainCount: number;
  boundingBoxSize: Vec3;
}

export interface RestPoseDiagnostics {
  leftArmAngleDeg: number; // 0 = horizontal T-pose, +35 = lowered 35 deg A-pose
  rightArmAngleDeg: number;
  armSymmetryDiffDeg: number;
  spineTiltDeg: number;
  isTPose: boolean;
  isAsymmetric: boolean;
  appliedArmDropDeg: number;
  hasRestPoseCorrection: boolean;
  summaryArabic: string;
}

export type RigTestPoseId =
  | 'neutral'
  | 'raise_both_arms'
  | 'lower_both_arms'
  | 'bend_left_elbow'
  | 'bend_right_elbow'
  | 'rotate_wrists'
  | 'raise_left_leg'
  | 'raise_right_leg'
  | 'bend_both_knees'
  | 'full_body_test';

export interface DeformationWarning {
  id: string;
  severity: 'error' | 'warning';
  category:
    | 'stretching'
    | 'twisting'
    | 'orientation'
    | 'ik'
    | 'weights'
    | 'hierarchy';
  boneName: string;
  title: string;
  detail: string;
}

export interface DeformationDetectionReport {
  checkedAt: string;
  passed: boolean;
  maxEdgeStretchRatio: number;
  minEdgeCollapseRatio: number;
  leftIkResidualError: number;
  rightIkResidualError: number;
  warnings: DeformationWarning[];
}

