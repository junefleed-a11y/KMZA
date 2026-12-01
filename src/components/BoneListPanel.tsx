import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Eye,
  EyeOff,
  Move3d,
  RotateCcw,
  Search,
  XCircle,
} from 'lucide-react';
import type {
  AuxiliaryBoneInfo,
  BoneMappingEntry,
  RestPoseDiagnostics,
  Vec3,
} from '../types/vrm2pmx';
import type { BoneEditMode } from './Viewport3D';

interface BoneListPanelProps {
  mappings: BoneMappingEntry[];
  auxiliaryBones: AuxiliaryBoneInfo[];
  selectedBoneId: string | null;
  editMode: BoneEditMode;
  propagateChildren: boolean;
  restPoseDiagnostics: RestPoseDiagnostics | null;
  restPoseEnabled: boolean;
  targetArmDropDeg: number;
  onToggleRestPose: (enabled: boolean) => void;
  onChangeArmDropDeg: (deg: number) => void;
  onSelectBone: (boneId: string) => void;
  onEditBonePosition: (boneId: string, mode: BoneEditMode) => void;
  onUpdateBoneCoords: (boneId: string, pos: Vec3) => void;
  onToggleBoneVisibility: (boneId: string) => void;
  onToggleForceCreate: (boneId: string) => void;
  onResetBonePosition: (boneId: string) => void;
  onTogglePropagateChildren: () => void;
}

type StatusFilter = 'all' | 'detected' | 'verify' | 'missing';

export const BoneListPanel: React.FC<BoneListPanelProps> = ({
  mappings,
  auxiliaryBones,
  selectedBoneId,
  editMode,
  propagateChildren,
  restPoseDiagnostics,
  restPoseEnabled,
  targetArmDropDeg,
  onToggleRestPose,
  onChangeArmDropDeg,
  onSelectBone,
  onEditBonePosition,
  onUpdateBoneCoords,
  onToggleBoneVisibility,
  onToggleForceCreate,
  onResetBonePosition,
  onTogglePropagateChildren,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const counts = useMemo(() => {
    let detected = 0;
    let verify = 0;
    let missing = 0;
    for (const m of mappings) {
      if (m.status === 'detected') detected++;
      else if (m.status === 'verify') verify++;
      else missing++;
    }
    return { all: mappings.length, detected, verify, missing };
  }, [mappings]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mappings.filter((m) => {
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      if (!q) return true;
      return (
        m.pmxName.toLowerCase().includes(q) ||
        m.pmxNameEn.toLowerCase().includes(q) ||
        m.arabicLabel.toLowerCase().includes(q) ||
        (m.sourceNodeName?.toLowerCase().includes(q) ?? false) ||
        (m.vrmBoneName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [mappings, search, statusFilter]);

  const selectedBone = useMemo(
    () => mappings.find((m) => m.id === selectedBoneId) ?? null,
    [mappings, selectedBoneId],
  );

  const renderStatusIndicator = (status: BoneMappingEntry['status']) => {
    if (status === 'detected') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>مكتشف</span>
        </span>
      );
    }
    if (status === 'verify') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] text-amber-400">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>تحقق</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-rose-400">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        <span>مفقود</span>
      </span>
    );
  };

  if (mappings.length === 0) {
    return (
      <div className="p-5 text-center text-sm text-slate-400 space-y-2">
        <p className="text-slate-200 font-medium">لا توجد عظام محملة بعد</p>
        <p className="text-xs leading-relaxed">
          قم باستيراد ملف VRM أو تحميل النموذج التجريبي لبدء التحليل التلقائي ورسم عظام MMD.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Search & Status Filter */}
      <div className="p-3 border-b border-white/10 space-y-2.5 shrink-0">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث باسم العظمة (ياباني / عربي / VRM)..."
            aria-label="بحث في قائمة العظام"
            className="w-full pr-9 pl-3 py-1.5 rounded-lg bg-[#0f1318] border border-white/10 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>

        <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[#0f1318]">
          {(
            [
              ['all', `الكل (${counts.all})`],
              ['detected', `سليم (${counts.detected})`],
              ['verify', `تحقق (${counts.verify})`],
              ['missing', `مفقود (${counts.missing})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`py-1 px-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap truncate ${
                statusFilter === key
                  ? 'bg-[#222b38] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Controlled Rest-Pose A-Pose Correction */}
        {restPoseDiagnostics && (
          <div className="p-2 rounded-lg bg-[#11161d] border border-white/10 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 font-semibold text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={restPoseEnabled}
                  onChange={(e) => onToggleRestPose(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>تصحيح وضعية A-Pose (تحديث الشبكة والعظام)</span>
              </label>
              <span className="font-mono-num text-emerald-400">
                {restPoseDiagnostics.leftArmAngleDeg}° / {restPoseDiagnostics.rightArmAngleDeg}°
              </span>
            </div>
            {restPoseEnabled && (
              <div className="flex items-center gap-2">
                <span className="text-slate-400 shrink-0">زاوية خفض الذراعين:</span>
                <input
                  type="range"
                  min={15}
                  max={45}
                  step={1}
                  value={targetArmDropDeg}
                  aria-label="زاوية خفض الذراعين في A-Pose"
                  onChange={(e) => onChangeArmDropDeg(parseInt(e.target.value, 10))}
                  className="flex-1 accent-emerald-500 cursor-pointer"
                />
                <span className="font-mono-num text-sky-300 w-8 text-left">
                  {targetArmDropDeg}°
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Selected Bone Placement Inspector */}
      {selectedBone && (
        <div className="p-3 bg-[#1a212b] border-b border-white/10 space-y-2.5 shrink-0">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-white">{selectedBone.pmxName}</span>
                <span className="text-xs text-slate-400">·</span>
                <span className="text-xs text-sky-300 font-medium">
                  {selectedBone.arabicLabel}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                المصدر: {selectedBone.sourceNodeName || selectedBone.vrmBoneName || 'عظمة تحكم / مفقودة'}
              </div>
            </div>
            {renderStatusIndicator(selectedBone.status)}
          </div>

          {selectedBone.statusReason && (
            <p className="text-[11px] text-slate-300">{selectedBone.statusReason}</p>
          )}

          {/* Numeric XYZ Position Inputs */}
          <div className="grid grid-cols-3 gap-2">
            {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
              <label key={axis} className="block">
                <span className="block text-[10px] text-slate-400 mb-0.5 font-mono-num">
                  {axis} (متر)
                </span>
                <input
                  type="number"
                  step={0.01}
                  value={Number(selectedBone.position[idx].toFixed(4))}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    if (!Number.isFinite(val)) return;
                    const next: Vec3 = [...selectedBone.position] as Vec3;
                    next[idx] = val;
                    onUpdateBoneCoords(selectedBone.id, next);
                  }}
                  className="w-full px-2 py-1 rounded bg-[#0f1318] border border-white/10 text-xs text-slate-100 font-mono-num focus:outline-none focus:border-sky-500"
                />
              </label>
            ))}
          </div>

          {/* Placement Tools */}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() =>
                onEditBonePosition(
                  selectedBone.id,
                  editMode === 'gizmo' ? 'select' : 'gizmo',
                )
              }
              className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors ${
                editMode === 'gizmo'
                  ? 'bg-amber-600 text-white'
                  : 'bg-[#0f1318] hover:bg-[#242d3b] text-slate-200 border border-white/10'
              }`}
            >
              <Move3d className="w-3.5 h-3.5" />
              <span>محاور السحب 3D</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onEditBonePosition(
                  selectedBone.id,
                  editMode === 'pickOnMesh' ? 'select' : 'pickOnMesh',
                )
              }
              className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors ${
                editMode === 'pickOnMesh'
                  ? 'bg-amber-600 text-white'
                  : 'bg-[#0f1318] hover:bg-[#242d3b] text-slate-200 border border-white/10'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>تعيين بالنقر على الجسم</span>
            </button>

            <button
              type="button"
              onClick={() => onResetBonePosition(selectedBone.id)}
              className="px-2 py-1.5 rounded-md bg-[#0f1318] hover:bg-[#242d3b] text-slate-300 border border-white/10 text-[11px] flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>إعادة</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300 pt-1">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={propagateChildren}
                onChange={onTogglePropagateChildren}
                className="accent-sky-500"
              />
              <span>تحريك العظام التابعة معها</span>
            </label>

            {selectedBone.status === 'missing' && !selectedBone.required && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-sky-300">
                <input
                  type="checkbox"
                  checked={Boolean(selectedBone.forceCreate)}
                  onChange={() => onToggleForceCreate(selectedBone.id)}
                  className="accent-sky-500"
                />
                <span>إنشاء في PMX رغم عدم وجودها</span>
              </label>
            )}
          </div>
        </div>
      )}

      {/* Bone List */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/5">
        {filtered.map((m) => {
          const isSelected = m.id === selectedBoneId;
          return (
            <div
              key={m.id}
              className={`px-3 py-2.5 transition-colors ${
                isSelected ? 'bg-sky-950/45' : 'hover:bg-white/[0.03]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelectBone(m.id)}
                  className="text-right flex-1 min-w-0 focus:outline-none"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-white whitespace-nowrap">
                      {m.pmxName}
                    </span>
                    <span className="text-slate-500">·</span>
                    <span className="text-xs text-slate-300 truncate">
                      {m.arabicLabel}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400">
                    <span className="truncate">
                      {m.sourceNodeName ||
                        (m.isControlBone ? 'تحكم MMD' : m.vrmBoneName || 'غير مرتبط')}
                    </span>
                    <span className="text-slate-600">·</span>
                    <span className="font-mono-num text-[10px] text-slate-400 dir-ltr">
                      ({m.position[0].toFixed(2)}, {m.position[1].toFixed(2)},{' '}
                      {m.position[2].toFixed(2)})
                    </span>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  {renderStatusIndicator(m.status)}
                  <button
                    type="button"
                    onClick={() => onToggleBoneVisibility(m.id)}
                    aria-label={
                      m.visible ? `إخفاء ${m.pmxName}` : `إظهار ${m.pmxName}`
                    }
                    className="p-1.5 rounded hover:bg-white/10 text-slate-400 hover:text-white"
                  >
                    {m.visible ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5 text-slate-600" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectBone(m.id);
                      onEditBonePosition(m.id, 'gizmo');
                    }}
                    aria-label={`تعديل موضع ${m.pmxName}`}
                    className="p-1.5 rounded hover:bg-white/10 text-slate-300 hover:text-amber-300"
                  >
                    <Move3d className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}

        {/* Auxiliary Hair & Accessory Bones Section */}
        {auxiliaryBones.length > 0 && statusFilter === 'all' && !search && (
          <div className="px-3 py-3 bg-[#12161d]">
            <div className="text-xs font-semibold text-slate-200 mb-2">
              عظام الشعر والملحقات المحفوظة ({auxiliaryBones.length})
            </div>
            <div className="space-y-1.5">
              {auxiliaryBones.map((aux) => (
                <div
                  key={aux.id}
                  className="flex items-center justify-between text-[11px] text-slate-300 py-1 border-b border-white/5 last:border-0"
                >
                  <span className="truncate font-mono-num">{aux.pmxName}</span>
                  <span className="text-slate-400 text-[10px]">
                    {aux.isSpringBone ? 'فيزياء شعر/ملابس' : 'ملحق'} · الأب:{' '}
                    {aux.parentPmxId}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
