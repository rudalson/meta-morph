import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Download,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  MoreHorizontal,
  Sparkles,
  Tags,
  Volume2,
  Wand2,
} from "lucide-react";
import { AnimatedCounter, VinylApertureEmblem } from "./MotionPrimitives";

interface StudioHeroHeaderProps {
  audioPlaying: boolean;
  loading: boolean;
  pipelineBusy?: boolean;
  recursive: boolean;
  onToggleRecursive: (next: boolean) => void;
  onPickDirectory: () => void;
  onOpenBatchModal: () => void;
  onOpenYoutubeOneClick: () => void;
  onOpenYoutubeDownloadOnly: () => void;
  onRunNormalizeSelected: () => void;
  onRunAutoArtistTitleSelected: () => void;
  onRunAutoGoogleCoverSelected: () => void;
  selectedCount: number;
  selectedAudioCount: number;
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
  pipelineBusy = false,
  recursive,
  onToggleRecursive,
  onPickDirectory,
  onOpenBatchModal,
  onOpenYoutubeOneClick,
  onOpenYoutubeDownloadOnly,
  onRunNormalizeSelected,
  onRunAutoArtistTitleSelected,
  onRunAutoGoogleCoverSelected,
  selectedCount,
  selectedAudioCount,
  elapsedMs,
  counts,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    if (!moreOpen) return;
    const close = () => setMoreOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [moreOpen]);

  return (
    <div className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-5 shrink-0 z-30">
      {/* Left: Giant Editorial STUDI[O] Wordmark + Action Pills */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center select-none">
          <span className="text-[32px] leading-none font-black tracking-[-0.04em] text-white">
            STUDI
          </span>
          <VinylApertureEmblem
            spinning={audioPlaying || loading || pipelineBusy}
            size={34}
          />
        </div>

        {/* Action Pills */}
        <div className="flex items-center gap-2 flex-wrap">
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
            <Wand2 className="w-3.5 h-3.5 text-[#FF6B1A]" />
            <span>일괄 파워 도구</span>
            {selectedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-[#FF6B1A] text-white text-[10px] font-bold">
                {selectedCount}
              </span>
            )}
          </motion.button>

          {/* ================= ONE-CLICK YOUTUBE MP3 BUTTON + "..." INDIVIDUAL STEPS MENU ================= */}
          <div
            className="relative flex items-center gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            <motion.button
              type="button"
              whileHover={{ scale: 1.04, y: -1 }}
              whileTap={{ scale: 0.96 }}
              disabled={pipelineBusy}
              onClick={onOpenYoutubeOneClick}
              title="유튜브 링크에서 MP3 다운로드 → 음량 Normalize → 가수·제목 태그 → 구글 앨범 커버까지 한방에 생성"
              className="h-10 px-4 rounded-full bg-gradient-to-r from-[#FF6B1A] via-[#FF7626] to-[#EA580C] text-white font-bold text-xs flex items-center gap-2 shadow-studio-orange disabled:opacity-45 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>링크 원클릭 MP3</span>
            </motion.button>

            <motion.button
              type="button"
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.94 }}
              onClick={() => setMoreOpen((o) => !o)}
              title="각 단계별 개별 실행 메뉴 (다운로드 / Normalize / 가수·제목 / 구글 커버)"
              className={`w-10 h-10 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                moreOpen
                  ? "bg-white text-zinc-950 border-white"
                  : "bg-[#15151C] hover:bg-[#1E1E28] border-white/10 text-zinc-300 hover:text-white"
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </motion.button>

            {/* "..." Dropdown Menu for Individual Step Execution */}
            <AnimatePresence>
              {moreOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 8, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.96 }}
                  transition={{ duration: 0.14 }}
                  className="absolute left-0 top-12 w-72 rounded-2xl bg-[#16161F] border border-white/15 shadow-2xl p-1.5 z-50 text-xs"
                >
                  <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500 flex items-center justify-between">
                    <span>개별 과정 단독 실행</span>
                    {selectedAudioCount > 0 && (
                      <span className="text-[#FF8A47]">
                        오디오 {selectedAudioCount}곡 선택됨
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={pipelineBusy}
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenYoutubeDownloadOnly();
                    }}
                    className="w-full px-3 py-2.5 rounded-xl text-left hover:bg-white/[0.07] disabled:opacity-40 flex items-start gap-2.5 cursor-pointer transition-colors"
                  >
                    <Download className="w-4 h-4 text-[#FF6B1A] shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-zinc-100">
                        1. 링크에서 MP3만 다운로드...
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        후처리 없이 현재 폴더에 원본 MP3만 저장
                      </div>
                    </div>
                  </button>

                  <div className="my-1 border-t border-white/[0.07]" />

                  <button
                    type="button"
                    disabled={pipelineBusy || selectedAudioCount === 0}
                    onClick={() => {
                      setMoreOpen(false);
                      onRunNormalizeSelected();
                    }}
                    className="w-full px-3 py-2.5 rounded-xl text-left hover:bg-white/[0.07] disabled:opacity-35 flex items-start gap-2.5 cursor-pointer transition-colors"
                  >
                    <Volume2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-zinc-100">
                        2. 선택 오디오 음량 Normalize
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        EBU R128 (-14 LUFS) 볼륨 평준화 (태그·커버 유지)
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={pipelineBusy || selectedAudioCount === 0}
                    onClick={() => {
                      setMoreOpen(false);
                      onRunAutoArtistTitleSelected();
                    }}
                    className="w-full px-3 py-2.5 rounded-xl text-left hover:bg-white/[0.07] disabled:opacity-35 flex items-start gap-2.5 cursor-pointer transition-colors"
                  >
                    <Tags className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-zinc-100">
                        3. 가수 · 제목 메타 자동 입력
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        파일명/제목에서 아티스트와 곡명 파싱 기록
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={pipelineBusy || selectedAudioCount === 0}
                    onClick={() => {
                      setMoreOpen(false);
                      onRunAutoGoogleCoverSelected();
                    }}
                    className="w-full px-3 py-2.5 rounded-xl text-left hover:bg-white/[0.07] disabled:opacity-35 flex items-start gap-2.5 cursor-pointer transition-colors"
                  >
                    <ImageIcon className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-zinc-100">
                        4. 구글 앨범 커버 자동 다운로드·삽입
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        가수·제목으로 정사각형 앨범 아트 검색 후 포함
                      </div>
                    </div>
                  </button>

                  {selectedAudioCount === 0 && (
                    <div className="px-3 py-1.5 mt-1 rounded-lg bg-amber-500/10 text-[10px] text-amber-300">
                      2~4번 개별 기능은 목록에서 오디오 파일을 먼저 선택하면 활성화됩니다.
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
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
