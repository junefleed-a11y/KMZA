import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Layers,
  ShieldCheck,
  Smile,
  Wind,
  XCircle,
} from 'lucide-react';
import type {
  ExtractedTexture,
  MeshTransferSummary,
  PMXMaterialData,
  PhysicsSummary,
  VRMAnalysisReport,
  VRMExpressionSummary,
  ValidationReport,
} from '../types/vrm2pmx';

interface DetailsInspectorPanelProps {
  activeSection: 'appearance' | 'physics_validation';
  analysis: VRMAnalysisReport | null;
  expressions: VRMExpressionSummary[];
  expressionWeights: Record<string, number>;
  materials: PMXMaterialData[];
  textures: ExtractedTexture[];
  physicsSummary: PhysicsSummary | null;
  transferSummary: MeshTransferSummary | null;
  validationReport: ValidationReport | null;
  onExpressionPreviewChange: (expressionName: string, weight: number) => void;
  onRunValidation: () => void;
}

export const DetailsInspectorPanel: React.FC<DetailsInspectorPanelProps> = ({
  activeSection,
  analysis,
  expressions,
  expressionWeights,
  materials,
  textures,
  physicsSummary,
  transferSummary,
  validationReport,
  onExpressionPreviewChange,
  onRunValidation,
}) => {
  if (!analysis) {
    return (
      <div className="p-5 text-center text-sm text-slate-400">
        استورد شخصية VRM لعرض التعابير والمواد والفيزياء وتقرير الفحص.
      </div>
    );
  }

  if (activeSection === 'appearance') {
    return (
      <div key="tab-appearance" className="flex-1 overflow-y-auto p-3.5 space-y-5">
        {/* Facial Expressions / Morphs */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
              <Smile className="w-4 h-4 text-sky-400" />
              <span>تعابير الوجه (Morphs) · {expressions.length}</span>
            </h3>
            <span className="text-[11px] text-slate-400">معاينة حية</span>
          </div>

          {expressions.length === 0 ? (
            <p className="text-xs text-slate-400 bg-[#12161d] p-3 rounded-lg border border-white/5">
              لا يحتوي ملف VRM على أشكال تعبير (BlendShapes). لن يتم إنشاء تعابير فارغة.
            </p>
          ) : (
            <div className="space-y-2">
              {expressions.map((expr, exprIdx) => {
                const val = expressionWeights[expr.name] ?? 0;
                return (
                  <div
                    key={`${expr.name}_${exprIdx}`}
                    className="p-2.5 rounded-lg bg-[#12161d] border border-white/8 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-white">{expr.pmxName}</span>
                        <span className="text-slate-500">·</span>
                        <span className="text-slate-300 truncate">{expr.arabicLabel}</span>
                      </div>
                      <span className="font-mono-num text-[10px] text-slate-400 shrink-0">
                        {expr.nonEmpty
                          ? `${expr.deltaVertexCount} نقطة`
                          : 'فارغ (مستبعد)'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={val}
                        aria-label={`معاينة تعبير ${expr.arabicLabel}`}
                        onChange={(e) =>
                          onExpressionPreviewChange(expr.name, parseFloat(e.target.value))
                        }
                        className="flex-1 accent-sky-500 cursor-pointer"
                      />
                      <span className="font-mono-num text-[11px] text-sky-300 w-9 text-left">
                        {Math.round(val * 100)}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Converted Materials */}
        <section className="space-y-2.5 pt-2 border-t border-white/10">
          <h3 className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-emerald-400" />
            <span>المواد المحولة إلى PMX · {materials.length}</span>
          </h3>
          <div className="space-y-2">
            {materials.map((mat, idx) => (
              <div
                key={`${mat.name}_${idx}`}
                className="p-2.5 rounded-lg bg-[#12161d] border border-white/8 text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-3.5 h-3.5 rounded-sm border border-white/20 shrink-0"
                      style={{
                        backgroundColor: `rgba(${Math.round(mat.diffuse[0] * 255)}, ${Math.round(mat.diffuse[1] * 255)}, ${Math.round(mat.diffuse[2] * 255)}, ${mat.diffuse[3]})`,
                      }}
                    />
                    <span className="font-semibold text-white truncate">{mat.name}</span>
                  </div>
                  <span className="font-mono-num text-[10px] text-slate-400 shrink-0">
                    {Math.floor(mat.surfaceCount / 3)} مثلث · {mat.alphaMode}
                  </span>
                </div>
                {mat.notes && (
                  <p className="text-[11px] text-amber-300/90">{mat.notes}</p>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Extracted Textures */}
        <section className="space-y-2.5 pt-2 border-t border-white/10">
          <h3 className="text-xs font-bold text-slate-100">
            ملفات الخامات المستخرجة ({textures.length})
          </h3>
          {textures.length === 0 ? (
            <p className="text-xs text-slate-400">لا توجد صور خامات مرفقة في المواد.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {textures.map((tex) => (
                <div
                  key={tex.id}
                  className="p-2 rounded-lg bg-[#12161d] border border-white/8 space-y-1.5"
                >
                  <div className="aspect-square rounded bg-[#0b0e12] overflow-hidden flex items-center justify-center">
                    <img
                      src={tex.previewUrl}
                      alt={tex.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="text-[11px] text-slate-200 truncate font-mono-num">
                    {tex.fileName}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono-num">
                    {tex.width}×{tex.height} · {(tex.bytes.byteLength / 1024).toFixed(1)} KB
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  // Physics & Validation Tab
  return (
    <div key="tab-physics-validation" className="flex-1 overflow-y-auto p-3.5 space-y-5">
      {/* Skin Weight Transfer Summary */}
      {transferSummary && (
        <section className="space-y-2">
          <h3 className="text-xs font-bold text-slate-100">
            توزيع أوزان الجلد المنقولة (Skin Weights)
          </h3>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="p-2.5 rounded-lg bg-[#12161d] border border-white/8">
              <div className="text-slate-400 text-[11px]">BDEF1 / BDEF2</div>
              <div className="font-mono-num text-sm font-bold text-white mt-0.5">
                {transferSummary.bdef1Count} / {transferSummary.bdef2Count}
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-[#12161d] border border-white/8">
              <div className="text-slate-400 text-[11px]">BDEF4 / SDEF</div>
              <div className="font-mono-num text-sm font-bold text-sky-300 mt-0.5">
                {transferSummary.bdef4Count} / {transferSummary.sdefCount}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Physics Conversion Summary */}
      <section className="space-y-2.5 pt-2 border-t border-white/10">
        <h3 className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
          <Wind className="w-4 h-4 text-amber-400" />
          <span>فيزياء الشعر والملابس (SpringBones → PMX)</span>
        </h3>
        {physicsSummary ? (
          <div className="p-3 rounded-lg bg-[#12161d] border border-white/8 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-300">حالة التحويل:</span>
              <span
                className={
                  physicsSummary.supported ? 'text-emerald-400 font-semibold' : 'text-amber-400'
                }
              >
                {physicsSummary.supported
                  ? 'مدعوم ومُولّد بالكامل'
                  : 'غير متوفر في المصدر'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 pt-1 text-center">
              <div className="p-1.5 rounded bg-[#0f1318]">
                <div className="text-[10px] text-slate-400">سلاسل VRM</div>
                <div className="font-mono-num font-bold text-white">
                  {physicsSummary.springChainCount}
                </div>
              </div>
              <div className="p-1.5 rounded bg-[#0f1318]">
                <div className="text-[10px] text-slate-400">أجسام صلبة</div>
                <div className="font-mono-num font-bold text-emerald-300">
                  {physicsSummary.generatedRigidBodies}
                </div>
              </div>
              <div className="p-1.5 rounded bg-[#0f1318]">
                <div className="text-[10px] text-slate-400">مفاصل زنبركية</div>
                <div className="font-mono-num font-bold text-sky-300">
                  {physicsSummary.generatedJoints}
                </div>
              </div>
            </div>
            <ul className="space-y-1 pt-1 text-[11px] text-slate-300">
              {physicsSummary.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-xs text-slate-400">لم يتم تحليل الفيزياء بعد.</p>
        )}
      </section>

      {/* Validation Report */}
      <section className="space-y-2.5 pt-2 border-t border-white/10">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>تقرير فحص الشخصية</span>
          </h3>
          <button
            type="button"
            onClick={onRunValidation}
            className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-medium"
          >
            إعادة الفحص
          </button>
        </div>

        {!validationReport ? (
          <div className="p-3 rounded-lg bg-[#12161d] border border-white/8 text-xs text-slate-300">
            اضغط على <span className="text-emerald-400 font-semibold">دمج الهيكل العظمي</span>{' '}
            ثم <span className="text-sky-400 font-semibold">فحص الشخصية</span> للتحقق من سلامة النموذج قبل التصدير.
          </div>
        ) : (
          <div className="space-y-2">
            <div
              className={`p-3 rounded-lg border text-xs flex items-center justify-between ${
                validationReport.valid
                  ? 'bg-emerald-950/35 border-emerald-500/30 text-emerald-200'
                  : 'bg-rose-950/40 border-rose-500/30 text-rose-200'
              }`}
            >
              <span className="font-bold">
                {validationReport.valid
                  ? 'جاهز للتصدير إلى MMD PMX 2.0'
                  : 'يحتوي النموذج على أخطاء تمنع التصدير السليم'}
              </span>
              <span className="font-mono-num text-[11px]">
                أخطاء: {validationReport.errorCount} · تحذيرات: {validationReport.warningCount}
              </span>
            </div>

            {validationReport.issues.map((issue) => (
              <div
                key={issue.id}
                className="p-2.5 rounded-lg bg-[#12161d] border border-white/8 text-xs space-y-1"
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  {issue.severity === 'error' && (
                    <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  )}
                  {issue.severity === 'warning' && (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  )}
                  {issue.severity === 'fixed' && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  )}
                  {issue.severity === 'info' && (
                    <Info className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                  <span className="text-white">{issue.title}</span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">{issue.detail}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
