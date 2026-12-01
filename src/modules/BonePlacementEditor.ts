import type { BoneMappingEntry, Vec3 } from '../types/vrm2pmx';

/**
 * Updates a bone's position and optionally propagates the delta to its dependent child bones.
 * Also re-evaluates L/R side warnings and marks manually placed missing bones as 'detected'.
 */
export function updateBonePositionWithHierarchy(
  mappings: BoneMappingEntry[],
  boneId: string,
  newPosition: Vec3,
  propagateToChildren = true,
): BoneMappingEntry[] {
  const target = mappings.find((m) => m.id === boneId);
  if (!target) return mappings;

  const delta: Vec3 = [
    newPosition[0] - target.position[0],
    newPosition[1] - target.position[1],
    newPosition[2] - target.position[2],
  ];

  // Collect all descendant bone IDs if propagation is enabled
  const descendantIds = new Set<string>();
  if (propagateToChildren) {
    const queue = [boneId];
    while (queue.length > 0) {
      const currId = queue.shift()!;
      for (const m of mappings) {
        if (m.parentId === currId && !descendantIds.has(m.id)) {
          descendantIds.add(m.id);
          queue.push(m.id);
        }
      }
    }
  }

  return mappings.map((entry) => {
    if (entry.id === boneId) {
      let nextStatus = entry.status;
      let nextReason = entry.statusReason;

      if (entry.status === 'missing') {
        nextStatus = 'detected';
        nextReason = 'تم تحديد الموضع يدوياً من قبل المستخدم';
      }
      if (entry.side === 'left' && newPosition[0] < -0.02) {
        nextStatus = 'verify';
        nextReason = 'موضع العظمة اليسرى في الجانب السالب (X-) — يرجى التحقق';
      } else if (entry.side === 'right' && newPosition[0] > 0.02) {
        nextStatus = 'verify';
        nextReason = 'موضع العظمة اليمنى في الجانب الموجب (X+) — يرجى التحقق';
      } else if (entry.status === 'verify') {
        nextStatus = 'detected';
        nextReason = 'تم التحقق من الموضع يدوياً';
      }

      return {
        ...entry,
        position: [newPosition[0], newPosition[1], newPosition[2]],
        status: nextStatus,
        statusReason: nextReason,
        forceCreate: entry.isFinger ? true : entry.forceCreate,
      };
    }

    if (propagateToChildren && descendantIds.has(entry.id)) {
      return {
        ...entry,
        position: [
          entry.position[0] + delta[0],
          entry.position[1] + delta[1],
          entry.position[2] + delta[2],
        ],
      };
    }

    return entry;
  });
}

export function toggleBoneVisibility(
  mappings: BoneMappingEntry[],
  boneId: string,
): BoneMappingEntry[] {
  return mappings.map((m) =>
    m.id === boneId ? { ...m, visible: !m.visible } : m,
  );
}

export function resetBonePositions(
  mappings: BoneMappingEntry[],
  boneId?: string,
): BoneMappingEntry[] {
  return mappings.map((m) => {
    if (boneId && m.id !== boneId) return m;
    return {
      ...m,
      position: [...m.originalPosition] as Vec3,
    };
  });
}
