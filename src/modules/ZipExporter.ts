import JSZip from 'jszip';
import type { ExtractedTexture, PMXModelData } from '../types/vrm2pmx';
import { serializePMX } from './PMXExporter';

/**
 * Generates a ZIP package containing:
 * Character/
 *   Character.pmx
 *   textures/<actual texture files>
 *   README.txt
 */
export async function exportModelPackageZip(
  pmxModel: PMXModelData,
  textures: ExtractedTexture[],
  pmxBytesOverride?: Uint8Array,
): Promise<Uint8Array> {
  const zip = new JSZip();
  const rootFolderName = 'Character';
  const folder = zip.folder(rootFolderName);
  if (!folder) {
    throw new Error('تعذر إنشاء مجلد الأرشيف المضغوط');
  }

  const pmxBytes = pmxBytesOverride ?? serializePMX(pmxModel);
  const safeBaseName =
    (pmxModel.modelNameEn || pmxModel.modelName || 'Character')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '') || 'Character';

  folder.file(`${safeBaseName}.pmx`, pmxBytes);

  for (const tex of textures) {
    // tex.fileName is already e.g. "textures/body.png"
    folder.file(tex.fileName, tex.bytes);
  }

  const readmeLines = [
    `VRM2PMX Studio - Exported Model Package`,
    `=======================================`,
    `Model Name: ${pmxModel.modelName} (${pmxModel.modelNameEn})`,
    `PMX Version: 2.0 (UTF-16LE)`,
    `Vertices: ${pmxModel.vertices.length}`,
    `Triangles: ${Math.floor(pmxModel.indices.length / 3)}`,
    `Materials: ${pmxModel.materials.length}`,
    `Textures: ${textures.length}`,
    `Bones: ${pmxModel.bones.length}`,
    `Morphs: ${pmxModel.morphs.length}`,
    `Rigid Bodies: ${pmxModel.rigidBodies.length}`,
    `Joints: ${pmxModel.joints.length}`,
    ``,
    `Texture Files:`,
    ...textures.map((t) => `  - ${t.fileName} (${t.width}x${t.height})`),
    ``,
    `Usage in MikuMikuDance (MMD):`,
    `1. Extract the entire "${rootFolderName}" folder without moving "${safeBaseName}.pmx" away from "textures/".`,
    `2. Open MikuMikuDance and load "${safeBaseName}.pmx".`,
  ];

  folder.file('README.txt', readmeLines.join('\r\n'));

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
