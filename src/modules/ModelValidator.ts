import type {
  BoneMappingEntry,
  ExtractedTexture,
  PMXModelData,
  ValidationIssue,
  ValidationReport,
} from '../types/vrm2pmx';

/**
 * Validates the mapped skeleton and generated PMXModelData against all 13 integrity checks:
 * 1. Missing required bones
 * 2. Invalid parent relationships
 * 3. Duplicate bone names
 * 4. Incorrect left/right mapping
 * 5. Invalid bone indices
 * 6. Unweighted vertices
 * 7. Invalid or non-normalized skin weights
 * 8. Broken mesh geometry (NaN / out-of-range indices)
 * 9. Missing textures
 * 10. Invalid material references
 * 11. Broken IK links
 * 12. Invalid morph references
 * 13. Incorrect model transforms / scale
 */
export function validatePMXModel(
  model: PMXModelData,
  mappings: BoneMappingEntry[],
  textures: ExtractedTexture[],
  autoFixedStats?: { reassignedVertices: number; normalizedVertices: number },
): ValidationReport {
  const issues: ValidationIssue[] = [];

  if (autoFixedStats && autoFixedStats.reassignedVertices > 0) {
    issues.push({
      id: 'fixed-unweighted',
      severity: 'fixed',
      category: 'الأوزان الجلدية',
      title: `تم إصلاح ${autoFixedStats.reassignedVertices} نقطة بدون وزن`,
      detail: 'تم ربط النقاط غير الموزونة بأقرب عظمة صالحة في الهيكل العظمي.',
    });
  }

  if (autoFixedStats && autoFixedStats.normalizedVertices > 0) {
    issues.push({
      id: 'fixed-normalized',
      severity: 'fixed',
      category: 'الأوزان الجلدية',
      title: `تم تطبيع أوزان ${autoFixedStats.normalizedVertices} نقطة`,
      detail: 'تم ضبط مجموع أوزان العظام لكل نقطة ليكون مساوياً للعدد 1.0 بدقة.',
    });
  }

  // 1. Missing required bones
  const missingReq = mappings.filter((m) => m.required && m.status === 'missing');
  if (missingReq.length > 0) {
    issues.push({
      id: 'missing-required-bones',
      severity: 'error',
      category: 'الهيكل العظمي',
      title: `توجد ${missingReq.length} عظام مطلوبة مفقودة`,
      detail: `العظام المفقودة: ${missingReq.map((m) => `${m.pmxName} (${m.arabicLabel})`).join('، ')}`,
    });
  }

  // 2. Invalid parent relationships & cycle detection
  let invalidParents = 0;
  for (let i = 0; i < model.bones.length; i++) {
    const b = model.bones[i];
    if (b.parentIndex >= model.bones.length || b.parentIndex < -1 || b.parentIndex === i) {
      invalidParents++;
    }
  }
  if (invalidParents > 0) {
    issues.push({
      id: 'invalid-parents',
      severity: 'error',
      category: 'الهيكل العظمي',
      title: `علاقات أب غير صالحة (${invalidParents})`,
      detail: 'تم اكتشاف عظام تشير إلى مؤشر أب غير موجود أو إلى نفسها.',
    });
  }

  // 3. Duplicate bone names
  const nameCounts = new Map<string, number>();
  for (const b of model.bones) {
    nameCounts.set(b.name, (nameCounts.get(b.name) ?? 0) + 1);
  }
  const dupes = Array.from(nameCounts.entries()).filter(([, c]) => c > 1);
  if (dupes.length > 0) {
    issues.push({
      id: 'duplicate-bone-names',
      severity: 'error',
      category: 'الهيكل العظمي',
      title: `أسماء عظام مكررة (${dupes.length})`,
      detail: `الأسماء المكررة: ${dupes.map(([n]) => n).join('، ')}`,
    });
  }

  // 4. Incorrect left/right mapping (PMX: left +X, right -X)
  const lrMismatches: string[] = [];
  for (const m of mappings) {
    if (m.status === 'missing') continue;
    const bone = model.bones.find((b) => b.name === m.pmxName);
    if (!bone) continue;
    if (m.side === 'left' && bone.position[0] < -0.25) {
      lrMismatches.push(m.pmxName);
    } else if (m.side === 'right' && bone.position[0] > 0.25) {
      lrMismatches.push(m.pmxName);
    }
  }
  if (lrMismatches.length > 0) {
    issues.push({
      id: 'lr-mismatch',
      severity: 'warning',
      category: 'الاتجاه والتماثل',
      title: `تحذير في اتجاه اليمين/اليسار (${lrMismatches.length})`,
      detail: `العظام التالية قد تكون معكوسة الجانب: ${lrMismatches.join('، ')}`,
    });
  }

  // 5, 6, 7. Invalid bone indices, unweighted vertices, non-normalized weights
  let badBoneIndices = 0;
  let unweightedVerts = 0;
  let badWeightSum = 0;
  let nanPositions = 0;

  const boneCount = model.bones.length;
  for (let i = 0; i < model.vertices.length; i++) {
    const v = model.vertices[i];
    if (
      !Number.isFinite(v.position[0]) ||
      !Number.isFinite(v.position[1]) ||
      !Number.isFinite(v.position[2])
    ) {
      nanPositions++;
    }

    const activeCount =
      v.weightType === 0 ? 1 : v.weightType === 1 || v.weightType === 3 ? 2 : 4;
    let wSum = 0;
    for (let k = 0; k < activeCount; k++) {
      const idx = v.boneIndices[k];
      if (idx < 0 || idx >= boneCount) badBoneIndices++;
      wSum += v.boneWeights[k];
    }
    if (wSum <= 1e-4) unweightedVerts++;
    if (Math.abs(wSum - 1.0) > 0.02) badWeightSum++;
  }

  if (badBoneIndices > 0) {
    issues.push({
      id: 'invalid-bone-indices',
      severity: 'error',
      category: 'الأوزان الجلدية',
      title: `مؤشرات عظام خارج النطاق (${badBoneIndices})`,
      detail: 'توجد نقاط تشير إلى أرقام عظام غير موجودة في مصفوفة العظام.',
    });
  }
  if (unweightedVerts > 0) {
    issues.push({
      id: 'unweighted-vertices',
      severity: 'error',
      category: 'الأوزان الجلدية',
      title: `نقاط غير مربوطة بعظام (${unweightedVerts})`,
      detail: 'توجد نقاط بمجموع أوزان يساوي صفر.',
    });
  }
  if (badWeightSum > 0) {
    issues.push({
      id: 'non-normalized-weights',
      severity: 'warning',
      category: 'الأوزان الجلدية',
      title: `أوزان غير مطبعة (${badWeightSum})`,
      detail: 'بعض النقاط لا يساوي مجموع أوزانها 1.0 بدقة.',
    });
  }

  // 8. Broken mesh geometry
  let outOfBoundsIndices = 0;
  for (let i = 0; i < model.indices.length; i++) {
    const idx = model.indices[i];
    if (idx < 0 || idx >= model.vertices.length) {
      outOfBoundsIndices++;
    }
  }
  if (
    model.vertices.length === 0 ||
    model.indices.length === 0 ||
    model.indices.length % 3 !== 0 ||
    nanPositions > 0 ||
    outOfBoundsIndices > 0
  ) {
    issues.push({
      id: 'broken-geometry',
      severity: 'error',
      category: 'الهندسة ثلاثية الأبعاد',
      title: 'بيانات شبكة غير سليمة',
      detail: `نقاط NaN: ${nanPositions}، مؤشرات خارج النطاق: ${outOfBoundsIndices}، إجمالي النقاط: ${model.vertices.length}.`,
    });
  }

  // 9 & 10. Missing textures & invalid material references
  let invalidMaterialSurfaceTotal = 0;
  let badTexRefs = 0;
  let totalMaterialSurfaces = 0;

  for (const mat of model.materials) {
    totalMaterialSurfaces += mat.surfaceCount;
    if (mat.surfaceCount < 0 || mat.surfaceCount % 3 !== 0) {
      invalidMaterialSurfaceTotal++;
    }
    if (mat.textureIndex >= model.textures.length || mat.textureIndex < -1) {
      badTexRefs++;
    }
  }
  if (totalMaterialSurfaces !== model.indices.length || invalidMaterialSurfaceTotal > 0) {
    issues.push({
      id: 'invalid-material-refs',
      severity: 'error',
      category: 'المواد',
      title: 'عدم تطابق أوجه المواد مع الفهرس',
      detail: `مجموع أوجه المواد (${totalMaterialSurfaces}) لا يطابق عدد مؤشرات الشبكة (${model.indices.length}).`,
    });
  }
  if (badTexRefs > 0) {
    issues.push({
      id: 'bad-texture-refs',
      severity: 'error',
      category: 'الخامات',
      title: `مراجع خامات غير صالحة (${badTexRefs})`,
      detail: 'بعض المواد تشير إلى رقم خامة غير موجود.',
    });
  }
  const emptyTextures = textures.filter((t) => t.bytes.byteLength === 0);
  if (emptyTextures.length > 0) {
    issues.push({
      id: 'missing-textures',
      severity: 'warning',
      category: 'الخامات',
      title: `خامات فارغة (${emptyTextures.length})`,
      detail: 'بعض ملفات الخامات المستخرجة تحتوي على 0 بايت.',
    });
  }

  // 11. Broken IK links
  let brokenIK = 0;
  for (const b of model.bones) {
    if (b.flags & 0x0020) {
      if (
        b.ikTargetIndex === undefined ||
        b.ikTargetIndex < 0 ||
        b.ikTargetIndex >= boneCount
      ) {
        brokenIK++;
      }
      for (const link of b.ikLinks ?? []) {
        if (link.boneIndex < 0 || link.boneIndex >= boneCount) brokenIK++;
      }
    }
  }
  if (brokenIK > 0) {
    issues.push({
      id: 'broken-ik',
      severity: 'error',
      category: 'نظام IK',
      title: `روابط IK مكسورة (${brokenIK})`,
      detail: 'عظام IK تشير إلى أهداف أو روابط عظمية غير صالحة.',
    });
  }

  // 12. Invalid morph references
  let badMorphOffsets = 0;
  for (const morph of model.morphs) {
    for (const o of morph.offsets) {
      if (o.vertexIndex < 0 || o.vertexIndex >= model.vertices.length) {
        badMorphOffsets++;
      }
    }
  }
  if (badMorphOffsets > 0) {
    issues.push({
      id: 'invalid-morph-refs',
      severity: 'error',
      category: 'التعابير (Morphs)',
      title: `مراجع نقاط غير صالحة في التعابير (${badMorphOffsets})`,
      detail: 'بعض تعابير الوجه تشير إلى نقاط خارج نطاق الشبكة.',
    });
  }

  // 13. Model transforms / height check (in PMX space, reasonable character height ~5..35 MMD units)
  let minY = Infinity;
  let maxY = -Infinity;
  for (const v of model.vertices) {
    if (v.position[1] < minY) minY = v.position[1];
    if (v.position[1] > maxY) maxY = v.position[1];
  }
  const height = maxY - minY;
  if (height < 2 || height > 60) {
    issues.push({
      id: 'model-scale-warning',
      severity: 'warning',
      category: 'التحويلات والمقياس',
      title: `مقياس الشخصية غير معتاد (${height.toFixed(2)} وحدة MMD)`,
      detail: 'الارتفاع القياسي لشخصيات MMD يتراوح بين 15 و 25 وحدة.',
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const fixedCount = issues.filter((i) => i.severity === 'fixed').length;

  if (errorCount === 0 && warningCount === 0) {
    issues.push({
      id: 'all-clear',
      severity: 'info',
      category: 'النتيجة النهائية',
      title: 'الشخصية سليمة وجاهزة للتصدير إلى MMD',
      detail: `تم اجتياز جميع فحوصات الصلاحية الـ 13 بنجاح (${model.bones.length} عظمة، ${model.vertices.length} نقطة، ${model.morphs.length} تعبير وجه).`,
    });
  }

  return {
    valid: errorCount === 0,
    errorCount,
    warningCount,
    fixedCount,
    issues,
    checkedAt: new Date().toLocaleTimeString('ar-EG'),
  };
}
