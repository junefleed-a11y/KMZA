import * as THREE from 'three';
import type { ExtractedTexture, PMXMaterialData, Vec3, Vec4 } from '../types/vrm2pmx';

export interface MaterialConversionResult {
  materials: PMXMaterialData[];
  textures: ExtractedTexture[];
  texturePaths: string[];
}

function sanitizeFileName(raw: string, fallback: string): string {
  const cleaned = (raw || fallback)
    .replace(/[^a-zA-Z0-9_\u0600-\u06FF\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FAF.-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return cleaned || fallback;
}

/**
 * Renders any Three.js Texture's image source to genuine PNG bytes via an offscreen canvas.
 */
async function extractTextureToPngBytes(
  texture: THREE.Texture,
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  const img = texture.image as
    | HTMLImageElement
    | HTMLCanvasElement
    | ImageBitmap
    | { data?: Uint8Array | Uint8ClampedArray; width?: number; height?: number }
    | undefined;
  if (!img) return null;

  const width = (img as { width?: number }).width || 256;
  const height = (img as { height?: number }).height || 256;
  if (width <= 0 || height <= 0) return null;

  if (typeof document === 'undefined') {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // GLTF textures have flipY=false while PMX expects top-left origin matching standard PNG orientation
  if ('data' in img && img.data) {
    const clamped = new Uint8ClampedArray(img.data.length);
    clamped.set(img.data);
    const imageData = new ImageData(clamped, width, height);
    ctx.putImageData(imageData, 0, 0);
  } else {
    try {
      ctx.drawImage(img as CanvasImageSource, 0, 0, width, height);
    } catch {
      return null;
    }
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png'),
  );
  if (!blob) return null;
  const arrayBuffer = await blob.arrayBuffer();
  return {
    bytes: new Uint8Array(arrayBuffer),
    width,
    height,
  };
}

function colorToRgb(c?: THREE.Color): Vec3 {
  if (!c) return [1, 1, 1];
  return [c.r, c.g, c.b];
}

/**
 * Converts VRM PBR & MToon materials into MMD PMX materials while preserving texture assets.
 */
export async function convertMaterialsAndTextures(
  sourceMaterials: THREE.Material[],
  surfaceCountsByMaterialIndex: Map<number, number>,
): Promise<MaterialConversionResult> {
  const textures: ExtractedTexture[] = [];
  const texturePaths: string[] = [];
  const textureMapByUuid = new Map<string, number>();
  const usedFileNames = new Set<string>();

  const registerTexture = async (
    tex: THREE.Texture | null | undefined,
    hintName: string,
  ): Promise<number> => {
    if (!tex) return -1;
    const existingIdx = textureMapByUuid.get(tex.uuid);
    if (existingIdx !== undefined) return existingIdx;

    const extracted = await extractTextureToPngBytes(tex);
    if (!extracted) return -1;

    const base = sanitizeFileName(tex.name || hintName, `tex_${textures.length}`);
    let fileName = `${base}.png`;
    let counter = 2;
    while (usedFileNames.has(fileName.toLowerCase())) {
      fileName = `${base}_${counter++}.png`;
    }
    usedFileNames.add(fileName.toLowerCase());

    const relPath = `textures/${fileName}`;
    const blob = new Blob([new Uint8Array(extracted.bytes)], { type: 'image/png' });
    const previewUrl = URL.createObjectURL(blob);

    const texIdx = textures.length;
    textures.push({
      id: `tex_${texIdx}`,
      name: fileName,
      fileName: relPath,
      mimeType: 'image/png',
      bytes: extracted.bytes,
      width: extracted.width,
      height: extracted.height,
      previewUrl,
    });
    texturePaths.push(relPath);
    textureMapByUuid.set(tex.uuid, texIdx);
    return texIdx;
  };

  const materials: PMXMaterialData[] = [];

  for (let i = 0; i < sourceMaterials.length; i++) {
    const mat = sourceMaterials[i];
    const surfaceCount = surfaceCountsByMaterialIndex.get(i) ?? 0;
    if (surfaceCount === 0) continue;

    const anyMat = mat as THREE.MeshStandardMaterial & {
      shadeColorFactor?: THREE.Color;
      outlineWidthFactor?: number;
      outlineColorFactor?: THREE.Color;
      outlineWidthMode?: string;
    };

    const baseColor = colorToRgb(anyMat.color);
    const opacity = typeof anyMat.opacity === 'number' ? anyMat.opacity : 1.0;
    const diffuse: Vec4 = [baseColor[0], baseColor[1], baseColor[2], opacity];

    const mainTex = anyMat.map ?? null;
    const textureIndex = await registerTexture(mainTex, mat.name || `material_${i}`);

    // Approximate PBR roughness/metalness -> MMD specular & ambient
    const roughness = typeof anyMat.roughness === 'number' ? anyMat.roughness : 0.7;
    const metalness = typeof anyMat.metalness === 'number' ? anyMat.metalness : 0.0;
    const shininess = Math.max(2, Math.round((1 - roughness) * 60 + metalness * 30));
    const specStrength = Math.min(0.9, (1 - roughness) * 0.4 + metalness * 0.5);
    const specular: Vec3 = [specStrength, specStrength, specStrength];

    const shade = anyMat.shadeColorFactor
      ? colorToRgb(anyMat.shadeColorFactor)
      : ([
          baseColor[0] * 0.55,
          baseColor[1] * 0.55,
          baseColor[2] * 0.55,
        ] as Vec3);

    const doubleSided = mat.side === THREE.DoubleSide;
    const hasOutline =
      typeof anyMat.outlineWidthFactor === 'number' &&
      anyMat.outlineWidthFactor > 0 &&
      anyMat.outlineWidthMode !== 'none';

    let edgeFlag = 0x02 | 0x04 | 0x08; // ground shadow + self shadow map + self shadow
    if (doubleSided) edgeFlag |= 0x01;
    if (hasOutline) edgeFlag |= 0x10;

    const edgeColor: Vec4 = anyMat.outlineColorFactor
      ? [
          anyMat.outlineColorFactor.r,
          anyMat.outlineColorFactor.g,
          anyMat.outlineColorFactor.b,
          1.0,
        ]
      : [0.1, 0.1, 0.1, 1.0];
    const edgeSize = hasOutline
      ? Math.min(2.0, Math.max(0.3, (anyMat.outlineWidthFactor ?? 0.002) * 350))
      : 0.0;

    const alphaMode: 'OPAQUE' | 'MASK' | 'BLEND' = mat.transparent
      ? 'BLEND'
      : mat.alphaTest > 0
        ? 'MASK'
        : 'OPAQUE';

    const matName = mat.name || `Material_${i + 1}`;
    const notes =
      metalness > 0.3 || roughness < 0.35
        ? `تم تقريب خصائص PBR (خشونة ${roughness.toFixed(2)} / معدنية ${metalness.toFixed(2)}) إلى لمعان MMD`
        : undefined;

    materials.push({
      name: matName,
      nameEn: matName,
      diffuse,
      specular,
      shininess,
      ambient: shade,
      edgeFlag,
      edgeColor,
      edgeSize,
      textureIndex,
      sphereTextureIndex: -1,
      sphereMode: 0,
      toonFlag: 1,
      toonIndex: 0,
      memo: `Source: ${matName} (${alphaMode})`,
      surfaceCount,
      sourceMaterialName: matName,
      alphaMode,
      doubleSided,
      notes,
    });
  }

  return {
    materials,
    textures,
    texturePaths,
  };
}
