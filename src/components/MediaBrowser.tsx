import React, { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDownAZ,
  ArrowUpAZ,
  ArrowUpRight,
  CheckSquare,
  ExternalLink,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  MapPin,
  Music,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Square,
  Tags,
  Video,
  Volume2,
  Wand2,
} from "lucide-react";
import { api, toAssetUrl } from "../api";
import type { MediaItem, MediaKind } from "../types";
import { formatBytes, formatDateMs, formatDuration } from "../utils/format";
import { EqualizerBars, TiltSpotlightCard } from "./MotionPrimitives";
import type { SmartFilter } from "./SidebarTree";

export type SortKey =
  | "name"
  | "size"
  | "modified"
  | "dateOrYear"
  | "track";

interface MediaBrowserProps {
  currentDir: string;
  items: MediaItem[];
  loading: boolean;
  selectedPaths: Set<string>;
  onChangeSelection: (next: Set<string>, lastClickedPath?: string) => void;
  lastAnchorPath: string | null;
  kindFilter: MediaKind | "all";
  onChangeKindFilter: (k: MediaKind | "all") => void;
  smartFilter: SmartFilter;
  onChangeSmartFilter: (f: SmartFilter) => void;
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  sortKey: SortKey;
  sortAsc: boolean;
  onChangeSort: (key: SortKey, asc: boolean) => void;
  viewMode: "grid" | "table";
  onChangeViewMode: (m: "grid" | "table") => void;
  onOpenItem: (item: MediaItem) => void;
  onOpenBatchModal: () => void;
  onRunNormalizeSelected?: () => void;
  onRunAutoArtistTitleSelected?: () => void;
  onRunAutoGoogleCoverSelected?: () => void;
  onStartFileDrag?: (items: MediaItem[], clientX: number, clientY: number) => void;
  onRefresh: () => void;
  playingAudioPath?: string | null;
  audioPlaying?: boolean;
}

/** Computes a 1..5 metadata completeness score (for the 5 dots indicator like Popularity in reference) */
function computeCompletenessScore(item: MediaItem): number {
  if (item.kind === "audio") {
    const a = item.audio;
    if (!a) return 1;
    let pts = 0;
    if (a.title) pts++;
    if (a.artist) pts++;
    if (a.album) pts++;
    if (a.year || a.trackNumber) pts++;
    if (a.hasCoverArt || a.lyrics) pts++;
    return Math.max(1, pts);
  }
  const v = item.visual;
  if (!v) return 1;
  let pts = 0;
  if (v.dateTaken) pts++;
  if (v.make || v.model) pts++;
  if (v.gpsLat !== undefined && v.gpsLng !== undefined) pts += 2;
  if (v.description || v.artist || v.lensModel) pts++;
  return Math.min(5, Math.max(1, pts));
}

export const MediaBrowser: React.FC<MediaBrowserProps> = ({
  currentDir,
  items,
  loading,
  selectedPaths,
  onChangeSelection,
  lastAnchorPath,
  kindFilter,
  onChangeKindFilter,
  smartFilter,
  onChangeSmartFilter,
  searchQuery,
  onChangeSearch,
  sortKey,
  sortAsc,
  onChangeSort,
  viewMode,
  onChangeViewMode,
  onOpenItem,
  onOpenBatchModal,
  onRunNormalizeSelected,
  onRunAutoArtistTitleSelected,
  onRunAutoGoogleCoverSelected,
  onStartFileDrag,
  onRefresh,
  playingAudioPath,
  audioPlaying = false,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(840);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    item: MediaItem;
  } | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const close = () => {
      setCtxMenu(null);
      setSortMenuOpen(false);
    };
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  const gridCols = useMemo(() => {
    return Math.max(2, Math.floor((containerWidth - 16) / 218));
  }, [containerWidth]);

  const rowCount =
    viewMode === "grid" ? Math.ceil(items.length / gridCols) : items.length;

  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => (viewMode === "grid" ? 248 : 48),
    overscan: 6,
  });

  const handleItemClick = (
    e: React.MouseEvent,
    item: MediaItem,
    index: number
  ) => {
    if (e.shiftKey && lastAnchorPath) {
      const anchorIdx = items.findIndex((i) => i.path === lastAnchorPath);
      if (anchorIdx !== -1) {
        const start = Math.min(anchorIdx, index);
        const end = Math.max(anchorIdx, index);
        const next = new Set(e.ctrlKey || e.metaKey ? selectedPaths : []);
        for (let i = start; i <= end; i++) {
          next.add(items[i].path);
        }
        onChangeSelection(next, lastAnchorPath);
        return;
      }
    }

    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedPaths);
      if (next.has(item.path)) {
        next.delete(item.path);
      } else {
        next.add(item.path);
      }
      onChangeSelection(next, item.path);
      return;
    }

    onChangeSelection(new Set([item.path]), item.path);
  };

  const handlePointerDownItem = (e: React.PointerEvent, item: MediaItem) => {
    if (e.button !== 0 || !onStartFileDrag) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, select, a")) return;
    const dragItems = selectedPaths.has(item.path)
      ? items.filter((i) => selectedPaths.has(i.path))
      : [item];
    if (dragItems.length > 0) {
      onStartFileDrag(dragItems, e.clientX, e.clientY);
    }
  };

  const handleSelectAllToggle = () => {
    if (selectedPaths.size === items.length && items.length > 0) {
      onChangeSelection(new Set());
    } else {
      onChangeSelection(new Set(items.map((i) => i.path)));
    }
  };

  const kindChips: { id: MediaKind | "all"; label: string }[] = [
    { id: "all", label: "All" },
    { id: "audio", label: "Audio" },
    { id: "image", label: "Photos" },
    { id: "video", label: "Videos" },
  ];

  const smartChips: { id: SmartFilter; label: string }[] = [
    { id: "all", label: "전체 상태" },
    { id: "hasGps", label: "GPS 포함" },
    { id: "noGps", label: "GPS 없음" },
    { id: "missingDate", label: "촬영일 누락" },
    { id: "brokenKorean", label: "한글 복구 필요" },
  ];

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full px-3 py-2 relative">
      {/* Section Title + Rounded Pill Filter Bar (Reference "Artists 7 artists | Search | Filter | All | Indie...") */}
      <div className="px-2 pb-3 space-y-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Editorial Title + Underlined Count */}
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-lg font-bold tracking-tight text-white">
              Media Sessions
            </h2>
            <span className="text-xs text-zinc-400 underline underline-offset-4 decoration-zinc-700">
              {items.length.toLocaleString()} files
            </span>
            {selectedPaths.size > 0 && (
              <motion.span
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                className="px-2.5 py-0.5 rounded-full bg-[#FF6B1A] text-white text-[11px] font-bold shadow-studio-orange"
              >
                {selectedPaths.size} Selected
              </motion.span>
            )}
          </div>

          {/* Search + Sort + View Mode Pills */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative w-56 sm:w-64">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onChangeSearch(e.target.value)}
                placeholder="파일명, 아티스트, 기종 검색..."
                className="w-full h-9 pl-8 pr-3 rounded-full bg-[#14141B] border border-white/10 focus:border-[#FF6B1A] focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-500 transition-colors"
              />
            </div>

            {/* Sort Popover Trigger */}
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setSortMenuOpen((o) => !o)}
                className="h-9 px-3 rounded-full bg-[#14141B] border border-white/10 hover:border-white/25 text-xs text-zinc-300 flex items-center gap-1.5 cursor-pointer"
                title="정렬 기준 변경"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#FF6B1A]" />
                <span className="hidden md:inline">
                  {sortKey === "name"
                    ? "이름순"
                    : sortKey === "dateOrYear"
                    ? "촬영일순"
                    : sortKey === "track"
                    ? "트랙순"
                    : sortKey === "size"
                    ? "크기순"
                    : "수정일순"}
                </span>
              </button>

              <AnimatePresence>
                {sortMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.96 }}
                    transition={{ duration: 0.14 }}
                    className="absolute right-0 mt-1.5 w-44 rounded-2xl bg-[#181822] border border-white/15 shadow-2xl p-1.5 z-40 text-xs"
                  >
                    {[
                      { k: "name" as const, l: "파일 이름순" },
                      { k: "dateOrYear" as const, l: "촬영일 / 연도순" },
                      { k: "track" as const, l: "트랙 번호순" },
                      { k: "size" as const, l: "파일 크기순" },
                      { k: "modified" as const, l: "수정일시순" },
                    ].map((opt) => (
                      <button
                        key={opt.k}
                        type="button"
                        onClick={() => {
                          onChangeSort(opt.k, sortAsc);
                          setSortMenuOpen(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 rounded-xl cursor-pointer ${
                          sortKey === opt.k
                            ? "bg-[#FF6B1A] text-white font-semibold"
                            : "text-zinc-300 hover:bg-white/5"
                        }`}
                      >
                        {opt.l}
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={() => onChangeSort(sortKey, !sortAsc)}
              className="w-9 h-9 rounded-full bg-[#14141B] border border-white/10 hover:border-white/25 text-zinc-300 flex items-center justify-center cursor-pointer"
              title={sortAsc ? "오름차순" : "내림차순"}
            >
              {sortAsc ? (
                <ArrowDownAZ className="w-3.5 h-3.5" />
              ) : (
                <ArrowUpAZ className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={handleSelectAllToggle}
              disabled={items.length === 0}
              className="h-9 px-3 rounded-full bg-[#14141B] border border-white/10 hover:border-white/25 text-xs text-zinc-300 flex items-center gap-1.5 disabled:opacity-35 cursor-pointer"
              title="전체 선택 / 해제 (Ctrl+A)"
            >
              {selectedPaths.size === items.length && items.length > 0 ? (
                <CheckSquare className="w-3.5 h-3.5 text-[#FF6B1A]" />
              ) : (
                <Square className="w-3.5 h-3.5 text-zinc-400" />
              )}
              <span className="hidden lg:inline">전체</span>
            </button>

            {/* Grid / Table Switcher */}
            <div className="h-9 p-1 rounded-full bg-[#14141B] border border-white/10 flex items-center">
              <button
                type="button"
                onClick={() => onChangeViewMode("grid")}
                className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                  viewMode === "grid"
                    ? "bg-white text-zinc-950"
                    : "text-zinc-400 hover:text-white"
                }`}
                title="스튜디오 카드 그리드"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onChangeViewMode("table")}
                className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                  viewMode === "table"
                    ? "bg-white text-zinc-950"
                    : "text-zinc-400 hover:text-white"
                }`}
                title="스프레드시트 리스트"
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onRefresh}
              disabled={!currentDir || loading}
              className="w-9 h-9 rounded-full bg-[#14141B] border border-white/10 hover:border-white/25 text-zinc-300 flex items-center justify-center disabled:opacity-35 cursor-pointer"
              title="폴더 새로고침"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin text-[#FF6B1A]" : ""}`}
              />
            </button>
          </div>
        </div>

        {/* Sliding Spring Pill Filter Row (Just like "All | Indie | Electronic | Hip Hop | Pop" in Reference!) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {kindChips.map((chip) => {
            const active = kindFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => onChangeKindFilter(chip.id)}
                className="relative px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer shrink-0 transition-colors"
              >
                {active && (
                  <motion.span
                    layoutId="browserKindPill"
                    transition={{ type: "spring", stiffness: 430, damping: 32 }}
                    className="absolute inset-0 rounded-full bg-white shadow"
                  />
                )}
                <span
                  className={`relative z-10 ${
                    active ? "text-zinc-950" : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {chip.label}
                </span>
              </button>
            );
          })}

          <div className="w-px h-4 bg-white/10 mx-1 shrink-0" />

          {smartChips.map((chip) => {
            const active = smartFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => onChangeSmartFilter(chip.id)}
                className="relative px-3.5 py-1.5 rounded-full text-xs font-medium cursor-pointer shrink-0 border border-white/[0.08]"
              >
                {active && (
                  <motion.span
                    layoutId="browserSmartPill"
                    transition={{ type: "spring", stiffness: 430, damping: 32 }}
                    className="absolute inset-0 rounded-full bg-[#FF6B1A]/25 border border-[#FF6B1A]"
                  />
                )}
                <span
                  className={`relative z-10 ${
                    active ? "text-[#FF9D66] font-semibold" : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {chip.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Table Header when in Table Mode */}
      {viewMode === "table" && items.length > 0 && (
        <div className="grid grid-cols-[minmax(200px,2fr)_72px_minmax(130px,1.4fr)_minmax(130px,1.4fr)_minmax(110px,1fr)_85px] gap-2 px-5 py-2.5 rounded-t-2xl bg-[#14141C] border border-white/[0.07] text-[11px] font-bold uppercase tracking-wider text-zinc-500">
          <div>File</div>
          <div>Type</div>
          <div>Title / Camera</div>
          <div>Artist / Date Taken</div>
          <div>Album / GPS</div>
          <div className="text-right">Size</div>
        </div>
      )}

      {/* Virtualized Scroll Area */}
      <div
        ref={scrollRef}
        className={`flex-1 overflow-y-auto relative px-2 ${
          viewMode === "table"
            ? "bg-[#111117] rounded-b-2xl border-x border-b border-white/[0.07]"
            : ""
        }`}
      >
        {loading ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-zinc-400">
            <div className="w-12 h-12 rounded-full bg-[#FF6B1A]/15 border border-[#FF6B1A]/40 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-[#FF6B1A]" />
            </div>
            <div className="text-xs font-medium text-zinc-300">
              Rust 병렬 엔진이 디렉토리 메타데이터를 스캔하고 있습니다...
            </div>
          </div>
        ) : items.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="h-full flex flex-col items-center justify-center text-center p-8 text-zinc-500 space-y-3"
          >
            <div className="w-16 h-16 rounded-3xl bg-[#15151D] border border-white/10 flex items-center justify-center shadow-studio-card">
              <LayoutGrid className="w-7 h-7 text-[#FF6B1A]" />
            </div>
            <div className="text-base font-bold text-zinc-200">
              미디어 세션이 비어 있습니다
            </div>
            <div className="text-xs max-w-sm text-zinc-400 leading-relaxed">
              좌측 폴더 서랍에서 디렉토리를 선택하거나, 윈도우 탐색기에서 음악·사진·동영상 파일을 이 스튜디오 캔버스로 드래그 앤 드롭하세요.
            </div>
          </motion.div>
        ) : (
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              if (viewMode === "grid") {
                const startIdx = virtualRow.index * gridCols;
                const slice = items.slice(startIdx, startIdx + gridCols);
                return (
                  <div
                    key={virtualRow.key}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      height: `${virtualRow.size}px`,
                      transform: `translateY(${virtualRow.start}px)`,
                      gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
                    }}
                    className="grid gap-3.5 pb-3.5"
                  >
                    {slice.map((item, colIdx) => {
                      const itemIdx = startIdx + colIdx;
                      const selected = selectedPaths.has(item.path);
                      const isPlayingThis = playingAudioPath === item.path;
                      const thumbUrl = item.thumbnailPath
                        ? toAssetUrl(item.thumbnailPath)
                        : item.kind === "image" && item.sizeBytes < 2_500_000
                        ? toAssetUrl(item.path)
                        : "";

                      const primaryTitle =
                        item.audio?.title || item.fileName;
                      const secondarySub =
                        item.kind === "audio"
                          ? item.audio?.artist ||
                            item.audio?.composer ||
                            "Unknown Artist"
                          : [item.visual?.make, item.visual?.model]
                              .filter(Boolean)
                              .join(" ") ||
                            item.visual?.dateTaken ||
                            formatBytes(item.sizeBytes);

                      const hasGps =
                        item.visual?.gpsLat !== undefined &&
                        item.visual?.gpsLng !== undefined;
                      const score = computeCompletenessScore(item);

                      const tags =
                        item.kind === "audio"
                          ? [
                              item.extension.toUpperCase(),
                              item.audio?.genre ||
                                (item.audio?.bitrateKbps
                                  ? `${item.audio.bitrateKbps}k`
                                  : null),
                            ].filter(Boolean)
                          : [
                              item.extension.toUpperCase(),
                              hasGps ? "GPS" : null,
                              item.visual?.width && item.visual?.height
                                ? `${item.visual.width}×${item.visual.height}`
                                : null,
                            ]
                              .filter(Boolean)
                              .slice(0, 2);

                      return (
                        <TiltSpotlightCard
                          key={item.path}
                          selected={selected}
                          onPointerDown={(e) => handlePointerDownItem(e, item)}
                          onClick={(e) => handleItemClick(e, item, itemIdx)}
                          onDoubleClick={() => onOpenItem(item)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            if (!selectedPaths.has(item.path)) {
                              onChangeSelection(new Set([item.path]), item.path);
                            }
                            setCtxMenu({ x: e.clientX, y: e.clientY, item });
                          }}
                          className={`rounded-[24px] p-3.5 flex flex-col justify-between cursor-pointer select-none transition-colors duration-200 ${
                            selected
                              ? "bg-gradient-to-br from-[#FF6B1A] via-[#F65D0E] to-[#DC4A05] text-white shadow-studio-orange"
                              : "bg-[#15151D] hover:bg-[#1B1B25] border border-white/[0.07] hover:border-white/15 text-zinc-100 shadow-studio-card"
                          }`}
                        >
                          {/* Card Top Row: Rounded Square Avatar/Thumb + Circular Action Arrow */}
                          <div className="flex items-start justify-between gap-2 relative z-20">
                            <div className="relative w-20 h-20 rounded-2xl overflow-hidden bg-zinc-950/70 border border-white/15 shrink-0 flex items-center justify-center shadow-md">
                              {thumbUrl ? (
                                <img
                                  src={thumbUrl}
                                  alt={item.fileName}
                                  loading="lazy"
                                  className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-300"
                                />
                              ) : item.kind === "audio" ? (
                                <Music className="w-7 h-7 text-[#FF6B1A]" />
                              ) : item.kind === "video" ? (
                                <Video className="w-7 h-7 text-rose-400" />
                              ) : (
                                <ImageIcon className="w-7 h-7 text-amber-300" />
                              )}

                              {/* Hover Play / View Overlay Circle (Like Luna Vale's cover play button!) */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenItem(item);
                                }}
                                title={
                                  item.kind === "audio"
                                    ? "재생하기"
                                    : "대화면 뷰어로 열기"
                                }
                                className={`absolute inset-0 flex items-center justify-center bg-black/35 transition-opacity cursor-pointer ${
                                  isPlayingThis
                                    ? "opacity-100"
                                    : "opacity-0 group-hover:opacity-100"
                                }`}
                              >
                                <span className="w-8 h-8 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow-lg">
                                  {isPlayingThis && audioPlaying ? (
                                    <EqualizerBars
                                      playing
                                      colorClass="bg-[#FF6B1A]"
                                    />
                                  ) : (
                                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                                  )}
                                </span>
                              </button>
                            </div>

                            {/* Top-Right Status & Circular Arrow Button (Like "↗" on Reference Cards!) */}
                            <div className="flex items-center gap-1.5">
                              {item.audio?.hasBrokenKorean && (
                                <span
                                  title="깨진 한글(CP949) 복구 가능"
                                  className={`w-7 h-7 rounded-full flex items-center justify-center ${
                                    selected
                                      ? "bg-black/25 text-amber-200"
                                      : "bg-amber-500/15 text-amber-400"
                                  }`}
                                >
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                </span>
                              )}

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenItem(item);
                                }}
                                className={`w-8 h-8 rounded-full flex items-center justify-center transition-transform duration-200 group-hover:rotate-45 cursor-pointer ${
                                  selected
                                    ? "bg-zinc-950/85 text-white shadow"
                                    : "bg-white/[0.06] hover:bg-white text-zinc-300 hover:text-zinc-950"
                                }`}
                                title="열기 / 재생"
                              >
                                <ArrowUpRight className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          {/* Card Middle: Title & Subtitle */}
                          <div className="mt-2.5 min-w-0 relative z-20">
                            <div
                              className="text-[13px] font-bold tracking-tight truncate"
                              title={item.fileName}
                            >
                              {primaryTitle}
                            </div>
                            <div
                              className={`text-[11px] truncate mt-0.5 ${
                                selected ? "text-white/80" : "text-zinc-400"
                              }`}
                            >
                              {secondarySub}
                            </div>

                            {/* Pill Chips Row (Like "Pop | R&B" in Reference!) */}
                            <div className="flex items-center gap-1.5 mt-2 overflow-hidden">
                              {tags.map((t, idx) => (
                                <span
                                  key={idx}
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                                    selected
                                      ? "bg-white/20 text-white"
                                      : "bg-white/[0.06] text-zinc-300 border border-white/[0.06]"
                                  }`}
                                >
                                  {t}
                                </span>
                              ))}
                              {(item.audio?.durationSecs ||
                                item.visual?.durationSecs) && (
                                <span
                                  className={`text-[10px] font-mono ml-auto ${
                                    selected ? "text-white/85" : "text-zinc-500"
                                  }`}
                                >
                                  {formatDuration(
                                    item.audio?.durationSecs ??
                                      item.visual?.durationSecs
                                  )}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Card Bottom Row: Status Pill + 5-Dot Completeness Meter (Like Reference!) */}
                          <div className="mt-2.5 pt-2 border-t border-white/10 flex items-center justify-between relative z-20">
                            <span
                              className={`inline-flex items-center gap-1.5 text-[10px] font-semibold ${
                                selected ? "text-white" : "text-zinc-400"
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  selected
                                    ? "bg-white animate-pulse"
                                    : hasGps
                                    ? "bg-emerald-400"
                                    : "bg-[#FF6B1A]"
                                }`}
                              />
                              {selected
                                ? "Editing"
                                : isPlayingThis
                                ? "Playing"
                                : formatBytes(item.sizeBytes)}
                            </span>

                            {/* 5-Dot Metadata Completeness Indicator */}
                            <div
                              className="flex items-center gap-1"
                              title={`메타데이터 충실도: ${score}/5`}
                            >
                              {[1, 2, 3, 4, 5].map((dot) => (
                                <span
                                  key={dot}
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    dot <= score
                                      ? selected
                                        ? "bg-white"
                                        : "bg-[#FF6B1A]"
                                      : selected
                                      ? "bg-black/25"
                                      : "bg-white/15"
                                  }`}
                                />
                              ))}
                            </div>
                          </div>
                        </TiltSpotlightCard>
                      );
                    })}
                  </div>
                );
              }

              // Virtualized Table Row
              const item = items[virtualRow.index];
              const selected = selectedPaths.has(item.path);
              const col3 =
                item.kind === "audio"
                  ? item.audio?.title || "-"
                  : [item.visual?.make, item.visual?.model]
                      .filter(Boolean)
                      .join(" ") || "-";
              const col4 =
                item.kind === "audio"
                  ? item.audio?.artist || "-"
                  : item.visual?.dateTaken || formatDateMs(item.modifiedMs);
              const col5 =
                item.kind === "audio"
                  ? item.audio?.album || "-"
                  : item.visual?.gpsLat !== undefined
                  ? `${item.visual.gpsLat.toFixed(4)}, ${item.visual.gpsLng?.toFixed(4)}`
                  : "-";

              return (
                <div
                  key={item.path}
                  onPointerDown={(e) => handlePointerDownItem(e, item)}
                  onClick={(e) => handleItemClick(e, item, virtualRow.index)}
                  onDoubleClick={() => onOpenItem(item)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!selectedPaths.has(item.path)) {
                      onChangeSelection(new Set([item.path]), item.path);
                    }
                    setCtxMenu({ x: e.clientX, y: e.clientY, item });
                  }}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${virtualRow.size}px`,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  className={`grid grid-cols-[minmax(200px,2fr)_72px_minmax(130px,1.4fr)_minmax(130px,1.4fr)_minmax(110px,1fr)_85px] gap-2 items-center px-3 rounded-xl text-xs cursor-pointer transition-colors ${
                    selected
                      ? "bg-[#FF6B1A] text-white font-medium shadow-sm"
                      : "text-zinc-300 hover:bg-white/[0.04]"
                  }`}
                >
                  <div className="flex items-center gap-2.5 truncate">
                    {item.kind === "audio" ? (
                      <Music
                        className={`w-3.5 h-3.5 shrink-0 ${
                          selected ? "text-white" : "text-[#FF6B1A]"
                        }`}
                      />
                    ) : item.kind === "video" ? (
                      <Video
                        className={`w-3.5 h-3.5 shrink-0 ${
                          selected ? "text-white" : "text-rose-400"
                        }`}
                      />
                    ) : (
                      <ImageIcon
                        className={`w-3.5 h-3.5 shrink-0 ${
                          selected ? "text-white" : "text-amber-400"
                        }`}
                      />
                    )}
                    <span className="truncate" title={item.fileName}>
                      {item.fileName}
                    </span>
                    {item.audio?.hasBrokenKorean && (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    )}
                  </div>
                  <div
                    className={`uppercase text-[10px] font-mono ${
                      selected ? "text-white/90" : "text-zinc-500"
                    }`}
                  >
                    {item.extension}
                  </div>
                  <div className="truncate">{col3}</div>
                  <div
                    className={`truncate ${
                      selected ? "text-white/85" : "text-zinc-400"
                    }`}
                  >
                    {col4}
                  </div>
                  <div
                    className={`truncate font-mono text-[11px] ${
                      selected ? "text-white/85" : "text-zinc-400"
                    }`}
                  >
                    {col5}
                  </div>
                  <div
                    className={`text-right font-mono text-[11px] ${
                      selected ? "text-white/90" : "text-zinc-500"
                    }`}
                  >
                    {formatBytes(item.sizeBytes)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Right-click Floating Context Menu */}
      <AnimatePresence>
        {ctxMenu && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94 }}
            transition={{ duration: 0.12 }}
            style={{ top: ctxMenu.y, left: ctxMenu.x }}
            className="fixed z-50 w-56 rounded-2xl bg-[#181822] border border-white/15 shadow-2xl p-1.5 text-xs text-zinc-200"
          >
            <button
              type="button"
              onClick={() => {
                onOpenItem(ctxMenu.item);
                setCtxMenu(null);
              }}
              className="w-full px-3 py-2 rounded-xl text-left hover:bg-[#FF6B1A] hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              {ctxMenu.item.kind === "audio"
                ? "상단 캡슐 플레이어로 재생"
                : "대화면 뷰어로 열기"}
            </button>
            <button
              type="button"
              onClick={() => {
                api.revealInExplorer(ctxMenu.item.path);
                setCtxMenu(null);
              }}
              className="w-full px-3 py-2 rounded-xl text-left hover:bg-white/10 flex items-center gap-2 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
              윈도우 탐색기에서 위치 열기
            </button>
            <div className="my-1 border-t border-white/10" />
            {ctxMenu.item.kind === "audio" && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onRunNormalizeSelected?.();
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                  음량 Normalize (-14 LUFS)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onRunAutoArtistTitleSelected?.();
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                >
                  <Tags className="w-3.5 h-3.5 text-sky-400" />
                  가수 · 제목 자동 입력
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onRunAutoGoogleCoverSelected?.();
                    setCtxMenu(null);
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
                  구글 앨범 커버 자동 삽입
                </button>
                <div className="my-1 border-t border-white/10" />
              </>
            )}
            <button
              type="button"
              onClick={() => {
                onOpenBatchModal();
                setCtxMenu(null);
              }}
              className="w-full px-3 py-2 rounded-xl text-left hover:bg-white/10 flex items-center gap-2 cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5 text-[#FF6B1A]" />
              선택 항목 일괄 파워 도구...
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
