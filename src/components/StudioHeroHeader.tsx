import React from "react";
import { motion } from "framer-motion";
import { FolderPlus, Layers, Wand2 } from "lucide-react";
import { AnimatedCounter, VinylApertureEmblem } from "./MotionPrimitives";

interface StudioHeroHeaderProps {
  audioPlaying: boolean;
  loading: boolean;
  recursive: boolean;
  onToggleRecursive: (next: boolean) => void;
  onPickDirectory: () => void;
  onOpenBatchModal: () => void;
  selectedCount: number;
  elapsedMs: number | null;
  counts: {
    total: number;
    audio: number;
    image: number;
    video: number;
    hasGps: number;
    brokenKorean: number;
  };
}

export const StudioHeroHeader: React.FC<StudioHeroHeaderProps> = ({
  audioPlaying,
  loading,
  recursive,
  onToggleRecursive,
  onPickDirectory,
  onOpenBatchModal,
  selectedCount,
  elapsedMs,
  counts,
}) => {
  return (
    <div className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-5 shrink-0">
      {/* Left: Giant Editorial STUDI[O] Wordmark + Action Pills */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center select-none">
          <span className="text-[32px] leading-none font-black tracking-[-0.04em] text-white">
            STUDI
          </span>
          <VinylApertureEmblem spinning={audioPlaying || loading} size={34} />
        </div>

        {/* Black/Orange Pill Buttons inspired by "+ New v" in Reference */}
        <div className="flex items-center gap-2">
          <motion.button
            type="button"
            whileHover={{ scale: 1.04, y: -1 }}
            whileTap={{ scale: 0.96 }}
            onClick={onPickDirectory}
            className="h-10 px-4 rounded-full bg-white text-zinc-950 hover:bg-[#FF6B1A] hover:text-white font-bold text-xs flex items-center gap-2 shadow-lg transition-colors cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>+ 폴더 열기</span>
          </motion.button>

          <motion.button
            type="button"
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => onToggleRecursive(!recursive)}
            className={`h-10 px-3.5 rounded-full border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              recursive
                ? "bg-[#FF6B1A]/20 border-[#FF6B1A] text-[#FF8C4B]"
                : "bg-[#15151C] border-white/10 text-zinc-400 hover:text-zinc-200"
            }`}
            title="하위 디렉토리 재귀 스캔 포함"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>하위폴더 {recursive ? "ON" : "OFF"}</span>
          </motion.button>

          <motion.button
            type="button"
            whileHover={{ scale: selectedCount > 0 ? 1.04 : 1 }}
            whileTap={{ scale: selectedCount > 0 ? 0.96 : 1 }}
            disabled={selectedCount === 0}
            onClick={onOpenBatchModal}
            className="h-10 px-4 rounded-full bg-[#1A1A23] hover:bg-[#FF6B1A] disabled:opacity-35 border border-white/10 hover:border-transparent text-zinc-100 text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Wand2 className="w-3.5 h-3.5 text-[#FF6B1A] group-hover:text-white" />
            <span>일괄 파워 도구</span>
            {selectedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-[#FF6B1A] text-white text-[10px] font-bold">
                {selectedCount}
              </span>
            )}
          </motion.button>
        </div>
      </div>

      {/* Right: Big Editorial Stat Counters (34 Audio / 12 Photos / 3 Videos) */}
      <div className="flex items-center gap-7 pr-1">
        <div className="flex items-baseline gap-2">
          <AnimatedCounter
            value={counts.audio}
            className="text-3xl font-light tracking-tight text-white tabular-nums"
          />
          <span className="text-xs text-zinc-400 font-medium">Audio</span>
          {counts.brokenKorean > 0 ? (
            <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold -translate-y-2">
              한글깨짐 {counts.brokenKorean}
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[10px] font-bold -translate-y-2">
              UTF-8
            </span>
          )}
        </div>

        <div className="flex items-baseline gap-2">
          <AnimatedCounter
            value={counts.image}
            className="text-3xl font-light tracking-tight text-white tabular-nums"
          />
          <span className="text-xs text-zinc-400 font-medium">Photos</span>
          <span className="px-2 py-0.5 rounded-full bg-[#FF6B1A]/20 text-[#FF8A47] text-[10px] font-bold -translate-y-2">
            GPS {counts.hasGps}
          </span>
        </div>

        <div className="flex items-baseline gap-2">
          <AnimatedCounter
            value={counts.video}
            className="text-3xl font-light tracking-tight text-white tabular-nums"
          />
          <span className="text-xs text-zinc-400 font-medium">Videos</span>
          {elapsedMs !== null && (
            <span className="px-2 py-0.5 rounded-full bg-white/10 text-zinc-300 text-[10px] font-mono font-semibold -translate-y-2">
              {elapsedMs}ms
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
