import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Play,
  RotateCcw,
  Sliders,
  Square,
  XCircle,
} from 'lucide-react';
import {
  RIG_TEST_PRESETS,
  type ManualBoneRotationsDeg,
} from '../modules/RigAnimationTester';
import type {
  DeformationDetectionReport,
  PMXBoneData,
  RigTestPoseId,
  Vec3,
} from '../types/vrm2pmx';

interface RigTestPanelProps {
  hasModel: boolean;
  skeletonMerged: boolean;
  pmxBones: PMXBoneData[];
  activePose: RigTestPoseId;
  manualRotations: ManualBoneRotationsDeg;
  deformationReport: DeformationDetectionReport | null;
  onSelectPose: (pose: RigTestPoseId) => void;
  onUpdateManualRotation: (boneName: string, eulerDeg: Vec3) => void;
  onResetToNeutral: () => void;
  onRunDeformationCheck: () => void;
  onRequestMerge: () => void;
}

const KEY_TEST_BONES = [
  '左肩',
  '左腕',
  '左ひじ',
  '左手首',
  '右肩',
  '右腕',
  '右ひじ',
  '右手首',
  '上半身',
  '上半身2',
  '首',
  '頭',
  '左足',
  '左ひざ',
  '左足首',
  '右足',
  '右ひざ',
  '右足首',
];

export const RigTestPanel: React.FC<RigTestPanelProps> = ({
  hasModel,
  skeletonMerged,
  pmxBones,
  activePose,
  manualRotations,
  deformationReport,
  onSelectPose,
  onUpdateManualRotation,
  onResetToNeutral,
  onRunDeformationCheck,
  onRequestMerge,
}) => {
  const selectableBones = useMemo(() => {
    if (pmxBones.length === 0) return [];
    const byName = new Map(pmxBones.map((b) => [b.name, b]));
    const prioritized: PMXBoneData[] = [];
    const seen = new Set<string>();
    for (const k of KEY_TEST_BONES) {
      const b = byName.get(k);
      if (b) {
        prioritized.push(b);
        seen.add(b.name);
      }
    }
    for (const b of pmxBones) {
      if (!seen.has(b.name)) prioritized.push(b);
    }
    return prioritized;
  }, [pmxBones]);

  const [selectedTestBone, setSelectedTestBone] = useState<string>('左腕');

  const activeBoneName = useMemo(() => {
    if (selectableBones.some((b) => b.name === selectedTestBone)) {
      return selectedTestBone;
    }
    return selectableBones[0]?.name ?? '左腕';
  }, [selectableBones, selectedTestBone]);

  const curDeg: Vec3 = manualRotations[activeBoneName] ?? [0, 0, 0];

  if (!hasModel) {
    return (
      <div className="p-5 text-center text-sm text-slate-400">
        استورد شخصية VRM أولاً ثم ادمج الهيكل العظمي لاختبار الحركة والمفاصل ونظام IK.
      </div>
    );
  }

  return (
    <div key="tab-rig-test" className="flex-1 overflow-y-auto p-3.5 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
        <div>
          <h3 className="text-xs font-bold text-white tracking-wide">
            ANIMATION &amp; RIG TEST
          </h3>
          <p className="text-[11px] text-slate-400">
            اختبار الحركة والمفاصل ونظام IK والتشوهات في الزمن الحقيقي
          </p>
        </div>
        <button
          type="button"
          onClick={onResetToNeutral}
          className="px-2.5 py-1 rounded bg-[#10141a] hover:bg-[#1f2733] border border-white/10 text-[11px] text-slate-200 flex items-center gap-1 shrink-0"
        >
          <RotateCcw className="w-3 h-3" />
          <span>وضعية محايدة</span>
        </button>
      </div>

      {!skeletonMerged && (
        <div className="p-3 rounded-lg bg-amber-950/35 border border-amber-500/30 text-xs space-y-2">
          <p className="text-amber-200 leading-relaxed">
            قم بدمج الهيكل العظمي (Merge Skeleton) لتطبيق أوزان PMX الحقيقية وتشغيل اختبارات IK والحركة الحية على الشبكة.
          </p>
          <button
            type="button"
            onClick={onRequestMerge}
            className="w-full py-1.5 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs transition-colors"
          >
            دمج الهيكل العظمي الآن
          </button>
        </div>
      )}

      {/* 10 Test Pose Buttons */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-sky-400" />
            <span>اختبارات الحركة القياسية (10)</span>
          </span>
          {activePose === 'full_body_test' && (
            <span className="text-[10px] text-emerald-400 flex items-center gap-1">
              <Play className="w-3 h-3 fill-current" />
              <span>حركة نشطة</span>
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {RIG_TEST_PRESETS.map((preset) => {
            const isActive = activePose === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={!skeletonMerged}
                onClick={() =>
                  onSelectPose(
                    preset.isAnimated && isActive ? 'neutral' : preset.id,
                  )
                }
                title={preset.descriptionAr}
                className={`p-2 rounded-lg border text-right transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                  isActive
                    ? 'bg-sky-600/25 border-sky-400 text-white'
                    : 'bg-[#11161d] border-white/10 text-slate-200 hover:bg-[#1a222d]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold truncate" dir="ltr">
                    {preset.nameEn}
                  </span>
                  {preset.isAnimated && isActive && (
                    <Square className="w-3 h-3 text-rose-400 fill-current shrink-0" />
                  )}
                </div>
                <div className="text-[10px] text-slate-400 truncate mt-0.5">
                  {preset.nameAr}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Individual Bone Rotation Controls */}
      <section className="space-y-2.5 pt-2 border-t border-white/10">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-amber-400" />
            <span>تدوير مفصل فردي (Manual Bone Test)</span>
          </h4>
        </div>

        <select
          value={activeBoneName}
          disabled={!skeletonMerged || selectableBones.length === 0}
          onChange={(e) => setSelectedTestBone(e.target.value)}
          aria-label="اختيار عظمة للاختبار اليدوي"
          className="w-full px-2.5 py-1.5 rounded-lg bg-[#0f1318] border border-white/10 text-xs text-slate-100 focus:outline-none focus:border-sky-500 disabled:opacity-50"
        >
          {selectableBones.map((b) => (
            <option key={b.name} value={b.name}>
              {b.name} ({b.nameEn})
            </option>
          ))}
        </select>

        <div className="space-y-2 p-2.5 rounded-lg bg-[#11161d] border border-white/8">
          {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
            <div key={axis} className="flex items-center gap-2 text-xs">
              <span className="w-4 font-mono-num text-slate-400">{axis}</span>
              <input
                type="range"
                min={-150}
                max={150}
                step={1}
                disabled={!skeletonMerged}
                value={curDeg[idx]}
                aria-label={`زاوية دوران ${axis} للعظمة ${activeBoneName}`}
                onChange={(e) => {
                  const next: Vec3 = [...curDeg] as Vec3;
                  next[idx] = parseFloat(e.target.value);
                  onUpdateManualRotation(activeBoneName, next);
                }}
                className="flex-1 accent-amber-500 cursor-pointer disabled:opacity-40"
              />
              <span className="w-11 text-left font-mono-num text-[11px] text-amber-300">
                {curDeg[idx]}°
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Automatic Deformation Detection */}
      <section className="space-y-2.5 pt-2 border-t border-white/10">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-slate-200">
            كشف التشوهات التلقائي (Auto Deformation Check)
          </h4>
          <button
            type="button"
            disabled={!skeletonMerged}
            onClick={onRunDeformationCheck}
            className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-45 text-white text-[11px] font-medium"
          >
            فحص الآن
          </button>
        </div>

        {!deformationReport ? (
          <p className="text-[11px] text-slate-400 bg-[#11161d] p-2.5 rounded-lg border border-white/8">
            سيتم فحص التمدد والالتواء ومحاور المفاصل وأخطاء IK تلقائياً فور دمج الهيكل.
          </p>
        ) : (
          <div className="space-y-2">
            <div
              className={`p-2.5 rounded-lg border text-xs flex items-center justify-between ${
                deformationReport.passed
                  ? 'bg-emerald-950/35 border-emerald-500/30 text-emerald-200'
                  : 'bg-amber-950/35 border-amber-500/35 text-amber-200'
              }`}
            >
              <span className="flex items-center gap-1.5 font-bold">
                {deformationReport.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                )}
                <span>
                  {deformationReport.passed
                    ? 'جميع اختبارات الحركة وIK سليمة'
                    : `تم رصد ${deformationReport.warnings.length} ملاحظات في التشوه/الهيكل`}
                </span>
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <div className="p-2 rounded bg-[#11161d] border border-white/8">
                <div className="text-slate-400">نسبة التمدد / الانكماش</div>
                <div className="font-mono-num text-white font-semibold mt-0.5">
                  {deformationReport.maxEdgeStretchRatio}× / {deformationReport.minEdgeCollapseRatio}×
                </div>
              </div>
              <div className="p-2 rounded bg-[#11161d] border border-white/8">
                <div className="text-slate-400">دقة تتبع IK (يسار / يمين)</div>
                <div className="font-mono-num text-sky-300 font-semibold mt-0.5">
                  {deformationReport.leftIkResidualError} / {deformationReport.rightIkResidualError}
                </div>
              </div>
            </div>

            {deformationReport.warnings.map((w) => (
              <div
                key={w.id}
                className="p-2.5 rounded-lg bg-[#11161d] border border-white/10 text-xs space-y-1"
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  {w.severity === 'error' ? (
                    <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  )}
                  <span className="text-white">{w.title}</span>
                  <span className="text-[10px] font-mono-num text-sky-300 mr-auto">
                    {w.boneName}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">{w.detail}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
