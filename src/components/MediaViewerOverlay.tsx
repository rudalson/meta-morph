import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Maximize2,
  Minimize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api, toAssetUrl } from "../api";
import type { MediaItem } from "../types";

interface MediaViewerOverlayProps {
  item: MediaItem;
  expandedFullWidth: boolean;
  onToggleFullWidth: () => void;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

export const MediaViewerOverlay: React.FC<MediaViewerOverlayProps> = ({
  item,
  expandedFullWidth,
  onToggleFullWidth,
  onPrev,
  onNext,
  onClose,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [dragOrigin, setDragOrigin] = useState({ x: 0, y: 0 });
  const [playbackRate, setPlaybackRate] = useState(1);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [item.path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        onPrev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, onPrev, onNext]);

  const srcUrl = toAssetUrl(item.path);
  const v = item.visual;

  const hudChips = [
    v?.make && v?.model ? `${v.make} ${v.model}` : v?.model || v?.make,
    v?.lensModel,
    v?.focalLength,
    v?.fNumber,
    v?.exposureTime,
    v?.iso ? `ISO ${v.iso}` : undefined,
    v?.width && v?.height ? `${v.width}×${v.height}` : undefined,
    v?.videoCodec,
    v?.frameRate,
    v?.dateTaken,
  ].filter(Boolean);

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ type: "spring", stiffness: 360, damping: 30 }}
      className="flex-1 mx-3 my-2 rounded-[28px] bg-[#0D0D13] border border-white/10 shadow-studio-card flex flex-col relative overflow-hidden"
    >
      {/* Floating Top Bar */}
      <div className="h-12 px-4 border-b border-white/[0.07] bg-[#13131B]/90 backdrop-blur-md flex items-center justify-between gap-3 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <motion.button
            type="button"
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={onClose}
            className="h-8 px-3.5 rounded-full bg-white text-zinc-950 hover:bg-[#FF6B1A] hover:text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>세션 목록 (Esc)</span>
          </motion.button>
          <span
            className="text-xs font-semibold text-zinc-200 truncate"
            title={item.path}
          >
            {item.fileName}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {item.kind === "image" && (
            <div className="flex items-center gap-1 bg-[#09090D] border border-white/10 rounded-full px-2 py-0.5">
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.max(0.2, +(z - 0.25).toFixed(2)))
                }
                className="w-7 h-7 rounded-full hover:bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
                title="축소"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono text-[#FF8A47] font-bold w-12 text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.min(8, +(z + 0.25).toFixed(2)))
                }
                className="w-7 h-7 rounded-full hover:bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
                title="확대"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className="px-2.5 py-1 rounded-full hover:bg-white/10 text-[11px] text-zinc-300 flex items-center gap-1 cursor-pointer"
                title="배율 초기화"
              >
                <RotateCcw className="w-3 h-3" />
                맞춤
              </button>
            </div>
          )}

          {item.kind === "video" && (
            <select
              value={playbackRate}
              onChange={(e) => setPlaybackRate(Number(e.target.value))}
              className="h-8 bg-[#09090D] text-zinc-200 text-xs rounded-full px-3 border border-white/10 focus:outline-none focus:border-[#FF6B1A]"
              title="재생 배속"
            >
              <option value={0.5}>0.5x</option>
              <option value={1}>1.0x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
              <option value={2}>2.0x</option>
            </select>
          )}

          <button
            type="button"
            onClick={() => api.revealInExplorer(item.path)}
            className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/15 text-zinc-300 flex items-center justify-center cursor-pointer"
            title="탐색기에서 실제 위치 열기"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleFullWidth}
            className="w-8 h-8 rounded-full bg-[#FF6B1A]/20 hover:bg-[#FF6B1A] text-[#FF8A47] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            title={
              expandedFullWidth
                ? "좌측 도크 다시 표시"
                : "좌측 영역 숨기고 시네마 폭으로 확대"
            }
          >
            {expandedFullWidth ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Interactive Theater Stage */}
      <div
        className="flex-1 relative flex items-center justify-center overflow-hidden select-none"
        onWheel={(e) => {
          if (item.kind !== "image") return;
          e.preventDefault();
          const delta = e.deltaY < 0 ? 0.18 : -0.18;
          setZoom((z) => Math.min(8, Math.max(0.2, +(z + delta).toFixed(2))));
        }}
        onMouseDown={(e) => {
          if (item.kind !== "image" || e.button !== 0) return;
          setDragging(true);
          setDragOrigin({ x: e.clientX - pan.x, y: e.clientY - pan.y });
        }}
        onMouseMove={(e) => {
          if (!dragging) return;
          setPan({ x: e.clientX - dragOrigin.x, y: e.clientY - dragOrigin.y });
        }}
        onMouseUp={() => setDragging(false)}
        onMouseLeave={() => setDragging(false)}
      >
        <motion.button
          type="button"
          whileHover={{ scale: 1.12 }}
          whileTap={{ scale: 0.9 }}
          onClick={onPrev}
          className="absolute left-4 z-20 w-10 h-10 rounded-full bg-black/70 hover:bg-[#FF6B1A] border border-white/15 flex items-center justify-center text-white shadow-xl cursor-pointer transition-colors"
          title="이전 미디어 (←)"
        >
          <ChevronLeft className="w-5 h-5" />
        </motion.button>

        <AnimatePresence mode="wait">
          {item.kind === "image" ? (
            <motion.img
              key={item.path}
              initial={{ opacity: 0.25, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0.2, scale: 0.98 }}
              transition={{ duration: 0.18 }}
              src={srcUrl}
              alt={item.fileName}
              draggable={false}
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                imageOrientation: "from-image",
              }}
              className={`max-w-full max-h-full object-contain ${
                dragging ? "cursor-grabbing" : "cursor-grab"
              }`}
            />
          ) : (
            <motion.video
              key={item.path}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              src={srcUrl}
              controls
              autoPlay
              onLoadedMetadata={(e) => {
                e.currentTarget.playbackRate = playbackRate;
              }}
              ref={(el) => {
                if (el) el.playbackRate = playbackRate;
              }}
              className="max-w-full max-h-full outline-none rounded-xl"
            />
          )}
        </AnimatePresence>

        <motion.button
          type="button"
          whileHover={{ scale: 1.12 }}
          whileTap={{ scale: 0.9 }}
          onClick={onNext}
          className="absolute right-4 z-20 w-10 h-10 rounded-full bg-black/70 hover:bg-[#FF6B1A] border border-white/15 flex items-center justify-center text-white shadow-xl cursor-pointer transition-colors"
          title="다음 미디어 (→)"
        >
          <ChevronRight className="w-5 h-5" />
        </motion.button>
      </div>

      {/* Floating Glass EXIF Pill HUD */}
      {hudChips.length > 0 && (
        <div className="px-4 py-2.5 bg-[#121219]/90 border-t border-white/[0.06] flex flex-wrap items-center justify-center gap-2">
          {hudChips.map((chip, i) => (
            <span
              key={i}
              className="px-3 py-1 rounded-full bg-white/[0.06] border border-white/10 text-[11px] font-mono text-zinc-200"
            >
              {chip}
            </span>
          ))}
        </div>
      )}
    </motion.div>
  );
};
