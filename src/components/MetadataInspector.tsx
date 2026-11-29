import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ClipboardPaste,
  Download,
  Eraser,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  ImagePlus,
  Link2,
  Loader2,
  MapPinOff,
  Maximize2,
  Music,
  Play,
  RotateCcw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Video,
  X,
} from "lucide-react";
import { api, toAssetUrl } from "../api";
import type {
  FieldPatch,
  MediaItem,
  MetadataPatch,
  UndoStateInfo,
} from "../types";
import {
  countDirtyChanges,
  createEmptyPatch,
  formatBytes,
  formatDuration,
  getSharedValue,
} from "../utils/format";
import { GpsMiniMap } from "./GpsMiniMap";
import { EqualizerBars } from "./MotionPrimitives";

interface MetadataInspectorProps {
  selectedItems: MediaItem[];
  undoState: UndoStateInfo;
  onUndo: () => void;
  onSavePatch: (paths: string[], patch: MetadataPatch) => Promise<void>;
  onApplyIndividualDateSuggestions: (
    itemsWithSuggestion: MediaItem[]
  ) => Promise<void>;
  onOpenViewerOrPlay: (item: MediaItem) => void;
  playingAudioPath?: string | null;
  audioPlaying?: boolean;
  saving: boolean;
  onNotify: (msg: string, tone?: "success" | "error") => void;
  onDirtyInfoChange?: (info: {
    dirtyCount: number;
    selectedCount: number;
    triggerSave: () => void;
    triggerReset: () => void;
  }) => void;
}

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("이미지 데이터를 읽을 수 없습니다."));
      }
    };
    reader.onerror = () => reject(new Error("이미지 데이터를 읽는 중 오류가 발생했습니다."));
    reader.readAsDataURL(blob);
  });

export const MetadataInspector: React.FC<MetadataInspectorProps> = ({
  selectedItems,
  undoState,
  onUndo,
  onSavePatch,
  onApplyIndividualDateSuggestions,
  onOpenViewerOrPlay,
  playingAudioPath,
  audioPlaying = false,
  saving,
  onNotify,
  onDirtyInfoChange,
}) => {
  const [patch, setPatch] = useState<MetadataPatch>(createEmptyPatch);
  const [activeNode, setActiveNode] = useState<number>(1);
  const [coverMenuOpen, setCoverMenuOpen] = useState(false);
  const [coverUrlInput, setCoverUrlInput] = useState("");
  const [coverLoadingMode, setCoverLoadingMode] = useState<"clipboard" | "url" | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  const selectionSignature = useMemo(
    () => selectedItems.map((i) => `${i.path}:${i.modifiedMs}`).join("|"),
    [selectedItems]
  );

  useEffect(() => {
    setPatch(createEmptyPatch());
    setCoverMenuOpen(false);
    setCoverUrlInput("");
    setCoverError(null);
  }, [selectionSignature]);

  const dirtyCount = useMemo(() => countDirtyChanges(patch), [patch]);

  useEffect(() => {
    onDirtyInfoChange?.({
      dirtyCount,
      selectedCount: selectedItems.length,
      triggerSave: () => {
        if (selectedItems.length > 0 && dirtyCount > 0 && !saving) {
          onSavePatch(
            selectedItems.map((i) => i.path),
            patch
          );
        }
      },
      triggerReset: () => setPatch(createEmptyPatch()),
    });
  }, [dirtyCount, selectedItems, saving, patch, onSavePatch, onDirtyInfoChange]);

  // Global Ctrl+S & Ctrl+Z
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (selectedItems.length > 0 && dirtyCount > 0 && !saving) {
          onSavePatch(
            selectedItems.map((i) => i.path),
            patch
          );
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        if (undoState.canUndo && !saving) {
          e.preventDefault();
          onUndo();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    selectedItems,
    dirtyCount,
    saving,
    patch,
    undoState.canUndo,
    onSavePatch,
    onUndo,
  ]);

  const audioItems = useMemo(
    () => selectedItems.filter((i) => i.kind === "audio"),
    [selectedItems]
  );
  const visualItems = useMemo(
    () => selectedItems.filter((i) => i.kind === "image" || i.kind === "video"),
    [selectedItems]
  );
  const brokenKoreanItems = useMemo(
    () => audioItems.filter((i) => i.audio?.hasBrokenKorean),
    [audioItems]
  );
  const dateSuggestionItems = useMemo(
    () =>
      visualItems.filter(
        (i) => !i.visual?.dateTaken && !!i.visual?.suggestedDateFromFilename
      ),
    [visualItems]
  );

  const updateField = <K extends keyof MetadataPatch>(
    key: K,
    val: MetadataPatch[K]
  ) => {
    setPatch((prev) => ({ ...prev, [key]: val }));
  };

  const renderTextField = (
    label: string,
    fieldKey: keyof MetadataPatch,
    getter: (item: MediaItem) => string | undefined,
    sourceItems: MediaItem[],
    nodeIndex: number,
    placeholder = "",
    multiline = false
  ) => {
    const shared = getSharedValue(sourceItems, getter);
    const currentPatch = patch[fieldKey] as FieldPatch<string>;
    const isDirty = currentPatch.mode !== "keep";

    const displayValue =
      currentPatch.mode === "set"
        ? currentPatch.value
        : currentPatch.mode === "clear"
        ? ""
        : shared.value ?? "";

    const effectivePlaceholder =
      currentPatch.mode === "clear"
        ? "(비움 예약됨)"
        : shared.isMixed
        ? "(여러 값 혼재 — 기존 유지)"
        : placeholder;

    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-medium text-zinc-400 flex items-center gap-1.5">
            {label}
            {isDirty && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF6B1A]" />
            )}
          </label>
          <div className="flex items-center gap-1">
            {isDirty && (
              <button
                type="button"
                onClick={() => updateField(fieldKey, { mode: "keep" } as never)}
                className="text-[10px] text-zinc-400 hover:text-white px-1 cursor-pointer"
              >
                복원
              </button>
            )}
            <button
              type="button"
              onClick={() => updateField(fieldKey, { mode: "clear" } as never)}
              className="text-[10px] text-zinc-500 hover:text-[#FF6B1A] px-1 cursor-pointer"
            >
              비우기
            </button>
          </div>
        </div>

        {multiline ? (
          <textarea
            rows={3}
            value={displayValue}
            onFocus={() => setActiveNode(nodeIndex)}
            placeholder={effectivePlaceholder}
            onChange={(e) =>
              updateField(fieldKey, {
                mode: "set",
                value: e.target.value,
              } as never)
            }
            className={`w-full px-3 py-2 rounded-xl bg-[#0D0D12] border text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none transition-colors ${
              currentPatch.mode === "clear"
                ? "border-rose-500/60 bg-rose-950/15"
                : isDirty
                ? "border-[#FF6B1A] bg-[#FF6B1A]/10"
                : "border-white/[0.08] focus:border-[#FF6B1A]"
            }`}
          />
        ) : (
          <input
            type="text"
            value={displayValue}
            onFocus={() => setActiveNode(nodeIndex)}
            placeholder={effectivePlaceholder}
            onChange={(e) =>
              updateField(fieldKey, {
                mode: "set",
                value: e.target.value,
              } as never)
            }
            className={`w-full h-8 px-3 rounded-xl bg-[#0D0D12] border text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none transition-colors ${
              currentPatch.mode === "clear"
                ? "border-rose-500/60 bg-rose-950/15"
                : isDirty
                ? "border-[#FF6B1A] bg-[#FF6B1A]/10"
                : "border-white/[0.08] focus:border-[#FF6B1A]"
            }`}
          />
        )}
      </div>
    );
  };

  const renderNumberField = (
    label: string,
    fieldKey: keyof MetadataPatch,
    getter: (item: MediaItem) => number | undefined,
    sourceItems: MediaItem[],
    nodeIndex: number,
    step = "1"
  ) => {
    const shared = getSharedValue(sourceItems, getter);
    const currentPatch = patch[fieldKey] as FieldPatch<number>;
    const isDirty = currentPatch.mode !== "keep";

    const displayValue =
      currentPatch.mode === "set"
        ? String(currentPatch.value)
        : currentPatch.mode === "clear"
        ? ""
        : shared.value !== undefined
        ? String(shared.value)
        : "";

    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-medium text-zinc-400">
            {label}
          </label>
          <button
            type="button"
            onClick={() => updateField(fieldKey, { mode: "clear" } as never)}
            className="text-[10px] text-zinc-500 hover:text-[#FF6B1A] cursor-pointer"
          >
            비우기
          </button>
        </div>
        <input
          type="number"
          step={step}
          value={displayValue}
          onFocus={() => setActiveNode(nodeIndex)}
          placeholder={
            currentPatch.mode === "clear"
              ? "비움"
              : shared.isMixed
              ? "혼재됨"
              : ""
          }
          onChange={(e) => {
            const raw = e.target.value.trim();
            if (!raw) {
              updateField(fieldKey, { mode: "clear" } as never);
            } else {
              const num = Number(raw);
              if (Number.isFinite(num)) {
                updateField(fieldKey, { mode: "set", value: num } as never);
              }
            }
          }}
          className={`w-full h-8 px-2.5 rounded-xl bg-[#0D0D12] border text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none transition-colors ${
            currentPatch.mode === "clear"
              ? "border-rose-500/60"
              : isDirty
              ? "border-[#FF6B1A] bg-[#FF6B1A]/10"
              : "border-white/[0.08] focus:border-[#FF6B1A]"
          }`}
        />
      </div>
    );
  };

  const sharedLat = getSharedValue(visualItems, (i) => i.visual?.gpsLat);
  const sharedLng = getSharedValue(visualItems, (i) => i.visual?.gpsLng);

  const effectiveLat =
    patch.stripGps || patch.stripAllMetadata
      ? undefined
      : patch.gpsLat.mode === "set"
      ? patch.gpsLat.value
      : patch.gpsLat.mode === "clear"
      ? undefined
      : sharedLat.value;

  const effectiveLng =
    patch.stripGps || patch.stripAllMetadata
      ? undefined
      : patch.gpsLng.mode === "set"
      ? patch.gpsLng.value
      : patch.gpsLng.mode === "clear"
      ? undefined
      : sharedLng.value;

  const applyStagedCoverPath = useCallback(
    (imgPath: string, message?: string) => {
      setPatch((prev) => ({
        ...prev,
        coverArt: { mode: "setFromPath", value: imgPath },
      }));
      setActiveNode(1);
      setCoverMenuOpen(false);
      setCoverUrlInput("");
      setCoverError(null);
      if (message) {
        onNotify(message, "success");
      }
    },
    [onNotify]
  );

  const handlePickCoverFile = async () => {
    setCoverError(null);
    const imgPath = await api.pickImageFile();
    if (imgPath) {
      applyStagedCoverPath(imgPath);
    }
  };

  const handlePasteCoverFromClipboard = useCallback(async () => {
    if (coverLoadingMode !== null) return;
    setCoverError(null);
    setCoverLoadingMode("clipboard");
    try {
      const stagedPath = await api.stageCoverFromClipboard();
      applyStagedCoverPath(stagedPath, "클립보드 이미지를 커버로 불러왔습니다.");
    } catch (e) {
      const msg = String(e);
      setCoverError(msg);
      onNotify(msg, "error");
    } finally {
      setCoverLoadingMode(null);
    }
  }, [coverLoadingMode, applyStagedCoverPath, onNotify]);

  const handleStageImageBlob = useCallback(
    async (blob: Blob) => {
      if (coverLoadingMode !== null) return;
      setCoverError(null);
      setCoverLoadingMode("clipboard");
      try {
        const dataUrl = await blobToDataUrl(blob);
        const stagedPath = await api.stageCoverFromBase64(dataUrl);
        applyStagedCoverPath(
          stagedPath,
          "클립보드 이미지를 커버로 불러왔습니다."
        );
      } catch (e) {
        const msg = String(e);
        setCoverError(msg);
        onNotify(msg, "error");
      } finally {
        setCoverLoadingMode(null);
      }
    },
    [coverLoadingMode, applyStagedCoverPath, onNotify]
  );

  const handleFetchCoverFromUrl = async () => {
    if (coverLoadingMode !== null) return;
    const trimmed = coverUrlInput.trim();
    if (!trimmed) {
      setCoverError("이미지 URL을 입력해 주세요.");
      urlInputRef.current?.focus();
      return;
    }
    setCoverError(null);
    setCoverLoadingMode("url");
    try {
      const stagedPath = await api.stageCoverFromUrl(trimmed);
      applyStagedCoverPath(
        stagedPath,
        "URL에서 앨범 커버 이미지를 불러왔습니다."
      );
    } catch (e) {
      const msg = String(e);
      setCoverError(msg);
      onNotify(msg, "error");
    } finally {
      setCoverLoadingMode(null);
    }
  };

  // Global Ctrl+V clipboard image paste for audio cover art
  useEffect(() => {
    if (audioItems.length === 0) return;

    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isUrlInput = target === urlInputRef.current;
      const isEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      const items = e.clipboardData?.items;
      let imageFile: File | null = null;
      if (items) {
        for (let i = 0; i < items.length; i++) {
          if (items[i].type.startsWith("image/")) {
            imageFile = items[i].getAsFile();
            if (imageFile) break;
          }
        }
      }

      if (isUrlInput) {
        if (imageFile) {
          e.preventDefault();
          void handleStageImageBlob(imageFile);
        }
        return;
      }

      if (isEditable) return;

      if (imageFile) {
        e.preventDefault();
        void handleStageImageBlob(imageFile);
      } else if (coverMenuOpen) {
        e.preventDefault();
        void handlePasteCoverFromClipboard();
      }
    };

    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [
    audioItems.length,
    coverMenuOpen,
    handleStageImageBlob,
    handlePasteCoverFromClipboard,
  ]);

  const handleExtractCover = async () => {
    if (audioItems.length !== 1) return;
    const item = audioItems[0];
    const ext = item.audio?.coverMime?.includes("png") ? "png" : "jpg";
    const base = item.fileName.replace(/\.[^.]+$/, "");
    const dest = await api.pickSaveCoverDestination(`${base}_cover.${ext}`);
    if (!dest) return;
    try {
      await api.extractCoverArt(item.path, dest);
      onNotify("앨범 커버 이미지를 저장했습니다.", "success");
    } catch (e) {
      onNotify(String(e), "error");
    }
  };

  const primaryItem = selectedItems[0] || null;
  const monitorPreviewUrl = useMemo(() => {
    if (!primaryItem) return "";
    if (primaryItem.kind === "audio") {
      if (patch.coverArt.mode === "clear") return "";
      if (patch.coverArt.mode === "setFromPath") {
        return toAssetUrl(patch.coverArt.value);
      }
    }
    if (primaryItem.kind === "image") {
      return toAssetUrl(primaryItem.path);
    }
    if (primaryItem.thumbnailPath) {
      return toAssetUrl(primaryItem.thumbnailPath);
    }
    return "";
  }, [primaryItem, patch.coverArt]);

  return (
    <aside className="w-[388px] shrink-0 pr-4 py-2 flex flex-col gap-3 h-full overflow-hidden">
      {/* ================= TOP FLOATING LIVE MONITOR CARD (Reference Top-Right Video/Preview Card!) ================= */}
      <motion.div
        layout
        className="h-48 shrink-0 rounded-[26px] bg-[#14141C] border border-white/10 relative overflow-hidden shadow-studio-card group"
      >
        {!primaryItem ? (
          <div className="w-full h-full flex flex-col items-center justify-center text-center p-5 bg-gradient-to-br from-[#161620] to-[#0E0E14]">
            <div className="w-11 h-11 rounded-2xl bg-[#FF6B1A]/15 border border-[#FF6B1A]/30 flex items-center justify-center mb-2">
              <Sparkles className="w-5 h-5 text-[#FF6B1A]" />
            </div>
            <div className="text-xs font-bold text-zinc-200">
              Studio Monitor Standby
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5">
              미디어 카드를 선택하면 실시간 모니터와 메타 인스펙터가 활성화됩니다
            </div>
          </div>
        ) : selectedItems.length > 1 ? (
          /* Multi-Selection Stacked Fan Collage */
          <div className="w-full h-full relative flex flex-col items-center justify-center p-4 bg-gradient-to-br from-[#1B1514] via-[#14141C] to-[#101016]">
            <div className="relative h-24 w-48 flex items-center justify-center">
              {selectedItems.slice(0, 3).map((m, idx) => {
                const u = m.thumbnailPath ? toAssetUrl(m.thumbnailPath) : "";
                const rot = idx === 0 ? -9 : idx === 1 ? 0 : 9;
                const xOff = idx === 0 ? -26 : idx === 1 ? 0 : 26;
                return (
                  <motion.div
                    key={m.path}
                    initial={{ scale: 0.8, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1, rotate: rot, x: xOff }}
                    transition={{ type: "spring", stiffness: 340, damping: 24 }}
                    className="absolute w-20 h-20 rounded-2xl bg-zinc-900 border-2 border-white/20 overflow-hidden shadow-xl flex items-center justify-center"
                  >
                    {u ? (
                      <img src={u} alt="" className="w-full h-full object-cover" />
                    ) : m.kind === "audio" ? (
                      <Music className="w-6 h-6 text-[#FF6B1A]" />
                    ) : (
                      <ImageIcon className="w-6 h-6 text-amber-400" />
                    )}
                  </motion.div>
                );
              })}
            </div>
            <div className="mt-2 px-3 py-1 rounded-full bg-[#FF6B1A] text-white text-xs font-bold shadow-studio-orange">
              {selectedItems.length}개 파일 일괄 편집 세션
            </div>
          </div>
        ) : (
          /* Single File Rich Preview Monitor */
          <div className="w-full h-full relative bg-zinc-950 flex items-center justify-center">
            {monitorPreviewUrl ? (
              <>
                <img
                  src={monitorPreviewUrl}
                  alt=""
                  className="absolute inset-0 w-full h-full object-cover opacity-35 blur-xl scale-110"
                />
                <img
                  src={monitorPreviewUrl}
                  alt={primaryItem.fileName}
                  style={{ imageOrientation: "from-image" }}
                  className="relative z-10 max-h-full max-w-full object-contain transition-transform duration-500 group-hover:scale-[1.03]"
                />
              </>
            ) : (
              <div className="relative z-10 flex flex-col items-center gap-2 text-zinc-400">
                {primaryItem.kind === "audio" ? (
                  <Music className="w-10 h-10 text-[#FF6B1A]" />
                ) : (
                  <Video className="w-10 h-10 text-rose-400" />
                )}
              </div>
            )}

            {/* Top-Left Live Badge (Like "● 12:47" recording pill in Reference!) */}
            <div className="absolute top-3 left-3 z-20 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/10 flex items-center gap-1.5 text-[11px] font-mono text-white">
              <span className="w-2 h-2 rounded-full bg-[#FF6B1A] animate-pulse" />
              <span className="uppercase font-bold">{primaryItem.extension}</span>
              {(primaryItem.audio?.durationSecs ||
                primaryItem.visual?.durationSecs) && (
                <span>
                  ·{" "}
                  {formatDuration(
                    primaryItem.audio?.durationSecs ??
                      primaryItem.visual?.durationSecs
                  )}
                </span>
              )}
              {playingAudioPath === primaryItem.path && audioPlaying && (
                <EqualizerBars playing colorClass="bg-[#FF6B1A]" />
              )}
            </div>

            {/* Top-Right Circular Control Buttons (Like Camera/Mic/End Call circles in Reference!) */}
            <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => api.revealInExplorer(primaryItem.path)}
                title="윈도우 탐색기에서 위치 열기"
                className="w-8 h-8 rounded-full bg-black/65 hover:bg-black/90 backdrop-blur-md border border-white/15 text-white flex items-center justify-center cursor-pointer transition-transform hover:scale-105"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => onOpenViewerOrPlay(primaryItem)}
                title={
                  primaryItem.kind === "audio"
                    ? "오디오 재생"
                    : "대화면 뷰어로 확대"
                }
                className="w-8 h-8 rounded-full bg-[#FF6B1A] hover:bg-[#FF7D36] text-white flex items-center justify-center shadow-studio-orange cursor-pointer transition-transform hover:scale-105"
              >
                {primaryItem.kind === "audio" ? (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {/* Bottom Caption Strip (Like "Jax: Yeah, sending you Mix_v4..." in Reference!) */}
            <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3.5 pt-6 pb-2.5 flex items-end justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  <span className="text-[#FF8A47] font-bold mr-1.5">File:</span>
                  {primaryItem.fileName}
                </div>
                <div className="text-[10px] text-zinc-300 font-mono">
                  {formatBytes(primaryItem.sizeBytes)}
                  {primaryItem.visual?.width && primaryItem.visual?.height
                    ? ` · ${primaryItem.visual.width}×${primaryItem.visual.height}`
                    : ""}
                </div>
              </div>
            </div>
          </div>
        )}
      </motion.div>

      {/* ================= BOTTOM FLOATING SESSION INSPECTOR CARD (Reference "Session Notes" with Vertical Timeline Spine!) ================= */}
      <div className="flex-1 rounded-[26px] bg-[#13131A] border border-white/10 shadow-studio-card flex flex-col overflow-hidden">
        {/* Card Header */}
        <div className="px-4 pt-4 pb-3 border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0">
              <EqualizerBars
                playing={dirtyCount > 0}
                colorClass={dirtyCount > 0 ? "bg-[#FF6B1A]" : "bg-zinc-400"}
              />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold tracking-tight text-white truncate">
                Session Inspector
              </h3>
              <p className="text-[10px] text-zinc-500">
                {selectedItems.length === 0
                  ? "항목 선택 대기 중"
                  : `${selectedItems.length}개 항목 · 수정한 필드만 안전 반영`}
              </p>
            </div>
          </div>

          {/* Save / Reset Header Action */}
          {selectedItems.length > 0 && (
            <div className="flex items-center gap-1.5 shrink-0">
              {dirtyCount > 0 && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.92 }}
                  onClick={() => setPatch(createEmptyPatch())}
                  title="변경사항 초기화"
                  className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/15 text-zinc-300 flex items-center justify-center cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </motion.button>
              )}

              <motion.button
                type="button"
                whileHover={{ scale: dirtyCount > 0 ? 1.05 : 1 }}
                whileTap={{ scale: dirtyCount > 0 ? 0.95 : 1 }}
                disabled={dirtyCount === 0 || saving}
                onClick={() =>
                  onSavePatch(
                    selectedItems.map((i) => i.path),
                    patch
                  )
                }
                className={`h-8 px-3.5 rounded-full text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                  dirtyCount > 0
                    ? "bg-[#FF6B1A] text-white shadow-studio-orange"
                    : "bg-white/[0.06] text-zinc-500 cursor-not-allowed"
                }`}
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : dirtyCount > 0 ? (
                  <Save className="w-3.5 h-3.5" />
                ) : (
                  <ArrowUpRight className="w-3.5 h-3.5" />
                )}
                <span>{dirtyCount > 0 ? `저장 (${dirtyCount})` : "저장됨"}</span>
              </motion.button>
            </div>
          )}
        </div>

        {/* Scrollable Inspector Body with Left Orange Timeline Spine */}
        {selectedItems.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-zinc-500 space-y-2">
            <div className="text-xs font-medium text-zinc-400">
              선택된 미디어 파일이 없습니다
            </div>
            <div className="text-[11px] max-w-[240px] leading-relaxed">
              단일 파일을 클릭해 세부 태그·GPS를 수정하거나, Ctrl/Shift 클릭으로 여러 파일을 묶어 일괄 편집하세요.
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-5 relative">
            {/* ================= AUDIO TIMELINE NODES ================= */}
            {audioItems.length > 0 && (
              <div className="relative pl-6 space-y-5 before:content-[''] before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-[2px] before:bg-gradient-to-b before:from-[#FF6B1A] before:via-[#FF6B1A]/45 before:to-white/10">
                {/* Broken Korean Repair Card */}
                <AnimatePresence>
                  {brokenKoreanItems.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/35 space-y-2"
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        <div className="text-xs text-amber-100 leading-relaxed">
                          <strong>구형 MP3 한글 인코딩 깨짐</strong> 감지 (
                          {brokenKoreanItems.length}곡)
                          {brokenKoreanItems[0].audio?.repairedPreview
                            ?.title && (
                            <div className="mt-1 text-[11px] font-mono text-amber-200/80">
                              {brokenKoreanItems[0].audio.title} →{" "}
                              <span className="text-white font-sans font-bold">
                                {
                                  brokenKoreanItems[0].audio.repairedPreview
                                    .title
                                }
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                      <label className="flex items-center gap-2 text-xs font-semibold text-white bg-[#FF6B1A]/25 border border-[#FF6B1A]/40 px-3 py-1.5 rounded-xl cursor-pointer">
                        <input
                          type="checkbox"
                          checked={patch.repairKoreanEncoding}
                          onChange={(e) =>
                            updateField(
                              "repairKoreanEncoding",
                              e.target.checked
                            )
                          }
                          className="accent-[#FF6B1A] cursor-pointer"
                        />
                        UTF-8 표준 한글로 즉시 복구하기
                      </label>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Node 1: Cover Artwork & Track Identity */}
                <div className="relative space-y-3">
                  <span
                    className={`absolute -left-[23px] top-1 w-3.5 h-3.5 rounded-full border-2 transition-all ${
                      activeNode === 1
                        ? "bg-[#FF6B1A] border-white scale-110 shadow-[0_0_12px_#FF6B1A]"
                        : "bg-[#13131A] border-[#FF6B1A]"
                    }`}
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white flex items-center gap-1.5">
                      <span className="text-[#FF6B1A]">01</span> Artwork & Track
                      Identity
                    </span>
                    <span className="text-[10px] font-mono text-zinc-500">
                      {audioItems.length} AUDIO
                    </span>
                  </div>

                  {/* Cover Art Mini Studio Card */}
                  <div
                    className={`p-2.5 rounded-2xl bg-[#191923] border transition-colors ${
                      coverMenuOpen || patch.coverArt.mode !== "keep"
                        ? "border-[#FF6B1A]/45"
                        : "border-white/[0.07]"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveNode(1);
                          setCoverError(null);
                          setCoverMenuOpen((v) => !v);
                        }}
                        title="커버 변경 옵션 열기"
                        className="w-14 h-14 rounded-xl bg-zinc-950 border border-white/10 hover:border-[#FF6B1A]/60 overflow-hidden flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                      >
                        {patch.coverArt.mode === "clear" ? (
                          <span className="text-[10px] text-rose-400 font-semibold">
                            삭제됨
                          </span>
                        ) : patch.coverArt.mode === "setFromPath" ? (
                          <img
                            src={toAssetUrl(patch.coverArt.value)}
                            alt=""
                            className="w-full h-full object-cover"
                          />
                        ) : audioItems[0]?.audio?.coverCachePath ? (
                          <img
                            src={toAssetUrl(audioItems[0].audio.coverCachePath)}
                            alt=""
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Music className="w-5 h-5 text-zinc-600" />
                        )}
                      </button>
                      <div className="flex flex-wrap gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveNode(1);
                            setCoverError(null);
                            setCoverMenuOpen((v) => !v);
                          }}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold text-white flex items-center gap-1 cursor-pointer transition-colors ${
                            coverMenuOpen
                              ? "bg-[#FF6B1A] shadow-studio-orange"
                              : "bg-white/10 hover:bg-[#FF6B1A]"
                          }`}
                        >
                          <ImagePlus className="w-3 h-3" />
                          커버 변경
                          <ChevronDown
                            className={`w-3 h-3 transition-transform duration-200 ${
                              coverMenuOpen ? "rotate-180" : ""
                            }`}
                          />
                        </button>
                        {audioItems.length === 1 &&
                          audioItems[0].audio?.hasCoverArt && (
                            <button
                              type="button"
                              onClick={handleExtractCover}
                              className="px-2.5 py-1 rounded-full bg-white/[0.07] hover:bg-white/15 text-[11px] text-zinc-200 flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3 h-3 text-[#FF6B1A]" />
                              추출
                            </button>
                          )}
                        {patch.coverArt.mode !== "keep" && (
                          <button
                            type="button"
                            onClick={() => {
                              updateField("coverArt", { mode: "keep" });
                              setCoverError(null);
                            }}
                            className="px-2.5 py-1 rounded-full bg-white/[0.07] hover:bg-white/15 text-[11px] text-zinc-200 flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            복원
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            updateField("coverArt", { mode: "clear" });
                            setCoverMenuOpen(false);
                            setCoverError(null);
                          }}
                          className="px-2.5 py-1 rounded-full bg-white/[0.05] hover:bg-rose-500/20 text-[11px] text-zinc-400 hover:text-rose-300 flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          삭제
                        </button>
                      </div>
                    </div>

                    <AnimatePresence initial={false}>
                      {coverMenuOpen && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.18 }}
                          className="overflow-hidden"
                        >
                          <div className="mt-2.5 pt-2.5 border-t border-white/[0.07] space-y-2.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                                커버 이미지 불러오기
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setCoverMenuOpen(false);
                                  setCoverError(null);
                                }}
                                title="닫기"
                                className="w-5 h-5 rounded-full hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>

                            {/* Option 1 & Option 2: Local File & Clipboard Paste */}
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                disabled={coverLoadingMode !== null}
                                onClick={handlePickCoverFile}
                                className="px-2.5 py-2 rounded-xl bg-[#0D0D12] hover:bg-white/[0.08] border border-white/[0.08] hover:border-[#FF6B1A]/60 text-[11px] font-semibold text-zinc-100 flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                <FolderOpen className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0" />
                                <span>로컬 파일</span>
                              </button>

                              <button
                                type="button"
                                disabled={coverLoadingMode !== null}
                                onClick={handlePasteCoverFromClipboard}
                                className="px-2.5 py-2 rounded-xl bg-[#0D0D12] hover:bg-white/[0.08] border border-white/[0.08] hover:border-[#FF6B1A]/60 text-[11px] font-semibold text-zinc-100 flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {coverLoadingMode === "clipboard" ? (
                                  <Loader2 className="w-3.5 h-3.5 text-[#FF6B1A] animate-spin shrink-0" />
                                ) : (
                                  <ClipboardPaste className="w-3.5 h-3.5 text-[#FF6B1A] shrink-0" />
                                )}
                                <span>클립보드 붙여넣기</span>
                              </button>
                            </div>

                            {/* Option 3: Fetch from Image URL */}
                            <div className="space-y-1">
                              <label className="text-[10px] font-medium text-zinc-400 flex items-center gap-1">
                                <Link2 className="w-3 h-3 text-[#FF6B1A]" />
                                이미지 URL에서 가져오기
                              </label>
                              <div className="flex items-center gap-1.5">
                                <input
                                  ref={urlInputRef}
                                  type="url"
                                  value={coverUrlInput}
                                  disabled={coverLoadingMode !== null}
                                  onFocus={() => setActiveNode(1)}
                                  onChange={(e) => {
                                    setCoverUrlInput(e.target.value);
                                    if (coverError) setCoverError(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      void handleFetchCoverFromUrl();
                                    } else if (e.key === "Escape") {
                                      setCoverMenuOpen(false);
                                      setCoverError(null);
                                    }
                                  }}
                                  placeholder="https://... 이미지 주소 입력"
                                  className="flex-1 min-w-0 h-8 px-2.5 rounded-xl bg-[#0D0D12] border border-white/[0.08] focus:border-[#FF6B1A] text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none transition-colors disabled:opacity-50"
                                />
                                <button
                                  type="button"
                                  disabled={
                                    coverLoadingMode !== null ||
                                    !coverUrlInput.trim()
                                  }
                                  onClick={handleFetchCoverFromUrl}
                                  className="h-8 px-3 rounded-xl bg-[#FF6B1A] hover:bg-[#FF7D36] disabled:bg-white/[0.07] disabled:text-zinc-500 text-[11px] font-bold text-white flex items-center justify-center gap-1 shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
                                >
                                  {coverLoadingMode === "url" ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    "가져오기"
                                  )}
                                </button>
                              </div>
                            </div>

                            {coverError && (
                              <div className="px-2.5 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-200 leading-snug">
                                {coverError}
                              </div>
                            )}

                            <p className="text-[10px] text-zinc-500 leading-relaxed">
                              이미지 복사 후 <kbd className="px-1 py-0.5 rounded bg-white/[0.08] text-zinc-300 font-mono text-[9px]">Ctrl+V</kbd> 로 바로 붙여넣거나, 이미지 주소(URL)를 입력해 가져올 수 있습니다.
                            </p>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {renderTextField(
                    "제목 (Title)",
                    "title",
                    (i) => i.audio?.title,
                    audioItems,
                    1
                  )}
                  {renderTextField(
                    "아티스트 (Artist)",
                    "artist",
                    (i) => i.audio?.artist,
                    audioItems,
                    1
                  )}
                  {renderTextField(
                    "앨범 (Album)",
                    "album",
                    (i) => i.audio?.album,
                    audioItems,
                    1
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    {renderTextField(
                      "앨범 아티스트",
                      "albumArtist",
                      (i) => i.audio?.albumArtist,
                      audioItems,
                      1
                    )}
                    {renderTextField(
                      "제작자 / 작곡가",
                      "composer",
                      (i) => i.audio?.composer,
                      audioItems,
                      1
                    )}
                  </div>
                </div>

                {/* Node 2: Numbering, Genre & Lyrics */}
                <div className="relative space-y-3">
                  <span
                    className={`absolute -left-[23px] top-1 w-3.5 h-3.5 rounded-full border-2 transition-all ${
                      activeNode === 2
                        ? "bg-[#FF6B1A] border-white scale-110 shadow-[0_0_12px_#FF6B1A]"
                        : "bg-[#13131A] border-[#FF6B1A]/70"
                    }`}
                  />
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <span className="text-[#FF6B1A]">02</span> Release & Lyrics
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {renderNumberField(
                      "트랙",
                      "trackNumber",
                      (i) => i.audio?.trackNumber,
                      audioItems,
                      2
                    )}
                    {renderNumberField(
                      "전체 트랙",
                      "trackTotal",
                      (i) => i.audio?.trackTotal,
                      audioItems,
                      2
                    )}
                    {renderNumberField(
                      "디스크",
                      "discNumber",
                      (i) => i.audio?.discNumber,
                      audioItems,
                      2
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {renderNumberField(
                      "연도",
                      "year",
                      (i) => i.audio?.year,
                      audioItems,
                      2
                    )}
                    {renderTextField(
                      "장르",
                      "genre",
                      (i) => i.audio?.genre,
                      audioItems,
                      2
                    )}
                  </div>

                  {renderTextField(
                    "코멘트",
                    "comment",
                    (i) => i.audio?.comment,
                    audioItems,
                    2
                  )}
                  {renderTextField(
                    "가사 (Lyrics)",
                    "lyrics",
                    (i) => i.audio?.lyrics,
                    audioItems,
                    2,
                    "곡 가사를 입력하세요...",
                    true
                  )}
                </div>
              </div>
            )}

            {/* ================= VISUAL (IMAGE / VIDEO) TIMELINE NODES ================= */}
            {visualItems.length > 0 && (
              <div className="relative pl-6 space-y-5 before:content-[''] before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-[2px] before:bg-gradient-to-b before:from-[#FF6B1A] before:via-[#FF6B1A]/45 before:to-white/10">
                {/* Node 1: Capture Date & Camera Gear */}
                <div className="relative space-y-3">
                  <span
                    className={`absolute -left-[23px] top-1 w-3.5 h-3.5 rounded-full border-2 transition-all ${
                      activeNode === 3
                        ? "bg-[#FF6B1A] border-white scale-110 shadow-[0_0_12px_#FF6B1A]"
                        : "bg-[#13131A] border-[#FF6B1A]"
                    }`}
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white flex items-center gap-1.5">
                      <span className="text-[#FF6B1A]">01</span> EXIF Capture &
                      Device
                    </span>
                    <span className="text-[10px] font-mono text-zinc-500">
                      {visualItems.length} MEDIA
                    </span>
                  </div>

                  {/* Shooting Date + Non-intrusive Filename Date Suggestion Chip */}
                  <div className="space-y-1.5">
                    {renderTextField(
                      "촬영일시 (DateTimeOriginal)",
                      "dateTaken",
                      (i) => i.visual?.dateTaken,
                      visualItems,
                      3,
                      "YYYY-MM-DD HH:MM:SS"
                    )}

                    {visualItems.length === 1 &&
                      dateSuggestionItems.length === 1 &&
                      patch.dateTaken.mode === "keep" && (
                        <motion.div
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#FF6B1A]/15 border border-[#FF6B1A]/40 text-[11px] text-orange-100"
                        >
                          <span className="truncate">
                            💡 파일명 날짜:{" "}
                            <strong className="font-mono">
                              {
                                dateSuggestionItems[0].visual
                                  ?.suggestedDateFromFilename
                              }
                            </strong>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateField("dateTaken", {
                                mode: "set",
                                value:
                                  dateSuggestionItems[0].visual!
                                    .suggestedDateFromFilename!,
                              })
                            }
                            className="px-2.5 py-0.5 rounded-full bg-[#FF6B1A] hover:bg-[#FF7D36] text-white font-bold shrink-0 cursor-pointer"
                          >
                            제안 적용
                          </button>
                        </motion.div>
                      )}

                    {visualItems.length > 1 &&
                      dateSuggestionItems.length > 0 && (
                        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#FF6B1A]/15 border border-[#FF6B1A]/40 text-[11px] text-orange-100">
                          <span>
                            💡 누락 파일 중{" "}
                            <strong>{dateSuggestionItems.length}개</strong> 날짜
                            감지됨
                          </span>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() =>
                              onApplyIndividualDateSuggestions(
                                dateSuggestionItems
                              )
                            }
                            className="px-2.5 py-0.5 rounded-full bg-[#FF6B1A] text-white font-bold shrink-0 cursor-pointer"
                          >
                            각각 제안 반영
                          </button>
                        </div>
                      )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {renderTextField(
                      "제조사 (Make)",
                      "make",
                      (i) => i.visual?.make,
                      visualItems,
                      3,
                      "Canon, Apple..."
                    )}
                    {renderTextField(
                      "기종 (Model)",
                      "model",
                      (i) => i.visual?.model,
                      visualItems,
                      3,
                      "EOS R5, iPhone..."
                    )}
                  </div>

                  {renderTextField(
                    "렌즈 모델 (Lens)",
                    "lensModel",
                    (i) => i.visual?.lensModel,
                    visualItems,
                    3
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    {renderTextField(
                      "작성자 (Artist)",
                      "visualArtist",
                      (i) => i.visual?.artist,
                      visualItems,
                      3
                    )}
                    {renderTextField(
                      "저작권 (Copyright)",
                      "copyright",
                      (i) => i.visual?.copyright,
                      visualItems,
                      3
                    )}
                  </div>

                  {renderTextField(
                    "설명 / 메모",
                    "description",
                    (i) => i.visual?.description,
                    visualItems,
                    3,
                    "촬영 메모 입력...",
                    true
                  )}
                </div>

                {/* Node 2: GPS Location Studio Map & Privacy Shield */}
                <div
                  className="relative space-y-3"
                  onClick={() => setActiveNode(4)}
                >
                  <span
                    className={`absolute -left-[23px] top-1 w-3.5 h-3.5 rounded-full border-2 transition-all ${
                      activeNode === 4
                        ? "bg-[#FF6B1A] border-white scale-110 shadow-[0_0_12px_#FF6B1A]"
                        : "bg-[#13131A] border-[#FF6B1A]/70"
                    }`}
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white flex items-center gap-1.5">
                      <span className="text-[#FF6B1A]">02</span> Geo Location &
                      Privacy
                    </span>
                    {(effectiveLat !== undefined ||
                      effectiveLng !== undefined) && (
                      <button
                        type="button"
                        onClick={() => {
                          updateField("gpsLat", { mode: "clear" });
                          updateField("gpsLng", { mode: "clear" });
                          updateField("gpsAlt", { mode: "clear" });
                        }}
                        className="text-[10px] text-zinc-400 hover:text-[#FF6B1A] flex items-center gap-0.5 cursor-pointer"
                      >
                        <Eraser className="w-3 h-3" /> 좌표 초기화
                      </button>
                    )}
                  </div>

                  <GpsMiniMap
                    lat={effectiveLat}
                    lng={effectiveLng}
                    isMixed={sharedLat.isMixed || sharedLng.isMixed}
                    onSelectCoords={(nLat, nLng) => {
                      setActiveNode(4);
                      updateField("stripGps", false);
                      updateField("gpsLat", { mode: "set", value: nLat });
                      updateField("gpsLng", { mode: "set", value: nLng });
                    }}
                  />

                  <div className="grid grid-cols-3 gap-2">
                    {renderNumberField(
                      "위도 (Lat)",
                      "gpsLat",
                      (i) => i.visual?.gpsLat,
                      visualItems,
                      4,
                      "0.000001"
                    )}
                    {renderNumberField(
                      "경도 (Lng)",
                      "gpsLng",
                      (i) => i.visual?.gpsLng,
                      visualItems,
                      4,
                      "0.000001"
                    )}
                    {renderNumberField(
                      "고도 (m)",
                      "gpsAlt",
                      (i) => i.visual?.gpsAlt,
                      visualItems,
                      4,
                      "0.1"
                    )}
                  </div>

                  {/* Privacy Cleaners (Goal Card Style from Reference!) */}
                  <div className="p-3 rounded-2xl bg-[#181822] border border-white/[0.07] space-y-2">
                    <div className="text-[11px] font-bold text-zinc-300">
                      Privacy Shield (개인정보 클리닝)
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => updateField("stripGps", !patch.stripGps)}
                        className={`py-2 px-2.5 rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                          patch.stripGps
                            ? "bg-[#FF6B1A] border-[#FF6B1A] text-white shadow-studio-orange"
                            : "bg-[#0D0D12] border-white/10 text-zinc-300 hover:border-white/25"
                        }`}
                      >
                        <MapPinOff className="w-3.5 h-3.5" />
                        {patch.stripGps ? "GPS 삭제 예약됨" : "GPS만 삭제"}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          updateField(
                            "stripAllMetadata",
                            !patch.stripAllMetadata
                          )
                        }
                        className={`py-2 px-2.5 rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                          patch.stripAllMetadata
                            ? "bg-rose-600 border-rose-500 text-white shadow-lg"
                            : "bg-[#0D0D12] border-white/10 text-zinc-300 hover:border-white/25"
                        }`}
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        {patch.stripAllMetadata
                          ? "전체 삭제 예약됨"
                          : "전체 EXIF 삭제"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
