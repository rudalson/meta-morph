import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, ArrowRight, Check, FolderInput } from "lucide-react";
import { api, toAssetUrl } from "./api";
import { BatchToolsModal } from "./components/BatchToolsModal";
import { MediaBrowser, type SortKey } from "./components/MediaBrowser";
import { MediaViewerOverlay } from "./components/MediaViewerOverlay";
import { MetadataInspector } from "./components/MetadataInspector";
import { SidebarTree, type SmartFilter } from "./components/SidebarTree";
import { StudioHeroHeader } from "./components/StudioHeroHeader";
import { TopStudioCapsule } from "./components/TopStudioCapsule";
import type {
  BatchSaveResult,
  MediaItem,
  MediaKind,
  MetadataPatch,
  UndoStateInfo,
} from "./types";
import { createEmptyPatch } from "./utils/format";

export default function App() {
  const [currentDir, setCurrentDir] = useState("");
  const [recursive, setRecursive] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [allItems, setAllItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);

  // Filters & sorting
  const [kindFilter, setKindFilter] = useState<MediaKind | "all">("all");
  const [smartFilter, setSmartFilter] = useState<SmartFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortAsc, setSortAsc] = useState(true);
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");

  // Selection & viewers
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [lastAnchorPath, setLastAnchorPath] = useState<string | null>(null);
  const [viewerPath, setViewerPath] = useState<string | null>(null);
  const [viewerExpandedWidth, setViewerExpandedWidth] = useState(false);

  // Global Audio Engine State (Drives Top Studio Capsule & Cards)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingAudioPath, setPlayingAudioPath] = useState<string | null>(null);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [audioVolume, setAudioVolume] = useState(0.85);
  const [audioMuted, setAudioMuted] = useState(false);

  // Safety, Undo & Dynamic Island Bar
  const [preserveMtime, setPreserveMtime] = useState(true);
  const [undoState, setUndoState] = useState<UndoStateInfo>({ canUndo: false });
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [dragHovering, setDragHovering] = useState(false);
  const [dirtyBarInfo, setDirtyBarInfo] = useState<{
    dirtyCount: number;
    selectedCount: number;
    triggerSave: () => void;
    triggerReset: () => void;
  }>({
    dirtyCount: 0,
    selectedCount: 0,
    triggerSave: () => {},
    triggerReset: () => {},
  });

  const [toast, setToast] = useState<{
    message: string;
    tone: "success" | "error";
  } | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const notify = useCallback(
    (message: string, tone: "success" | "error" = "success") => {
      setToast({ message, tone });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
    },
    []
  );

  const refreshUndoState = useCallback(() => {
    api
      .getUndoState()
      .then(setUndoState)
      .catch(() => {});
  }, []);

  const loadDirectory = useCallback(
    async (dirPath: string, rec: boolean, preserveSelection = false) => {
      if (!dirPath) return;
      setLoading(true);
      try {
        const res = await api.scanDirectory(dirPath, rec);
        setCurrentDir(res.directory);
        setAllItems(res.items);
        setElapsedMs(res.elapsedMs);
        if (!preserveSelection) {
          setSelectedPaths(new Set());
          setLastAnchorPath(null);
          setViewerPath(null);
        }
      } catch (e) {
        notify(String(e), "error");
      } finally {
        setLoading(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    refreshUndoState();
    api
      .getRootLocations()
      .then((roots) => {
        const initial =
          roots.find((r) => r.name === "사진" || r.name === "음악") || roots[0];
        if (initial) {
          loadDirectory(initial.path, false);
        }
      })
      .catch(() => {});
  }, [loadDirectory, refreshUndoState]);

  // Audio playback lifecycle
  const playingAudioItem = useMemo(
    () => allItems.find((i) => i.path === playingAudioPath) || null,
    [allItems, playingAudioPath]
  );

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !playingAudioItem) return;
    el.src = toAssetUrl(playingAudioItem.path);
    el.currentTime = 0;
    setAudioCurrentTime(0);
    setAudioDuration(playingAudioItem.audio?.durationSecs || 0);
    el.play()
      .then(() => setAudioPlaying(true))
      .catch(() => setAudioPlaying(false));
  }, [playingAudioItem?.path]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = audioMuted ? 0 : audioVolume;
    }
  }, [audioVolume, audioMuted]);

  // Directory Watcher & Drag-Drop Listeners
  const currentDirRef = useRef(currentDir);
  currentDirRef.current = currentDir;
  const recursiveRef = useRef(recursive);
  recursiveRef.current = recursive;

  useEffect(() => {
    let unlistenDir: (() => void) | undefined;
    let unlistenDrop: (() => void) | undefined;

    api
      .onDirectoryChanged((changedDir) => {
        if (
          currentDirRef.current &&
          changedDir.toLowerCase() === currentDirRef.current.toLowerCase()
        ) {
          loadDirectory(currentDirRef.current, recursiveRef.current, true);
        }
      })
      .then((fn) => {
        unlistenDir = fn;
      })
      .catch(() => {});

    api
      .onFileDrop(
        async (paths) => {
          setLoading(true);
          try {
            const res = await api.scanDroppedPaths(paths, recursiveRef.current);
            setCurrentDir(res.directory);
            setAllItems(res.items);
            setElapsedMs(res.elapsedMs);
            setSelectedPaths(new Set(res.items.map((i) => i.path)));
            setViewerPath(null);
            notify(`${res.items.length}개 미디어 항목을 불러왔습니다.`);
          } catch (e) {
            notify(String(e), "error");
          } finally {
            setLoading(false);
          }
        },
        (hover) => setDragHovering(hover)
      )
      .then((fn) => {
        unlistenDrop = fn;
      });

    return () => {
      unlistenDir?.();
      unlistenDrop?.();
    };
  }, [loadDirectory, notify]);

  const counts = useMemo(() => {
    let audio = 0;
    let image = 0;
    let video = 0;
    let hasGps = 0;
    let noGps = 0;
    let missingDate = 0;
    let brokenKorean = 0;

    for (const item of allItems) {
      if (item.kind === "audio") audio++;
      else if (item.kind === "image") image++;
      else if (item.kind === "video") video++;

      if (item.kind !== "audio") {
        if (
          item.visual?.gpsLat !== undefined &&
          item.visual?.gpsLng !== undefined
        ) {
          hasGps++;
        } else {
          noGps++;
        }
        if (!item.visual?.dateTaken) {
          missingDate++;
        }
      }
      if (item.audio?.hasBrokenKorean) {
        brokenKorean++;
      }
    }

    return {
      total: allItems.length,
      audio,
      image,
      video,
      hasGps,
      noGps,
      missingDate,
      brokenKorean,
    };
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const list = allItems.filter((item) => {
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;

      if (smartFilter === "hasGps") {
        if (
          item.visual?.gpsLat === undefined ||
          item.visual?.gpsLng === undefined
        )
          return false;
      } else if (smartFilter === "noGps") {
        if (
          item.kind === "audio" ||
          (item.visual?.gpsLat !== undefined &&
            item.visual?.gpsLng !== undefined)
        )
          return false;
      } else if (smartFilter === "missingDate") {
        if (item.kind === "audio" || !!item.visual?.dateTaken) return false;
      } else if (smartFilter === "brokenKorean") {
        if (!item.audio?.hasBrokenKorean) return false;
      }

      if (q) {
        const hay = [
          item.fileName,
          item.audio?.title,
          item.audio?.artist,
          item.audio?.album,
          item.audio?.composer,
          item.audio?.genre,
          item.visual?.make,
          item.visual?.model,
          item.visual?.lensModel,
          item.visual?.description,
          item.visual?.artist,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === "name") {
        cmp = a.fileName.localeCompare(b.fileName, "ko", { numeric: true });
      } else if (sortKey === "size") {
        cmp = a.sizeBytes - b.sizeBytes;
      } else if (sortKey === "modified") {
        cmp = a.modifiedMs - b.modifiedMs;
      } else if (sortKey === "track") {
        cmp = (a.audio?.trackNumber ?? 99999) - (b.audio?.trackNumber ?? 99999);
      } else if (sortKey === "dateOrYear") {
        const da =
          a.visual?.dateTaken ||
          (a.audio?.year ? String(a.audio.year) : "") ||
          "";
        const db =
          b.visual?.dateTaken ||
          (b.audio?.year ? String(b.audio.year) : "") ||
          "";
        cmp = da.localeCompare(db);
      }
      return sortAsc ? cmp : -cmp;
    });

    return list;
  }, [allItems, kindFilter, smartFilter, searchQuery, sortKey, sortAsc]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedPaths(new Set(filteredItems.map((i) => i.path)));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filteredItems]);

  const selectedItems = useMemo(
    () => filteredItems.filter((i) => selectedPaths.has(i.path)),
    [filteredItems, selectedPaths]
  );

  const viewerItem = useMemo(
    () => allItems.find((i) => i.path === viewerPath) || null,
    [allItems, viewerPath]
  );

  const mergeBatchResult = useCallback(
    (res: BatchSaveResult, reloadIfRenamed = false) => {
      setUndoState({
        canUndo: res.canUndo,
        label: res.undoLabel,
      });

      if (reloadIfRenamed && currentDir && !currentDir.startsWith("드롭된")) {
        loadDirectory(currentDir, recursive, true);
        const nextSet = new Set(res.updatedItems.map((i) => i.path));
        setSelectedPaths(nextSet);
        return;
      }

      const map = new Map(res.updatedItems.map((i) => [i.path, i]));
      setAllItems((prev) => prev.map((item) => map.get(item.path) ?? item));
    },
    [currentDir, recursive, loadDirectory]
  );

  const handleSavePatch = useCallback(
    async (paths: string[], patch: MetadataPatch) => {
      setSaving(true);
      try {
        const res = await api.saveMetadata(paths, patch, preserveMtime);
        mergeBatchResult(res);
        if (res.errors.length > 0) {
          notify(
            `${res.successCount}개 저장 완료 · ${res.errors.length}개 실패: ${res.errors[0].message}`,
            "error"
          );
        } else {
          notify(`${res.successCount}개 파일 메타데이터 저장 완료`);
        }
      } catch (e) {
        notify(String(e), "error");
      } finally {
        setSaving(false);
      }
    },
    [preserveMtime, mergeBatchResult, notify]
  );

  const handleApplyIndividualDateSuggestions = async (
    itemsWithSuggestion: MediaItem[]
  ) => {
    setSaving(true);
    let okCount = 0;
    try {
      for (const item of itemsWithSuggestion) {
        const suggested = item.visual?.suggestedDateFromFilename;
        if (!suggested) continue;
        const p = createEmptyPatch();
        p.dateTaken = { mode: "set", value: suggested };
        const res = await api.saveMetadata([item.path], p, preserveMtime);
        mergeBatchResult(res);
        okCount += res.successCount;
      }
      notify(`${okCount}개 파일에 파일명 제안 날짜 반영 완료`);
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleUndo = useCallback(async () => {
    setSaving(true);
    try {
      const res = await api.undoLast();
      mergeBatchResult(res, true);
      notify(`실행 취소 완료 → ${res.successCount}개 파일 복원됨`);
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setSaving(false);
    }
  }, [mergeBatchResult, notify]);

  const handleOpenItem = (item: MediaItem) => {
    if (item.kind === "audio") {
      if (playingAudioPath === item.path && audioRef.current) {
        if (audioRef.current.paused) {
          audioRef.current.play().catch(() => {});
        } else {
          audioRef.current.pause();
        }
      } else {
        setPlayingAudioPath(item.path);
      }
      setSelectedPaths(new Set([item.path]));
    } else {
      setViewerPath(item.path);
      setSelectedPaths(new Set([item.path]));
    }
  };

  const navigateAudio = (delta: number) => {
    const audioList = filteredItems.filter((i) => i.kind === "audio");
    if (audioList.length === 0 || !playingAudioPath) return;
    const idx = audioList.findIndex((i) => i.path === playingAudioPath);
    const nextIdx = (idx + delta + audioList.length) % audioList.length;
    setPlayingAudioPath(audioList[nextIdx].path);
  };

  const navigateViewer = (delta: number) => {
    const visualList = filteredItems.filter((i) => i.kind !== "audio");
    if (visualList.length === 0 || !viewerPath) return;
    const idx = visualList.findIndex((i) => i.path === viewerPath);
    const nextIdx = (idx + delta + visualList.length) % visualList.length;
    const target = visualList[nextIdx];
    setViewerPath(target.path);
    setSelectedPaths(new Set([target.path]));
  };

  const handlePickFolder = async () => {
    const picked = await api.pickDirectory();
    if (picked) {
      loadDirectory(picked, recursive);
    }
  };

  const toggleAudioPlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play()
        .then(() => setAudioPlaying(true))
        .catch(() => {});
    } else {
      el.pause();
      setAudioPlaying(false);
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden studio-ambient-bg text-zinc-100 relative select-none">
      {/* Hidden Global Audio Element */}
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => setAudioCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) {
            setAudioDuration(e.currentTarget.duration);
          }
        }}
        onEnded={() => navigateAudio(1)}
        onPause={() => setAudioPlaying(false)}
        onPlay={() => setAudioPlaying(true)}
      />

      {/* 1. Top Floating Studio Capsule Bar (Schedule/Audio Scrubber Pill from Reference) */}
      <TopStudioCapsule
        currentDir={currentDir}
        drawerOpen={drawerOpen}
        onToggleDrawer={() => setDrawerOpen((o) => !o)}
        playingTrack={playingAudioItem}
        audioPlaying={audioPlaying}
        audioCurrentTime={audioCurrentTime}
        audioDuration={audioDuration}
        audioVolume={audioVolume}
        audioMuted={audioMuted}
        onTogglePlay={toggleAudioPlay}
        onSeek={(t) => {
          setAudioCurrentTime(t);
          if (audioRef.current) audioRef.current.currentTime = t;
        }}
        onChangeVolume={(v) => {
          setAudioMuted(false);
          setAudioVolume(v);
        }}
        onToggleMute={() => setAudioMuted((m) => !m)}
        onPrevTrack={() => navigateAudio(-1)}
        onNextTrack={() => navigateAudio(1)}
        onCloseTrack={() => {
          if (audioRef.current) audioRef.current.pause();
          setPlayingAudioPath(null);
          setAudioPlaying(false);
        }}
        sampleThumbs={filteredItems}
        onQuickPlaySample={handleOpenItem}
        preserveMtime={preserveMtime}
        onTogglePreserveMtime={setPreserveMtime}
        undoState={undoState}
        onUndo={handleUndo}
      />

      {/* 2. Hero Editorial Header ("STUDI[O] + 폴더 열기 | 34 Audio | 12 Photos | 3 Videos") */}
      <StudioHeroHeader
        audioPlaying={audioPlaying}
        loading={loading}
        recursive={recursive}
        onToggleRecursive={(next) => {
          setRecursive(next);
          if (currentDir && !currentDir.startsWith("드롭된")) {
            loadDirectory(currentDir, next);
          }
        }}
        onPickDirectory={handlePickFolder}
        onOpenBatchModal={() => setBatchModalOpen(true)}
        selectedCount={selectedPaths.size}
        elapsedMs={elapsedMs}
        counts={counts}
      />

      {/* 3. Main Bento Studio Body: [Left Dock + Folder Drawer | Center Cards/Viewer | Right Stacked Monitor & Inspector] */}
      <div className="flex-1 flex min-h-0 overflow-hidden pb-2">
        {!(viewerItem && viewerExpandedWidth) && (
          <SidebarTree
            drawerOpen={drawerOpen}
            onToggleDrawer={() => setDrawerOpen((o) => !o)}
            currentDir={currentDir}
            onSelectDirectory={(path) => loadDirectory(path, recursive)}
            kindFilter={kindFilter}
            onChangeKindFilter={setKindFilter}
            smartFilter={smartFilter}
            onChangeSmartFilter={setSmartFilter}
            counts={counts}
          />
        )}

        <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
          <AnimatePresence mode="wait">
            {viewerItem ? (
              <MediaViewerOverlay
                key="viewer-stage"
                item={viewerItem}
                expandedFullWidth={viewerExpandedWidth}
                onToggleFullWidth={() => setViewerExpandedWidth((v) => !v)}
                onPrev={() => navigateViewer(-1)}
                onNext={() => navigateViewer(1)}
                onClose={() => setViewerPath(null)}
              />
            ) : (
              <MediaBrowser
                key="browser-stage"
                currentDir={currentDir}
                items={filteredItems}
                loading={loading}
                selectedPaths={selectedPaths}
                onChangeSelection={(next, anchor) => {
                  setSelectedPaths(next);
                  if (anchor !== undefined) setLastAnchorPath(anchor);
                }}
                lastAnchorPath={lastAnchorPath}
                kindFilter={kindFilter}
                onChangeKindFilter={setKindFilter}
                smartFilter={smartFilter}
                onChangeSmartFilter={setSmartFilter}
                searchQuery={searchQuery}
                onChangeSearch={setSearchQuery}
                sortKey={sortKey}
                sortAsc={sortAsc}
                onChangeSort={(k, asc) => {
                  setSortKey(k);
                  setSortAsc(asc);
                }}
                viewMode={viewMode}
                onChangeViewMode={setViewMode}
                onOpenItem={handleOpenItem}
                onOpenBatchModal={() => setBatchModalOpen(true)}
                onRefresh={() => {
                  if (currentDir && !currentDir.startsWith("드롭된")) {
                    loadDirectory(currentDir, recursive, true);
                  }
                }}
                playingAudioPath={playingAudioPath}
                audioPlaying={audioPlaying}
              />
            )}
          </AnimatePresence>
        </main>

        <MetadataInspector
          selectedItems={selectedItems}
          undoState={undoState}
          onUndo={handleUndo}
          onSavePatch={handleSavePatch}
          onApplyIndividualDateSuggestions={handleApplyIndividualDateSuggestions}
          onOpenViewerOrPlay={handleOpenItem}
          playingAudioPath={playingAudioPath}
          audioPlaying={audioPlaying}
          saving={saving}
          onNotify={notify}
          onDirtyInfoChange={setDirtyBarInfo}
        />
      </div>

      {/* Batch Power Tools Modal */}
      <BatchToolsModal
        open={batchModalOpen}
        items={selectedItems}
        preserveMtime={preserveMtime}
        onClose={() => setBatchModalOpen(false)}
        onCompleted={(res, msg) => {
          mergeBatchResult(res, true);
          notify(msg, "success");
        }}
        onError={(msg) => notify(msg, "error")}
      />

      {/* Bottom-Center Floating Dynamic Island Pill (Exact tribute to "🟠 Contract Sign -> In Progress" in Reference!) */}
      <AnimatePresence>
        {(toast || dirtyBarInfo.dirtyCount > 0) && (
          <motion.div
            key={toast ? `toast-${toast.message}` : "dirty-island"}
            initial={{ opacity: 0, y: 28, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.92 }}
            transition={{ type: "spring", stiffness: 440, damping: 28 }}
            className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 h-11 pl-2 pr-4 rounded-full bg-[#0D0D12]/95 backdrop-blur-xl border border-white/15 shadow-[0_18px_40px_rgba(0,0,0,0.85)] flex items-center gap-3 text-xs"
          >
            {toast ? (
              <>
                <span
                  className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                    toast.tone === "error"
                      ? "bg-rose-600 text-white"
                      : "bg-[#FF6B1A] text-white shadow-studio-orange"
                  }`}
                >
                  {toast.tone === "error" ? (
                    <AlertCircle className="w-4 h-4" />
                  ) : (
                    <Check className="w-4 h-4 stroke-[2.5]" />
                  )}
                </span>
                <span className="font-semibold text-white whitespace-nowrap">
                  {toast.message}
                </span>
              </>
            ) : (
              <>
                <span className="w-7 h-7 rounded-full bg-[#FF6B1A] text-white flex items-center justify-center font-bold text-[11px] shadow-studio-orange shrink-0">
                  {dirtyBarInfo.dirtyCount}
                </span>
                <span className="font-medium text-zinc-200 whitespace-nowrap flex items-center gap-1.5">
                  <span>{dirtyBarInfo.selectedCount}개 파일 수정됨</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#FF6B1A]" />
                  <strong className="text-white">저장 대기 중</strong>
                </span>
                <button
                  type="button"
                  onClick={dirtyBarInfo.triggerReset}
                  className="px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/15 text-[11px] text-zinc-300 cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={dirtyBarInfo.triggerSave}
                  className="px-3.5 py-1 rounded-full bg-[#FF6B1A] hover:bg-[#FF7D36] text-[11px] font-bold text-white cursor-pointer"
                >
                  Ctrl+S 즉시 적용
                </button>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Drag & Drop Fullscreen Studio Overlay */}
      <AnimatePresence>
        {dragHovering && (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            className="fixed inset-4 z-50 rounded-[32px] border-2 border-dashed border-[#FF6B1A] bg-[#0B0B10]/85 backdrop-blur-md flex flex-col items-center justify-center gap-3 pointer-events-none shadow-studio-orange"
          >
            <div className="w-16 h-16 rounded-full bg-[#FF6B1A] text-white flex items-center justify-center shadow-studio-orange animate-bounce">
              <FolderInput className="w-8 h-8" />
            </div>
            <div className="text-lg font-black tracking-tight text-white">
              Drop Media into STUDIO
            </div>
            <div className="text-xs text-zinc-300">
              MP3 · FLAC · M4A · WAV · OGG · JPG · PNG · WebP · TIFF · MP4 · MOV · MKV
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
