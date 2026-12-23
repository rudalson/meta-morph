import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowRight,
  Check,
  FolderInput,
  FolderOutput,
  Loader2,
  X,
} from "lucide-react";
import { api, toAssetUrl } from "./api";
import { BatchToolsModal } from "./components/BatchToolsModal";
import { MediaBrowser, type SortKey } from "./components/MediaBrowser";
import { MediaViewerOverlay } from "./components/MediaViewerOverlay";
import { MetadataInspector } from "./components/MetadataInspector";
import { SidebarTree, type SmartFilter } from "./components/SidebarTree";
import { StudioHeroHeader } from "./components/StudioHeroHeader";
import { TopStudioCapsule } from "./components/TopStudioCapsule";
import {
  YoutubePipelineModal,
  type YoutubeModalMode,
} from "./components/YoutubePipelineModal";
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
  const [ytModalOpen, setYtModalOpen] = useState(false);
  const [ytModalMode, setYtModalMode] = useState<YoutubeModalMode>("oneClick");
  const [pipelineStatusMsg, setPipelineStatusMsg] = useState<string | null>(null);
  const [dragHovering, setDragHovering] = useState(false);
  const [internalDrag, setInternalDrag] = useState<{
    items: MediaItem[];
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    active: boolean;
    hoverDirPath: string | null;
    hoverDirName: string | null;
  } | null>(null);
  const [pendingMove, setPendingMove] = useState<{
    items: MediaItem[];
    targetDir: string;
    targetDirName: string;
  } | null>(null);
  const [movingFiles, setMovingFiles] = useState(false);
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

  const selectedAudioPaths = useMemo(
    () => selectedItems.filter((i) => i.kind === "audio").map((i) => i.path),
    [selectedItems]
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

  // Individual pipeline operations from "..." menu or context menu
  const handleRunNormalizeSelected = useCallback(async () => {
    if (selectedAudioPaths.length === 0) {
      notify("음량을 Normalize할 오디오 파일을 먼저 선택해 주세요.", "error");
      return;
    }
    setPipelineStatusMsg(
      `오디오 ${selectedAudioPaths.length}곡 음량 Normalize (-14 LUFS) 실행 중...`
    );
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await api.onPipelineProgress((ev) =>
        setPipelineStatusMsg(ev.message)
      );
      const res = await api.normalizeAudio(selectedAudioPaths, preserveMtime);
      mergeBatchResult(res);
      if (res.errors.length > 0) {
        notify(
          `${res.successCount}곡 Normalize 완료 · ${res.errors.length}곡 실패`,
          "error"
        );
      } else {
        notify(`${res.successCount}곡 음량 Normalize (-14 LUFS) 완료`);
      }
    } catch (e) {
      notify(String(e), "error");
    } finally {
      unlisten?.();
      setPipelineStatusMsg(null);
    }
  }, [selectedAudioPaths, preserveMtime, mergeBatchResult, notify]);

  const handleRunAutoArtistTitleSelected = useCallback(async () => {
    if (selectedAudioPaths.length === 0) {
      notify("가수·제목을 채울 오디오 파일을 먼저 선택해 주세요.", "error");
      return;
    }
    setPipelineStatusMsg("가수 · 제목 메타데이터 자동 분석 및 기록 중...");
    try {
      const res = await api.autoPopulateArtistTitle(
        selectedAudioPaths,
        preserveMtime
      );
      mergeBatchResult(res);
      notify(`${res.successCount}곡에 가수·제목 메타데이터를 입력했습니다.`);
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setPipelineStatusMsg(null);
    }
  }, [selectedAudioPaths, preserveMtime, mergeBatchResult, notify]);

  const handleRunAutoGoogleCoverSelected = useCallback(async () => {
    if (selectedAudioPaths.length === 0) {
      notify("앨범 커버를 넣을 오디오 파일을 먼저 선택해 주세요.", "error");
      return;
    }
    setPipelineStatusMsg("구글에서 앨범 커버 이미지 검색 및 다운로드 중...");
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await api.onPipelineProgress((ev) =>
        setPipelineStatusMsg(ev.message)
      );
      const res = await api.autoFetchGoogleCover(
        selectedAudioPaths,
        preserveMtime
      );
      mergeBatchResult(res);
      if (res.errors.length > 0 && res.successCount === 0) {
        notify(res.errors[0].message, "error");
      } else if (res.errors.length > 0) {
        notify(
          `${res.successCount}곡 앨범 커버 삽입 완료 (${res.errors.length}곡 검색 실패)`,
          "error"
        );
      } else {
        notify(`${res.successCount}곡에 구글 앨범 커버를 삽입했습니다.`);
      }
    } catch (e) {
      notify(String(e), "error");
    } finally {
      unlisten?.();
      setPipelineStatusMsg(null);
    }
  }, [selectedAudioPaths, preserveMtime, mergeBatchResult, notify]);

  const upsertNewDownloadedItem = useCallback((newItem: MediaItem) => {
    setAllItems((prev) => {
      const filtered = prev.filter(
        (p) => p.path.toLowerCase() !== newItem.path.toLowerCase()
      );
      return [newItem, ...filtered];
    });
    setSelectedPaths(new Set([newItem.path]));
    setLastAnchorPath(newItem.path);
  }, []);

  // In-app pointer-based drag-and-drop to left directory tree (safe with Tauri dragDropEnabled)
  const internalDragRef = useRef(internalDrag);
  internalDragRef.current = internalDrag;
  const isInternalDragging = internalDrag !== null;

  useEffect(() => {
    if (!isInternalDragging) return;

    const getParentDirNorm = (filePath: string) => {
      const idx = Math.max(filePath.lastIndexOf("\\"), filePath.lastIndexOf("/"));
      return (idx >= 0 ? filePath.slice(0, idx) : "").replace(/[\\/]+$/, "").toLowerCase();
    };

    const onPointerMove = (e: PointerEvent) => {
      const cur = internalDragRef.current;
      if (!cur) return;
      const dist = Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY);
      const nextActive = cur.active || dist > 6;

      let hoverDirPath: string | null = null;
      let hoverDirName: string | null = null;
      if (nextActive) {
        const els = document.elementsFromPoint(e.clientX, e.clientY);
        for (const el of els) {
          const hit = (el as HTMLElement).closest?.("[data-drop-dir]") as HTMLElement | null;
          if (hit) {
            hoverDirPath = hit.getAttribute("data-drop-dir");
            hoverDirName = hit.getAttribute("data-drop-dir-name");
            break;
          }
        }
      }

      setInternalDrag({
        ...cur,
        curX: e.clientX,
        curY: e.clientY,
        active: nextActive,
        hoverDirPath,
        hoverDirName,
      });
    };

    const onPointerUp = () => {
      const cur = internalDragRef.current;
      setInternalDrag(null);
      if (!cur || !cur.active || !cur.hoverDirPath) return;

      const targetNorm = cur.hoverDirPath.replace(/[\\/]+$/, "").toLowerCase();
      const allSameDir = cur.items.every(
        (item) => getParentDirNorm(item.path) === targetNorm
      );
      if (allSameDir) {
        notify("이미 해당 폴더에 있는 파일입니다.", "error");
        return;
      }

      setPendingMove({
        items: cur.items,
        targetDir: cur.hoverDirPath,
        targetDirName: cur.hoverDirName || cur.hoverDirPath,
      });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setInternalDrag(null);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isInternalDragging, notify]);

  const handleConfirmMove = useCallback(async () => {
    if (!pendingMove || movingFiles) return;
    setMovingFiles(true);

    const paths = pendingMove.items.map((i) => i.path);
    const pathLowerSet = new Set(paths.map((p) => p.toLowerCase()));

    // Windows File Lock Guard: release audio element handle before moving playing track
    if (playingAudioPath && pathLowerSet.has(playingAudioPath.toLowerCase())) {
      const el = audioRef.current;
      if (el) {
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
      setPlayingAudioPath(null);
      setAudioPlaying(false);
    }

    if (viewerPath && pathLowerSet.has(viewerPath.toLowerCase())) {
      setViewerPath(null);
    }

    try {
      const res = await api.moveFiles(paths, pendingMove.targetDir);
      setUndoState({
        canUndo: res.canUndo,
        label: res.undoLabel,
      });

      const failedLower = new Set(res.errors.map((err) => err.path.toLowerCase()));
      const movedLower = new Set(
        paths
          .map((p) => p.toLowerCase())
          .filter((p) => !failedLower.has(p))
      );

      if (movedLower.size > 0) {
        setAllItems((prev) =>
          prev.filter((item) => !movedLower.has(item.path.toLowerCase()))
        );
        setSelectedPaths((prev) => {
          const next = new Set(prev);
          for (const p of Array.from(next)) {
            if (movedLower.has(p.toLowerCase())) {
              next.delete(p);
            }
          }
          return next;
        });
      }

      if (res.errors.length > 0 && res.successCount === 0) {
        notify(res.errors[0].message, "error");
      } else if (res.errors.length > 0) {
        notify(
          `${res.successCount}개 이동 완료 · ${res.errors.length}개 실패: ${res.errors[0].message}`,
          "error"
        );
      } else {
        notify(
          `${res.successCount}개 파일을 '${pendingMove.targetDirName}'(으)로 이동했습니다.`
        );
      }
      setPendingMove(null);
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setMovingFiles(false);
    }
  }, [pendingMove, movingFiles, playingAudioPath, viewerPath, notify]);

  useEffect(() => {
    if (!pendingMove) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !movingFiles) {
        setPendingMove(null);
      } else if (e.key === "Enter" && !movingFiles) {
        e.preventDefault();
        handleConfirmMove();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingMove, movingFiles, handleConfirmMove]);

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
        pipelineBusy={!!pipelineStatusMsg || ytModalOpen}
        recursive={recursive}
        onToggleRecursive={(next) => {
          setRecursive(next);
          if (currentDir && !currentDir.startsWith("드롭된")) {
            loadDirectory(currentDir, next);
          }
        }}
        onPickDirectory={handlePickFolder}
        onOpenBatchModal={() => setBatchModalOpen(true)}
        onOpenYoutubeOneClick={() => {
          setYtModalMode("oneClick");
          setYtModalOpen(true);
        }}
        onOpenYoutubeDownloadOnly={() => {
          setYtModalMode("downloadOnly");
          setYtModalOpen(true);
        }}
        onRunNormalizeSelected={handleRunNormalizeSelected}
        onRunAutoArtistTitleSelected={handleRunAutoArtistTitleSelected}
        onRunAutoGoogleCoverSelected={handleRunAutoGoogleCoverSelected}
        selectedCount={selectedPaths.size}
        selectedAudioCount={selectedAudioPaths.length}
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
            dropTargetPath={internalDrag?.active ? internalDrag.hoverDirPath : null}
            isDraggingFiles={!!internalDrag?.active}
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
                onRunNormalizeSelected={handleRunNormalizeSelected}
                onRunAutoArtistTitleSelected={handleRunAutoArtistTitleSelected}
                onRunAutoGoogleCoverSelected={handleRunAutoGoogleCoverSelected}
                onStartFileDrag={(dragItems, clientX, clientY) => {
                  setInternalDrag({
                    items: dragItems,
                    startX: clientX,
                    startY: clientY,
                    curX: clientX,
                    curY: clientY,
                    active: false,
                    hoverDirPath: null,
                    hoverDirName: null,
                  });
                }}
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

      {/* YouTube One-Click & Download-Only Modal */}
      <YoutubePipelineModal
        open={ytModalOpen}
        mode={ytModalMode}
        currentDir={currentDir}
        onClose={() => setYtModalOpen(false)}
        onOneClickSuccess={(res) => {
          upsertNewDownloadedItem(res.item);
          notify(
            `완성! ${res.artist ? `${res.artist} - ` : ""}${res.title} (Normalize + 커버 완료)`
          );
        }}
        onDownloadOnlySuccess={(item) => {
          upsertNewDownloadedItem(item);
          notify(`MP3 다운로드 완료: ${item.fileName}`);
        }}
      />

      {/* In-App File Drag Ghost Pill */}
      {internalDrag?.active && (
        <div
          style={{
            left: internalDrag.curX + 14,
            top: internalDrag.curY + 14,
          }}
          className="fixed pointer-events-none z-[70] px-3.5 py-2 rounded-full bg-[#FF6B1A] text-white shadow-studio-orange flex items-center gap-2 text-xs font-bold max-w-xs"
        >
          <FolderOutput className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            {internalDrag.items.length === 1
              ? internalDrag.items[0].audio?.title ||
                internalDrag.items[0].fileName
              : `${
                  internalDrag.items[0].audio?.title ||
                  internalDrag.items[0].fileName
                } 외 ${internalDrag.items.length - 1}개`}
          </span>
          {internalDrag.hoverDirName && (
            <span className="px-2 py-0.5 rounded-full bg-zinc-950/75 text-[10px] font-semibold text-orange-100 shrink-0">
              → {internalDrag.hoverDirName}
            </span>
          )}
        </div>
      )}

      {/* Move Files Confirmation Modal */}
      <AnimatePresence>
        {pendingMove && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => {
              if (!movingFiles) setPendingMove(null);
            }}
            className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-md flex items-center justify-center p-6"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.93, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              transition={{ type: "spring", stiffness: 400, damping: 28 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-[#14141C] border border-white/15 rounded-[28px] shadow-2xl overflow-hidden"
            >
              <div className="px-6 pt-5 pb-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-[#FF6B1A]/20 border border-[#FF6B1A]/40 flex items-center justify-center text-[#FF8A47] shrink-0">
                    <FolderOutput className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-white tracking-tight">
                      파일을 이동하시겠습니까?
                    </h2>
                    <p className="text-[11px] text-zinc-400">
                      이동 후 Ctrl+Z로 원래 폴더에 되돌릴 수 있습니다.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={movingFiles}
                  onClick={() => setPendingMove(null)}
                  className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/15 disabled:opacity-30 text-zinc-300 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-4 text-xs">
                <div className="rounded-2xl bg-[#0D0D13] border border-white/[0.07] p-3.5 space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                    이동할 파일 ({pendingMove.items.length}개)
                  </div>
                  <div className="space-y-1">
                    {pendingMove.items.slice(0, 5).map((item) => (
                      <div
                        key={item.path}
                        className="text-zinc-200 font-medium truncate"
                        title={item.fileName}
                      >
                        • {item.fileName}
                      </div>
                    ))}
                    {pendingMove.items.length > 5 && (
                      <div className="text-zinc-400 text-[11px]">
                        외 {pendingMove.items.length - 5}개 파일
                      </div>
                    )}
                  </div>
                </div>

                <div className="rounded-2xl bg-[#FF6B1A]/10 border border-[#FF6B1A]/35 p-3.5 space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#FF8A47]">
                    대상 폴더
                  </div>
                  <div className="text-sm font-bold text-white truncate">
                    {pendingMove.targetDirName}
                  </div>
                  <div
                    className="text-[11px] font-mono text-zinc-400 truncate"
                    title={pendingMove.targetDir}
                  >
                    {pendingMove.targetDir}
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 border-t border-white/[0.07] bg-[#0F0F15] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={movingFiles}
                  onClick={() => setPendingMove(null)}
                  className="h-10 px-5 rounded-full bg-white/[0.07] hover:bg-white/15 disabled:opacity-35 text-xs font-semibold text-zinc-200 cursor-pointer"
                >
                  취소
                </button>
                <motion.button
                  type="button"
                  whileHover={{ scale: movingFiles ? 1 : 1.03 }}
                  whileTap={{ scale: movingFiles ? 1 : 0.97 }}
                  disabled={movingFiles}
                  onClick={handleConfirmMove}
                  className="h-10 px-6 rounded-full bg-[#FF6B1A] hover:bg-[#FF7D36] disabled:opacity-45 text-xs font-bold text-white shadow-studio-orange flex items-center gap-2 cursor-pointer"
                >
                  {movingFiles && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>예, 이동하기</span>
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom-Center Floating Dynamic Island Pill */}
      <AnimatePresence>
        {(pipelineStatusMsg || toast || dirtyBarInfo.dirtyCount > 0) && (
          <motion.div
            key={
              pipelineStatusMsg
                ? "pipeline-island"
                : toast
                ? `toast-${toast.message}`
                : "dirty-island"
            }
            initial={{ opacity: 0, y: 28, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.92 }}
            transition={{ type: "spring", stiffness: 440, damping: 28 }}
            className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 h-11 pl-2 pr-4 rounded-full bg-[#0D0D12]/95 backdrop-blur-xl border border-white/15 shadow-[0_18px_40px_rgba(0,0,0,0.85)] flex items-center gap-3 text-xs"
          >
            {pipelineStatusMsg ? (
              <>
                <span className="w-7 h-7 rounded-full bg-[#FF6B1A] text-white flex items-center justify-center shadow-studio-orange shrink-0">
                  <Loader2 className="w-4 h-4 animate-spin" />
                </span>
                <span className="font-semibold text-white whitespace-nowrap max-w-md truncate">
                  {pipelineStatusMsg}
                </span>
              </>
            ) : toast ? (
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
