import React from "react";
import { motion } from "framer-motion";
import {
  Clock,
  Disc3,
  FolderOpen,
  Music,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toAssetUrl } from "../api";
import type { MediaItem, UndoStateInfo } from "../types";
import { formatDuration } from "../utils/format";
import { EqualizerBars } from "./MotionPrimitives";

interface TopStudioCapsuleProps {
  currentDir: string;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  playingTrack: MediaItem | null;
  audioPlaying: boolean;
  audioCurrentTime: number;
  audioDuration: number;
  audioVolume: number;
  audioMuted: boolean;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onChangeVolume: (vol: number) => void;
  onToggleMute: () => void;
  onPrevTrack: () => void;
  onNextTrack: () => void;
  onCloseTrack: () => void;
  sampleThumbs: MediaItem[];
  onQuickPlaySample: (item: MediaItem) => void;
  preserveMtime: boolean;
  onTogglePreserveMtime: (next: boolean) => void;
  undoState: UndoStateInfo;
  onUndo: () => void;
}

export const TopStudioCapsule: React.FC<TopStudioCapsuleProps> = ({
  currentDir,
  drawerOpen,
  onToggleDrawer,
  playingTrack,
  audioPlaying,
  audioCurrentTime,
  audioDuration,
  audioVolume,
  audioMuted,
  onTogglePlay,
  onSeek,
  onChangeVolume,
  onToggleMute,
  onPrevTrack,
  onNextTrack,
  onCloseTrack,
  sampleThumbs,
  onQuickPlaySample,
  preserveMtime,
  onTogglePreserveMtime,
  undoState,
  onUndo,
}) => {
  const folderShort = currentDir
    ? currentDir.split(/[\\/]/).filter(Boolean).pop() || currentDir
    : "Workspace";

  const progressPct =
    audioDuration > 0
      ? Math.min(100, Math.max(0, (audioCurrentTime / audioDuration) * 100))
      : 0;

  return (
    <header className="px-5 pt-3.5 pb-2 flex items-center justify-between gap-4 shrink-0 z-20">
      {/* Left Circular Studio Target / Drawer Button */}
      <motion.button
        type="button"
        whileHover={{ scale: 1.07 }}
        whileTap={{ scale: 0.93 }}
        onClick={onToggleDrawer}
        title={drawerOpen ? "폴더 탐색 서랍 닫기" : "폴더 탐색 서랍 열기"}
        className="w-11 h-11 rounded-full bg-[#15151C] border border-white/10 hover:border-[#FF6B1A]/50 flex items-center justify-center text-zinc-200 shadow-lg cursor-pointer shrink-0"
      >
        {drawerOpen ? (
          <PanelLeftClose className="w-4 h-4 text-[#FF6B1A]" />
        ) : (
          <PanelLeftOpen className="w-4 h-4 text-zinc-300" />
        )}
      </motion.button>

      {/* Center Wide Signature Capsule (Schedule/Audio Timeline Pill from Reference) */}
      <motion.div
        layout
        transition={{ type: "spring", stiffness: 360, damping: 32 }}
        className="flex-1 max-w-4xl h-12 rounded-full bg-[#13131A] border border-white/10 px-2 flex items-center gap-2.5 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.85)]"
      >
        {/* Left Folder Pill inside Capsule */}
        <div className="flex items-center gap-2 pl-2.5 pr-1 shrink-0">
          <span className="text-[11px] font-semibold text-zinc-300 hidden sm:inline">
            Active Folder
          </span>
          <span
            title={currentDir}
            className="px-3 py-1 rounded-full bg-white/[0.07] border border-white/10 text-[11px] font-medium text-zinc-200 flex items-center gap-1.5 max-w-[180px] truncate"
          >
            <FolderOpen className="w-3 h-3 text-[#FF6B1A] shrink-0" />
            <span className="truncate">{folderShort}</span>
          </span>
        </div>

        {/* Inner Vibrant Studio Orange Pill Scrubber / Live Media Strip */}
        {playingTrack ? (
          <div className="flex-1 h-9 rounded-full bg-gradient-to-r from-[#FF6B1A] via-[#FF7828] to-[#EA580C] px-2.5 flex items-center gap-2.5 relative overflow-hidden shadow-studio-orange">
            {/* Subtle animated progress fill highlight */}
            <div
              style={{ width: `${progressPct}%` }}
              className="pointer-events-none absolute inset-y-0 left-0 bg-white/15 transition-[width] duration-150"
            />

            {/* Cover Avatar Bubble */}
            <div className="relative z-10 w-6 h-6 rounded-full bg-black/40 border border-white/40 overflow-hidden flex items-center justify-center shrink-0">
              {playingTrack.thumbnailPath ? (
                <img
                  src={toAssetUrl(playingTrack.thumbnailPath)}
                  alt=""
                  className={`w-full h-full object-cover ${
                    audioPlaying ? "animate-vinyl-spin" : ""
                  }`}
                />
              ) : (
                <Music className="w-3.5 h-3.5 text-white" />
              )}
            </div>

            {/* Track Title & Equalizer */}
            <div className="relative z-10 flex items-center gap-2 min-w-0 max-w-[200px]">
              <EqualizerBars playing={audioPlaying} colorClass="bg-white" />
              <span className="text-xs font-bold text-white truncate">
                {playingTrack.audio?.title || playingTrack.fileName}
              </span>
            </div>

            {/* Interactive Timeline Scrubber + Floating Time Pill */}
            <div className="relative z-10 flex-1 flex items-center gap-2 min-w-[90px]">
              <input
                type="range"
                min={0}
                max={Math.max(audioDuration, 0.1)}
                step={0.1}
                value={Math.min(audioCurrentTime, audioDuration || 0)}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="w-full h-1.5 accent-zinc-950 bg-black/25 rounded-full cursor-pointer"
              />
              <span className="px-2 py-0.5 rounded-full bg-zinc-950/90 text-[10px] font-mono font-bold text-white shrink-0 shadow">
                {formatDuration(audioCurrentTime) || "00:00"} /{" "}
                {formatDuration(audioDuration) || "00:00"}
              </span>
            </div>

            {/* Transport Controls */}
            <div className="relative z-10 flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onPrevTrack}
                className="w-6 h-6 rounded-full bg-black/25 hover:bg-black/45 text-white flex items-center justify-center cursor-pointer"
                title="이전 곡"
              >
                <SkipBack className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                className="w-7 h-7 rounded-full bg-zinc-950 hover:bg-zinc-900 text-white flex items-center justify-center shadow cursor-pointer"
                title={audioPlaying ? "일시정지" : "재생"}
              >
                {audioPlaying ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5 ml-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={onNextTrack}
                className="w-6 h-6 rounded-full bg-black/25 hover:bg-black/45 text-white flex items-center justify-center cursor-pointer"
                title="다음 곡"
              >
                <SkipForward className="w-3 h-3" />
              </button>

              {/* Volume */}
              <button
                type="button"
                onClick={onToggleMute}
                className="w-6 h-6 rounded-full bg-black/20 hover:bg-black/40 text-white flex items-center justify-center cursor-pointer hidden md:flex"
              >
                {audioMuted || audioVolume === 0 ? (
                  <VolumeX className="w-3 h-3" />
                ) : (
                  <Volume2 className="w-3 h-3" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={audioMuted ? 0 : audioVolume}
                onChange={(e) => onChangeVolume(Number(e.target.value))}
                className="w-14 h-1 accent-zinc-950 cursor-pointer hidden lg:block"
              />

              <button
                type="button"
                onClick={onCloseTrack}
                className="w-6 h-6 rounded-full bg-black/25 hover:bg-black/50 text-white/90 flex items-center justify-center cursor-pointer"
                title="오디오 플레이어 닫기"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 h-9 rounded-full bg-gradient-to-r from-[#FF6B1A] via-[#FF7B2E] to-[#F97316] px-3 flex items-center justify-between gap-3 shadow-studio-orange overflow-hidden">
            {/* Avatar Stack of Quick Media Items (Just like avatar bubbles on the orange bar!) */}
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex -space-x-2 shrink-0">
                {sampleThumbs.slice(0, 5).map((m) => {
                  const url = m.thumbnailPath ? toAssetUrl(m.thumbnailPath) : "";
                  return (
                    <motion.button
                      key={m.path}
                      type="button"
                      whileHover={{ scale: 1.2, zIndex: 20, y: -1 }}
                      onClick={() => onQuickPlaySample(m)}
                      title={`${m.fileName} 열기/재생`}
                      className="w-6 h-6 rounded-full bg-zinc-950 border-2 border-[#FF7828] overflow-hidden flex items-center justify-center cursor-pointer shadow"
                    >
                      {url ? (
                        <img src={url} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <Disc3 className="w-3.5 h-3.5 text-[#FF6B1A]" />
                      )}
                    </motion.button>
                  );
                })}
              </div>
              <span className="text-xs font-semibold text-white/95 truncate">
                {sampleThumbs.length > 0
                  ? "카드를 더블클릭해 음악을 재생하거나 고해상도 뷰어를 여세요"
                  : "폴더를 열거나 파일을 드래그 앤 드롭하세요"}
              </span>
            </div>

            <span className="px-2.5 py-0.5 rounded-full bg-zinc-950/85 text-[10px] font-bold text-orange-200 shrink-0 hidden md:inline">
              Rust Multi-Core Ready
            </span>
          </div>
        )}
      </motion.div>

      {/* Right Action Pills (mtime Shield + Undo Button) */}
      <div className="flex items-center gap-2 shrink-0">
        <motion.button
          type="button"
          whileHover={{ scale: 1.04 }}
          whileTap={{ scale: 0.96 }}
          onClick={() => onTogglePreserveMtime(!preserveMtime)}
          title="메타데이터 저장 시 OS 파일 수정일시(mtime) 원본 유지"
          className={`h-10 px-3.5 rounded-full border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
            preserveMtime
              ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
              : "bg-[#15151C] border-white/10 text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">mtime 유지</span>
          <span
            className={`w-2 h-2 rounded-full ${
              preserveMtime ? "bg-emerald-400" : "bg-zinc-600"
            }`}
          />
        </motion.button>

        <motion.button
          type="button"
          whileHover={{ scale: undoState.canUndo ? 1.08 : 1 }}
          whileTap={{ scale: undoState.canUndo ? 0.92 : 1 }}
          disabled={!undoState.canUndo}
          onClick={onUndo}
          title={
            undoState.canUndo
              ? `실행 취소 (Ctrl+Z): ${undoState.label}`
              : "되돌릴 작업 없음"
          }
          className="relative w-10 h-10 rounded-full bg-[#15151C] border border-white/10 hover:border-[#FF6B1A]/60 disabled:opacity-35 flex items-center justify-center text-zinc-200 cursor-pointer"
        >
          <Undo2 className="w-4 h-4" />
          {undoState.canUndo && (
            <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-[#FF6B1A] ring-2 ring-[#15151C] animate-pulse" />
          )}
        </motion.button>
      </div>
    </header>
  );
};
