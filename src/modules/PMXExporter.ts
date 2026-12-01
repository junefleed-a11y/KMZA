import type {
  PMXBoneData,
  PMXDisplayFrame,
  PMXIKLink,
  PMXJointData,
  PMXMaterialData,
  PMXModelData,
  PMXMorphData,
  PMXRigidBodyData,
  PMXVertexData,
  Vec2,
  Vec3,
  Vec4,
} from '../types/vrm2pmx';

class BinaryWriter {
  private buffer: ArrayBuffer;
  private view: DataView;
  private bytes: Uint8Array;
  private offset = 0;

  constructor(initialCapacity = 1024 * 256) {
    this.buffer = new ArrayBuffer(initialCapacity);
    this.view = new DataView(this.buffer);
    this.bytes = new Uint8Array(this.buffer);
  }

  private ensure(extra: number): void {
    const needed = this.offset + extra;
    if (needed <= this.buffer.byteLength) return;
    let nextSize = this.buffer.byteLength * 2;
    while (nextSize < needed) nextSize *= 2;
    const nextBuf = new ArrayBuffer(nextSize);
    new Uint8Array(nextBuf).set(this.bytes.subarray(0, this.offset));
    this.buffer = nextBuf;
    this.view = new DataView(this.buffer);
    this.bytes = new Uint8Array(this.buffer);
  }

  writeUint8(v: number): void {
    this.ensure(1);
    this.view.setUint8(this.offset, v);
    this.offset += 1;
  }

  writeInt8(v: number): void {
    this.ensure(1);
    this.view.setInt8(this.offset, v);
    this.offset += 1;
  }

  writeUint16(v: number): void {
    this.ensure(2);
    this.view.setUint16(this.offset, v, true);
    this.offset += 2;
  }

  writeInt16(v: number): void {
    this.ensure(2);
    this.view.setInt16(this.offset, v, true);
    this.offset += 2;
  }

  writeUint32(v: number): void {
    this.ensure(4);
    this.view.setUint32(this.offset, v, true);
    this.offset += 4;
  }

  writeInt32(v: number): void {
    this.ensure(4);
    this.view.setInt32(this.offset, v, true);
    this.offset += 4;
  }

  writeFloat32(v: number): void {
    this.ensure(4);
    this.view.setFloat32(this.offset, Number.isFinite(v) ? v : 0, true);
    this.offset += 4;
  }

  writeVec2(v: Vec2): void {
    this.writeFloat32(v[0]);
    this.writeFloat32(v[1]);
  }

  writeVec3(v: Vec3): void {
    this.writeFloat32(v[0]);
    this.writeFloat32(v[1]);
    this.writeFloat32(v[2]);
  }

  writeVec4(v: Vec4): void {
    this.writeFloat32(v[0]);
    this.writeFloat32(v[1]);
    this.writeFloat32(v[2]);
    this.writeFloat32(v[3]);
  }

  writeAscii(str: string): void {
    this.ensure(str.length);
    for (let i = 0; i < str.length; i++) {
      this.bytes[this.offset++] = str.charCodeAt(i) & 0xff;
    }
  }

  writeTextUTF16LE(str: string): void {
    const byteLength = str.length * 2;
    this.writeInt32(byteLength);
    this.ensure(byteLength);
    for (let i = 0; i < str.length; i++) {
      this.view.setUint16(this.offset, str.charCodeAt(i), true);
      this.offset += 2;
    }
  }

  writeVertexIndex(idx: number, size: 1 | 2 | 4): void {
    if (size === 1) this.writeUint8(idx);
    else if (size === 2) this.writeUint16(idx);
    else this.writeInt32(idx);
  }

  writeSignedIndex(idx: number, size: 1 | 2 | 4): void {
    if (size === 1) this.writeInt8(idx);
    else if (size === 2) this.writeInt16(idx);
    else this.writeInt32(idx);
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buffer.slice(0, this.offset));
  }
}

class BinaryReader {
  private view: DataView;
  private bytes: Uint8Array;
  public offset = 0;

  constructor(data: Uint8Array) {
    this.bytes = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  get remaining(): number {
    return this.bytes.byteLength - this.offset;
  }

  readUint8(): number {
    const v = this.view.getUint8(this.offset);
    this.offset += 1;
    return v;
  }

  readInt8(): number {
    const v = this.view.getInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readUint16(): number {
    const v = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return v;
  }

  readInt16(): number {
    const v = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return v;
  }

  readInt32(): number {
    const v = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readFloat32(): number {
    const v = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readVec2(): Vec2 {
    return [this.readFloat32(), this.readFloat32()];
  }

  readVec3(): Vec3 {
    return [this.readFloat32(), this.readFloat32(), this.readFloat32()];
  }

  readVec4(): Vec4 {
    return [
      this.readFloat32(),
      this.readFloat32(),
      this.readFloat32(),
      this.readFloat32(),
    ];
  }

  readAscii(len: number): string {
    let s = '';
    for (let i = 0; i < len; i++) {
      s += String.fromCharCode(this.bytes[this.offset++]);
    }
    return s;
  }

  readText(encoding: number): string {
    const byteLength = this.readInt32();
    if (byteLength <= 0) return '';
    const slice = this.bytes.subarray(this.offset, this.offset + byteLength);
    this.offset += byteLength;
    if (encoding === 0) {
      let out = '';
      const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
      for (let i = 0; i + 1 < byteLength; i += 2) {
        out += String.fromCharCode(view.getUint16(i, true));
      }
      return out;
    }
    return new TextDecoder('utf-8').decode(slice);
  }

  readVertexIndex(size: number): number {
    if (size === 1) return this.readUint8();
    if (size === 2) return this.readUint16();
    return this.readInt32();
  }

  readSignedIndex(size: number): number {
    if (size === 1) return this.readInt8();
    if (size === 2) return this.readInt16();
    return this.readInt32();
  }
}

function getVertexIndexSize(count: number): 1 | 2 | 4 {
  if (count <= 255) return 1;
  if (count <= 65535) return 2;
  return 4;
}

function getSignedIndexSize(count: number): 1 | 2 | 4 {
  // Needs to hold -1 .. count-1
  if (count <= 127) return 1;
  if (count <= 32767) return 2;
  return 4;
}

/**
 * Serializes a complete PMXModelData structure into a spec-compliant PMX 2.0 binary file.
 */
export function serializePMX(model: PMXModelData): Uint8Array {
  const writer = new BinaryWriter(
    Math.max(65536, model.vertices.length * 64 + model.indices.length * 4),
  );

  const vertexIndexSize = getVertexIndexSize(model.vertices.length);
  const textureIndexSize = getSignedIndexSize(model.textures.length);
  const materialIndexSize = getSignedIndexSize(model.materials.length);
  const boneIndexSize = getSignedIndexSize(model.bones.length);
  const morphIndexSize = getSignedIndexSize(model.morphs.length);
  const rigidBodyIndexSize = getSignedIndexSize(model.rigidBodies.length);

  // 1. Header
  writer.writeAscii('PMX ');
  writer.writeFloat32(2.0);
  writer.writeUint8(8); // globals count
  writer.writeUint8(0); // UTF-16LE encoding
  writer.writeUint8(0); // additional UV count
  writer.writeUint8(vertexIndexSize);
  writer.writeUint8(textureIndexSize);
  writer.writeUint8(materialIndexSize);
  writer.writeUint8(boneIndexSize);
  writer.writeUint8(morphIndexSize);
  writer.writeUint8(rigidBodyIndexSize);

  // 2. Model Info
  writer.writeTextUTF16LE(model.modelName || 'Converted VRM');
  writer.writeTextUTF16LE(model.modelNameEn || 'Converted VRM');
  writer.writeTextUTF16LE(model.comment || 'Converted with VRM2PMX Studio');
  writer.writeTextUTF16LE(model.commentEn || 'Converted with VRM2PMX Studio');

  // 3. Vertices
  writer.writeInt32(model.vertices.length);
  for (const v of model.vertices) {
    writer.writeVec3(v.position);
    writer.writeVec3(v.normal);
    writer.writeVec2(v.uv);
    writer.writeUint8(v.weightType);
    if (v.weightType === 0) {
      writer.writeSignedIndex(v.boneIndices[0], boneIndexSize);
    } else if (v.weightType === 1) {
      writer.writeSignedIndex(v.boneIndices[0], boneIndexSize);
      writer.writeSignedIndex(v.boneIndices[1], boneIndexSize);
      writer.writeFloat32(v.boneWeights[0]);
    } else if (v.weightType === 2) {
      writer.writeSignedIndex(v.boneIndices[0], boneIndexSize);
      writer.writeSignedIndex(v.boneIndices[1], boneIndexSize);
      writer.writeSignedIndex(v.boneIndices[2], boneIndexSize);
      writer.writeSignedIndex(v.boneIndices[3], boneIndexSize);
      writer.writeFloat32(v.boneWeights[0]);
      writer.writeFloat32(v.boneWeights[1]);
      writer.writeFloat32(v.boneWeights[2]);
      writer.writeFloat32(v.boneWeights[3]);
    } else {
      // SDEF (3)
      writer.writeSignedIndex(v.boneIndices[0], boneIndexSize);
      writer.writeSignedIndex(v.boneIndices[1], boneIndexSize);
      writer.writeFloat32(v.boneWeights[0]);
      writer.writeVec3(v.sdefC ?? [0, 0, 0]);
      writer.writeVec3(v.sdefR0 ?? [0, 0, 0]);
      writer.writeVec3(v.sdefR1 ?? [0, 0, 0]);
    }
    writer.writeFloat32(v.edgeScale ?? 1.0);
  }

  // 4. Surfaces
  writer.writeInt32(model.indices.length);
  for (let i = 0; i < model.indices.length; i++) {
    writer.writeVertexIndex(model.indices[i], vertexIndexSize);
  }

  // 5. Textures
  writer.writeInt32(model.textures.length);
  for (const texPath of model.textures) {
    writer.writeTextUTF16LE(texPath);
  }

  // 6. Materials
  writer.writeInt32(model.materials.length);
  for (const m of model.materials) {
    writer.writeTextUTF16LE(m.name);
    writer.writeTextUTF16LE(m.nameEn);
    writer.writeVec4(m.diffuse);
    writer.writeVec3(m.specular);
    writer.writeFloat32(m.shininess);
    writer.writeVec3(m.ambient);
    writer.writeUint8(m.edgeFlag);
    writer.writeVec4(m.edgeColor);
    writer.writeFloat32(m.edgeSize);
    writer.writeSignedIndex(m.textureIndex, textureIndexSize);
    writer.writeSignedIndex(m.sphereTextureIndex, textureIndexSize);
    writer.writeUint8(m.sphereMode);
    writer.writeUint8(m.toonFlag);
    if (m.toonFlag === 0) {
      writer.writeSignedIndex(m.toonIndex, textureIndexSize);
    } else {
      writer.writeUint8(Math.max(0, Math.min(9, m.toonIndex)));
    }
    writer.writeTextUTF16LE(m.memo || '');
    writer.writeInt32(m.surfaceCount);
  }

  // 7. Bones
  writer.writeInt32(model.bones.length);
  for (const b of model.bones) {
    writer.writeTextUTF16LE(b.name);
    writer.writeTextUTF16LE(b.nameEn);
    writer.writeVec3(b.position);
    writer.writeSignedIndex(b.parentIndex, boneIndexSize);
    writer.writeInt32(b.transformLevel);
    writer.writeUint16(b.flags);

    if (b.flags & 0x0001) {
      writer.writeSignedIndex(b.tailBoneIndex, boneIndexSize);
    } else {
      writer.writeVec3(b.tailOffset);
    }

    if (b.flags & 0x0300) {
      writer.writeSignedIndex(b.inheritParentIndex ?? -1, boneIndexSize);
      writer.writeFloat32(b.inheritWeight ?? 1.0);
    }
    if (b.flags & 0x0400) {
      writer.writeVec3(b.fixedAxis ?? [0, 1, 0]);
    }
    if (b.flags & 0x0800) {
      writer.writeVec3(b.localAxisX ?? [1, 0, 0]);
      writer.writeVec3(b.localAxisZ ?? [0, 0, 1]);
    }
    if (b.flags & 0x2000) {
      writer.writeInt32(b.externalParentKey ?? 0);
    }
    if (b.flags & 0x0020) {
      writer.writeSignedIndex(b.ikTargetIndex ?? -1, boneIndexSize);
      writer.writeInt32(b.ikLoops ?? 40);
      writer.writeFloat32(b.ikLimitAngle ?? 2.0);
      const links = b.ikLinks ?? [];
      writer.writeInt32(links.length);
      for (const link of links) {
        writer.writeSignedIndex(link.boneIndex, boneIndexSize);
        writer.writeUint8(link.hasLimit ? 1 : 0);
        if (link.hasLimit) {
          writer.writeVec3(link.minLimit);
          writer.writeVec3(link.maxLimit);
        }
      }
    }
  }

  // 8. Morphs
  writer.writeInt32(model.morphs.length);
  for (const morph of model.morphs) {
    writer.writeTextUTF16LE(morph.name);
    writer.writeTextUTF16LE(morph.nameEn);
    writer.writeUint8(morph.panel);
    writer.writeUint8(morph.morphType);
    writer.writeInt32(morph.offsets.length);
    for (const o of morph.offsets) {
      writer.writeVertexIndex(o.vertexIndex, vertexIndexSize);
      writer.writeVec3(o.offset);
    }
  }

  // 9. Display Frames
  writer.writeInt32(model.displayFrames.length);
  for (const frame of model.displayFrames) {
    writer.writeTextUTF16LE(frame.name);
    writer.writeTextUTF16LE(frame.nameEn);
    writer.writeUint8(frame.isSpecial ? 1 : 0);
    writer.writeInt32(frame.items.length);
    for (const item of frame.items) {
      writer.writeUint8(item.isMorph ? 1 : 0);
      if (item.isMorph) {
        writer.writeSignedIndex(item.index, morphIndexSize);
      } else {
        writer.writeSignedIndex(item.index, boneIndexSize);
      }
    }
  }

  // 10. Rigid Bodies
  writer.writeInt32(model.rigidBodies.length);
  for (const rb of model.rigidBodies) {
    writer.writeTextUTF16LE(rb.name);
    writer.writeTextUTF16LE(rb.nameEn);
    writer.writeSignedIndex(rb.boneIndex, boneIndexSize);
    writer.writeUint8(rb.group);
    writer.writeUint16(rb.nonCollisionMask);
    writer.writeUint8(rb.shape);
    writer.writeVec3(rb.size);
    writer.writeVec3(rb.position);
    writer.writeVec3(rb.rotation);
    writer.writeFloat32(rb.mass);
    writer.writeFloat32(rb.linearDamping);
    writer.writeFloat32(rb.angularDamping);
    writer.writeFloat32(rb.restitution);
    writer.writeFloat32(rb.friction);
    writer.writeUint8(rb.mode);
  }

  // 11. Joints
  writer.writeInt32(model.joints.length);
  for (const j of model.joints) {
    writer.writeTextUTF16LE(j.name);
    writer.writeTextUTF16LE(j.nameEn);
    writer.writeUint8(j.jointType);
    writer.writeSignedIndex(j.rigidBodyA, rigidBodyIndexSize);
    writer.writeSignedIndex(j.rigidBodyB, rigidBodyIndexSize);
    writer.writeVec3(j.position);
    writer.writeVec3(j.rotation);
    writer.writeVec3(j.translationMin);
    writer.writeVec3(j.translationMax);
    writer.writeVec3(j.rotationMin);
    writer.writeVec3(j.rotationMax);
    writer.writeVec3(j.springTranslation);
    writer.writeVec3(j.springRotation);
  }

  return writer.toUint8Array();
}

export interface ParsedPMXResult extends PMXModelData {
  version: number;
  globals: number[];
  bytesRead: number;
  totalBytes: number;
}

/**
 * Independent PMX 2.0 binary reader used to verify exported PMX buffers round-trip cleanly.
 */
export function parsePMX(data: Uint8Array): ParsedPMXResult {
  const reader = new BinaryReader(data);
  const magic = reader.readAscii(4);
  if (magic !== 'PMX ') {
    throw new Error(`Invalid PMX magic header: "${magic}"`);
  }
  const version = reader.readFloat32();
  if (Math.abs(version - 2.0) > 0.15) {
    throw new Error(`Unsupported PMX version: ${version}`);
  }
  const globalsCount = reader.readUint8();
  const globals: number[] = [];
  for (let i = 0; i < globalsCount; i++) {
    globals.push(reader.readUint8());
  }
  const [
    encoding,
    additionalUVCount,
    vertexIndexSize,
    textureIndexSize,
    materialIndexSize,
    boneIndexSize,
    morphIndexSize,
    rigidBodyIndexSize,
  ] = globals;
  void materialIndexSize;

  const modelName = reader.readText(encoding);
  const modelNameEn = reader.readText(encoding);
  const comment = reader.readText(encoding);
  const commentEn = reader.readText(encoding);

  const vertexCount = reader.readInt32();
  const vertices: PMXVertexData[] = [];
  for (let i = 0; i < vertexCount; i++) {
    const position = reader.readVec3();
    const normal = reader.readVec3();
    const uv = reader.readVec2();
    for (let u = 0; u < additionalUVCount; u++) reader.readVec4();
    const weightType = reader.readUint8() as 0 | 1 | 2 | 3;
    let boneIndices: [number, number, number, number] = [0, 0, 0, 0];
    let boneWeights: [number, number, number, number] = [1, 0, 0, 0];
    let sdefC: Vec3 | undefined;
    let sdefR0: Vec3 | undefined;
    let sdefR1: Vec3 | undefined;

    if (weightType === 0) {
      boneIndices = [reader.readSignedIndex(boneIndexSize), 0, 0, 0];
      boneWeights = [1, 0, 0, 0];
    } else if (weightType === 1) {
      const b0 = reader.readSignedIndex(boneIndexSize);
      const b1 = reader.readSignedIndex(boneIndexSize);
      const w0 = reader.readFloat32();
      boneIndices = [b0, b1, 0, 0];
      boneWeights = [w0, 1 - w0, 0, 0];
    } else if (weightType === 2) {
      boneIndices = [
        reader.readSignedIndex(boneIndexSize),
        reader.readSignedIndex(boneIndexSize),
        reader.readSignedIndex(boneIndexSize),
        reader.readSignedIndex(boneIndexSize),
      ];
      boneWeights = [
        reader.readFloat32(),
        reader.readFloat32(),
        reader.readFloat32(),
        reader.readFloat32(),
      ];
    } else if (weightType === 3) {
      const b0 = reader.readSignedIndex(boneIndexSize);
      const b1 = reader.readSignedIndex(boneIndexSize);
      const w0 = reader.readFloat32();
      sdefC = reader.readVec3();
      sdefR0 = reader.readVec3();
      sdefR1 = reader.readVec3();
      boneIndices = [b0, b1, 0, 0];
      boneWeights = [w0, 1 - w0, 0, 0];
    }
    const edgeScale = reader.readFloat32();
    vertices.push({
      position,
      normal,
      uv,
      weightType,
      boneIndices,
      boneWeights,
      sdefC,
      sdefR0,
      sdefR1,
      edgeScale,
    });
  }

  const indexCount = reader.readInt32();
  const indices: number[] = [];
  for (let i = 0; i < indexCount; i++) {
    indices.push(reader.readVertexIndex(vertexIndexSize));
  }

  const textureCount = reader.readInt32();
  const textures: string[] = [];
  for (let i = 0; i < textureCount; i++) {
    textures.push(reader.readText(encoding));
  }

  const materialCount = reader.readInt32();
  const materials: PMXMaterialData[] = [];
  for (let i = 0; i < materialCount; i++) {
    const name = reader.readText(encoding);
    const nameEn = reader.readText(encoding);
    const diffuse = reader.readVec4();
    const specular = reader.readVec3();
    const shininess = reader.readFloat32();
    const ambient = reader.readVec3();
    const edgeFlag = reader.readUint8();
    const edgeColor = reader.readVec4();
    const edgeSize = reader.readFloat32();
    const textureIndex = reader.readSignedIndex(textureIndexSize);
    const sphereTextureIndex = reader.readSignedIndex(textureIndexSize);
    const sphereMode = reader.readUint8();
    const toonFlag = reader.readUint8();
    const toonIndex =
      toonFlag === 0 ? reader.readSignedIndex(textureIndexSize) : reader.readUint8();
    const memo = reader.readText(encoding);
    const surfaceCount = reader.readInt32();
    materials.push({
      name,
      nameEn,
      diffuse,
      specular,
      shininess,
      ambient,
      edgeFlag,
      edgeColor,
      edgeSize,
      textureIndex,
      sphereTextureIndex,
      sphereMode,
      toonFlag,
      toonIndex,
      memo,
      surfaceCount,
      sourceMaterialName: name,
      alphaMode: diffuse[3] < 0.999 ? 'BLEND' : 'OPAQUE',
      doubleSided: (edgeFlag & 0x01) !== 0,
    });
  }

  const boneCount = reader.readInt32();
  const bones: PMXBoneData[] = [];
  for (let i = 0; i < boneCount; i++) {
    const name = reader.readText(encoding);
    const nameEn = reader.readText(encoding);
    const position = reader.readVec3();
    const parentIndex = reader.readSignedIndex(boneIndexSize);
    const transformLevel = reader.readInt32();
    const flags = reader.readUint16();

    let tailOffset: Vec3 = [0, 0, 0];
    let tailBoneIndex = -1;
    if (flags & 0x0001) {
      tailBoneIndex = reader.readSignedIndex(boneIndexSize);
    } else {
      tailOffset = reader.readVec3();
    }

    let inheritParentIndex: number | undefined;
    let inheritWeight: number | undefined;
    if (flags & 0x0300) {
      inheritParentIndex = reader.readSignedIndex(boneIndexSize);
      inheritWeight = reader.readFloat32();
    }
    let fixedAxis: Vec3 | undefined;
    if (flags & 0x0400) {
      fixedAxis = reader.readVec3();
    }
    let localAxisX: Vec3 | undefined;
    let localAxisZ: Vec3 | undefined;
    if (flags & 0x0800) {
      localAxisX = reader.readVec3();
      localAxisZ = reader.readVec3();
    }
    let externalParentKey: number | undefined;
    if (flags & 0x2000) {
      externalParentKey = reader.readInt32();
    }

    let ikTargetIndex: number | undefined;
    let ikLoops: number | undefined;
    let ikLimitAngle: number | undefined;
    let ikLinks: PMXIKLink[] | undefined;
    if (flags & 0x0020) {
      ikTargetIndex = reader.readSignedIndex(boneIndexSize);
      ikLoops = reader.readInt32();
      ikLimitAngle = reader.readFloat32();
      const linkCount = reader.readInt32();
      ikLinks = [];
      for (let l = 0; l < linkCount; l++) {
        const boneIndex = reader.readSignedIndex(boneIndexSize);
        const hasLimit = reader.readUint8() === 1;
        let minLimit: Vec3 = [0, 0, 0];
        let maxLimit: Vec3 = [0, 0, 0];
        if (hasLimit) {
          minLimit = reader.readVec3();
          maxLimit = reader.readVec3();
        }
        ikLinks.push({ boneIndex, hasLimit, minLimit, maxLimit });
      }
    }

    bones.push({
      name,
      nameEn,
      position,
      parentIndex,
      transformLevel,
      flags,
      tailOffset,
      tailBoneIndex,
      inheritParentIndex,
      inheritWeight,
      fixedAxis,
      localAxisX,
      localAxisZ,
      externalParentKey,
      ikTargetIndex,
      ikLoops,
      ikLimitAngle,
      ikLinks,
    });
  }

  const morphCount = reader.readInt32();
  const morphs: PMXMorphData[] = [];
  for (let i = 0; i < morphCount; i++) {
    const name = reader.readText(encoding);
    const nameEn = reader.readText(encoding);
    const panel = reader.readUint8();
    const morphType = reader.readUint8();
    const offsetCount = reader.readInt32();
    const offsets = [];
    for (let o = 0; o < offsetCount; o++) {
      if (morphType === 1) {
        const vertexIndex = reader.readVertexIndex(vertexIndexSize);
        const offset = reader.readVec3();
        offsets.push({ vertexIndex, offset });
      }
    }
    morphs.push({
      name,
      nameEn,
      panel,
      morphType: 1,
      offsets,
      sourceExpressionName: name,
    });
  }

  const frameCount = reader.readInt32();
  const displayFrames: PMXDisplayFrame[] = [];
  for (let i = 0; i < frameCount; i++) {
    const name = reader.readText(encoding);
    const nameEn = reader.readText(encoding);
    const isSpecial = reader.readUint8() === 1;
    const itemCount = reader.readInt32();
    const items = [];
    for (let k = 0; k < itemCount; k++) {
      const isMorph = reader.readUint8() === 1;
      const index = isMorph
        ? reader.readSignedIndex(morphIndexSize)
        : reader.readSignedIndex(boneIndexSize);
      items.push({ isMorph, index });
    }
    displayFrames.push({ name, nameEn, isSpecial, items });
  }

  const rigidBodyCount = reader.readInt32();
  const rigidBodies: PMXRigidBodyData[] = [];
  for (let i = 0; i < rigidBodyCount; i++) {
    rigidBodies.push({
      name: reader.readText(encoding),
      nameEn: reader.readText(encoding),
      boneIndex: reader.readSignedIndex(boneIndexSize),
      group: reader.readUint8(),
      nonCollisionMask: reader.readUint16(),
      shape: reader.readUint8() as 0 | 1 | 2,
      size: reader.readVec3(),
      position: reader.readVec3(),
      rotation: reader.readVec3(),
      mass: reader.readFloat32(),
      linearDamping: reader.readFloat32(),
      angularDamping: reader.readFloat32(),
      restitution: reader.readFloat32(),
      friction: reader.readFloat32(),
      mode: reader.readUint8() as 0 | 1 | 2,
    });
  }

  const jointCount = reader.readInt32();
  const joints: PMXJointData[] = [];
  for (let i = 0; i < jointCount; i++) {
    joints.push({
      name: reader.readText(encoding),
      nameEn: reader.readText(encoding),
      jointType: reader.readUint8() as 0,
      rigidBodyA: reader.readSignedIndex(rigidBodyIndexSize),
      rigidBodyB: reader.readSignedIndex(rigidBodyIndexSize),
      position: reader.readVec3(),
      rotation: reader.readVec3(),
      translationMin: reader.readVec3(),
      translationMax: reader.readVec3(),
      rotationMin: reader.readVec3(),
      rotationMax: reader.readVec3(),
      springTranslation: reader.readVec3(),
      springRotation: reader.readVec3(),
    });
  }

  return {
    version,
    globals,
    bytesRead: reader.offset,
    totalBytes: data.byteLength,
    modelName,
    modelNameEn,
    comment,
    commentEn,
    vertices,
    indices,
    textures,
    materials,
    bones,
    morphs,
    displayFrames,
    rigidBodies,
    joints,
  };
}
