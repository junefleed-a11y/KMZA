import React, { useRef } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  GitMerge,
  Move3d,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';

interface MainToolbarProps {
  hasModel: boolean;
  skeletonMerged: boolean;
  isBusy: boolean;
  editModeActive: boolean;
  onImportFile: (file: File) => void;
  onLoadSampleVRM: () => void;
  onAutoDetectBones: () => void;
  onToggleBoneEdit: () => void;
  onMergeSkeleton: () => void;
  onValidateModel: () => void;
  onExportPMX: () => void;
  onExportZip: () => void;
}

export const MainToolbar: React.FC<MainToolbarProps> = ({
  hasModel,
  skeletonMerged,
  isBusy,
  editModeActive,
  onImportFile,
  onLoadSampleVRM,
  onAutoDetectBones,
  onToggleBoneEdit,
  onMergeSkeleton,
  onValidateModel,
  onExportPMX,
  onExportZip,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <header className="w-full bg-[#141920] border-b border-white/10 px-3 py-2 flex items-center justify-between gap-3 shrink-0 overflow-x-auto">
      {/* Zone 1: Single-line Brand Wordmark */}
      <div className="flex items-center shrink-0">
        <span className="text-base font-bold tracking-tight text-white font-display whitespace-nowrap">
          VRM2PMX Studio
        </span>
      </div>

      {/* Zone 2: Workflow Toolbar Controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        <input
          ref={fileInputRef}
          type="file"
          accept=".vrm,.glb"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportFile(f);
            e.target.value = '';
          }}
        />

        <button
          type="button"
          disabled={isBusy}
          onClick={() => fileInputRef.current?.click()}
          className="px-2.5 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>تحميل شخصية VRM</span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={onLoadSampleVRM}
          className="px-2.5 py-1.5 rounded-md bg-[#1d242e] hover:bg-[#262f3d] disabled:opacity-50 text-slate-200 border border-white/10 text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5 text-sky-400" />
          <span>تجربة نموذج جاهز</span>
        </button>

        <div className="h-4 w-px bg-white/10 mx-0.5" />

        <button
          type="button"
          disabled={!hasModel || isBusy}
          onClick={onAutoDetectBones}
          className="px-2.5 py-1.5 rounded-md bg-[#1d242e] hover:bg-[#262f3d] disabled:opacity-40 text-slate-200 border border-white/10 text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Wand2 className="w-3.5 h-3.5 text-emerald-400" />
          <span>اكتشاف العظام تلقائياً</span>
        </button>

        <button
          type="button"
          disabled={!hasModel || isBusy}
          onClick={onToggleBoneEdit}
          aria-pressed={editModeActive}
          className={`px-2.5 py-1.5 rounded-md border text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
            editModeActive
              ? 'bg-amber-600 border-amber-500 text-white'
              : 'bg-[#1d242e] hover:bg-[#262f3d] border-white/10 text-slate-200'
          }`}
        >
          <Move3d className="w-3.5 h-3.5" />
          <span>تعديل مواقع العظام</span>
        </button>

        <button
          type="button"
          disabled={!hasModel || isBusy}
          onClick={onMergeSkeleton}
          title="MERGE SKELETON"
          className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-[11px] font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <GitMerge className="w-3.5 h-3.5" />
          <span>دمج الهيكل العظمي</span>
        </button>

        <button
          type="button"
          disabled={!hasModel || isBusy}
          onClick={onValidateModel}
          className="px-2.5 py-1.5 rounded-md bg-[#1d242e] hover:bg-[#262f3d] disabled:opacity-40 text-slate-200 border border-white/10 text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-sky-400" />
          <span>فحص الشخصية</span>
        </button>
      </div>

      {/* Zone 3: Export Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={!skeletonMerged || isBusy}
          onClick={onExportPMX}
          className="px-2.5 py-1.5 rounded-md bg-[#1d242e] hover:bg-[#262f3d] disabled:opacity-40 text-slate-100 border border-white/10 text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5 text-sky-400" />
          <span>تصدير PMX</span>
        </button>

        <button
          type="button"
          disabled={!skeletonMerged || isBusy}
          onClick={onExportZip}
          className="px-2.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-[11px] font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Archive className="w-3.5 h-3.5" />
          <span>تصدير PMX مع الخامات</span>
        </button>
      </div>
    </header>
  );
};
