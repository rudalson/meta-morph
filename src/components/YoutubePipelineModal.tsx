import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  Check,
  ClipboardPaste,
  Download,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  Loader2,
  Sparkles,
  Tags,
  Volume2,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  MediaItem,
  PipelineProgressEvent,
  YoutubeOneClickResult,
} from "../types";

export type YoutubeModalMode = "oneClick" | "downloadOnly";

interface YoutubePipelineModalProps {
  open: boolean;
  mode: YoutubeModalMode;
  currentDir: string;
  onClose: () => void;
  onOneClickSuccess: (res: YoutubeOneClickResult) => void;
  onDownloadOnlySuccess: (item: MediaItem) => void;
}

const PIPELINE_STEPS = [
  {
    step: 1,
    key: "download",
    title: "고음질 MP3 다운로드",
    desc: "유튜브 최고 음질 오디오 추출 및 변환",
    icon: Download,
  },
  {
    step: 2,
    key: "normalize",
    title: "음량 Normalize (-14 LUFS)",
    desc: "EBU R128 스트리밍 표준 음량 밸런스 맞춤",
    icon: Volume2,
  },
  {
    step: 3,
    key: "metadata",
    title: "가수 · 제목 자동 입력",
    desc: "스마트 타이틀 파싱 및 UTF-8 ID3v2 기록",
    icon: Tags,
  },
  {
    step: 4,
    key: "cover",
    title: "구글 앨범 커버 삽입",
    desc: "고해상도 정사각형 앨범 아트 다운로드·포함",
    icon: ImageIcon,
  },
];

function looksLikeMediaUrl(text: string): boolean {
  const t = text.trim();
  return (
    t.startsWith("https://youtu.be/") ||
    t.startsWith("http://youtu.be/") ||
    t.includes("youtube.com/") ||
    t.includes("music.youtube.com/")
  );
}

export const YoutubePipelineModal: React.FC<YoutubePipelineModalProps> = ({
  open,
  mode,
  currentDir,
  onClose,
  onOneClickSuccess,
  onDownloadOnlySuccess,
}) => {
  const [url, setUrl] = useState("");
  const [clipboardUrl, setClipboardUrl] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<PipelineProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setProgress(null);

    api
      .readClipboardText()
      .then((txt) => {
        if (txt && looksLikeMediaUrl(txt)) {
          setClipboardUrl(txt);
          setUrl((prev) => (prev.trim() ? prev : txt));
        } else {
          setClipboardUrl(null);
        }
      })
      .catch(() => setClipboardUrl(null));

    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let unlisten: (() => void) | undefined;
    api
      .onPipelineProgress((ev) => {
        setProgress(ev);
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, [open]);

  const handleRun = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const targetUrl = url.trim();
    if (!targetUrl || running) return;
    if (!currentDir || currentDir.startsWith("드롭된")) {
      setError("저장할 로컬 디렉토리를 먼저 좌측 폴더 트리에서 선택해 주세요.");
      return;
    }

    setRunning(true);
    setError(null);
    setProgress({
      step: 1,
      totalSteps: mode === "oneClick" ? 4 : 1,
      stage: "download",
      message: "링크 정보를 확인하고 있습니다...",
    });

    try {
      if (mode === "oneClick") {
        const res = await api.youtubeOneClick(targetUrl, currentDir);
        onOneClickSuccess(res);
        setUrl("");
        onClose();
      } else {
        const item = await api.youtubeDownloadOnly(targetUrl, currentDir);
        onDownloadOnlySuccess(item);
        setUrl("");
        onClose();
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => {
            if (!running) onClose();
          }}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-6"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.93, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            transition={{ type: "spring", stiffness: 390, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-[#14141C] border border-white/15 rounded-[28px] shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="px-6 pt-5 pb-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#FF6B1A] to-[#EA580C] flex items-center justify-center text-white shadow-studio-orange shrink-0">
                  {mode === "oneClick" ? (
                    <Sparkles className="w-5 h-5" />
                  ) : (
                    <Download className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h2 className="text-base font-bold text-white tracking-tight">
                    {mode === "oneClick"
                      ? "원클릭 YouTube → 완성형 MP3"
                      : "링크에서 MP3만 단독 다운로드"}
                  </h2>
                  <p className="text-[11px] text-zinc-400">
                    {mode === "oneClick"
                      ? "다운로드 · 음량 Normalize · 가수/제목 입력 · 구글 앨범 커버까지 한 번에 처리"
                      : "노멀라이즈나 메타 태그 편집 없이 현재 폴더에 순수 MP3만 다운로드"}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={running}
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/15 disabled:opacity-30 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <form onSubmit={handleRun} className="p-6 space-y-4">
              {/* Target Folder Chip */}
              <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-[#0D0D13] border border-white/[0.07] text-xs">
                <span className="text-zinc-400 flex items-center gap-1.5 shrink-0">
                  <FolderOpen className="w-3.5 h-3.5 text-[#FF6B1A]" />
                  저장 디렉토리
                </span>
                <span
                  className="font-mono text-zinc-200 truncate"
                  title={currentDir}
                >
                  {currentDir || "선택된 폴더 없음"}
                </span>
              </div>

              {/* URL Input */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-zinc-300">
                    YouTube 링크 (youtu.be / youtube.com / music.youtube.com)
                  </label>
                  {clipboardUrl && url !== clipboardUrl && !running && (
                    <button
                      type="button"
                      onClick={() => setUrl(clipboardUrl)}
                      className="text-[11px] text-[#FF8A47] hover:text-[#FF6B1A] flex items-center gap-1 font-semibold cursor-pointer"
                    >
                      <ClipboardPaste className="w-3 h-3" />
                      클립보드 링크 붙여넣기
                    </button>
                  )}
                </div>

                <div className="relative">
                  <Link2 className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    ref={inputRef}
                    type="text"
                    disabled={running}
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://youtu.be/XyLJ5I6Y6-A?si=..."
                    className="w-full h-11 pl-10 pr-4 rounded-2xl bg-[#0B0B10] border border-white/10 focus:border-[#FF6B1A] focus:outline-none text-xs font-mono text-white placeholder:text-zinc-600 disabled:opacity-50"
                  />
                </div>
              </div>

              {/* 4-Step Visual Pipeline Tracker (One-Click Mode) */}
              {mode === "oneClick" && (
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  {PIPELINE_STEPS.map((s) => {
                    const Icon = s.icon;
                    const curStep = progress?.step ?? 0;
                    const isDone =
                      progress?.stage === "done" ||
                      (running && curStep > s.step);
                    const isActive = running && curStep === s.step;

                    return (
                      <div
                        key={s.key}
                        className={`p-3 rounded-2xl border transition-all flex items-start gap-2.5 ${
                          isActive
                            ? "bg-[#FF6B1A]/15 border-[#FF6B1A] shadow-studio-orange"
                            : isDone
                            ? "bg-emerald-500/10 border-emerald-500/35"
                            : "bg-[#0F0F15] border-white/[0.06]"
                        }`}
                      >
                        <div
                          className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                            isActive
                              ? "bg-[#FF6B1A] text-white"
                              : isDone
                              ? "bg-emerald-500 text-zinc-950"
                              : "bg-white/[0.06] text-zinc-400"
                          }`}
                        >
                          {isActive ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : isDone ? (
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                          ) : (
                            <Icon className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-zinc-100 truncate">
                            {s.step}. {s.title}
                          </div>
                          <div className="text-[10px] text-zinc-400 leading-snug mt-0.5">
                            {s.desc}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Live Status Banner */}
              {running && progress && (
                <motion.div
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="px-3.5 py-2.5 rounded-2xl bg-[#FF6B1A]/15 border border-[#FF6B1A]/40 text-xs text-orange-100 flex items-center gap-2.5"
                >
                  <Loader2 className="w-4 h-4 animate-spin text-[#FF6B1A] shrink-0" />
                  <span className="truncate font-medium">
                    {progress.message}
                  </span>
                </motion.div>
              )}

              {/* Error Banner */}
              {error && (
                <div className="p-3 rounded-2xl bg-rose-950/45 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{error}</span>
                </div>
              )}

              {/* Footer Buttons */}
              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={running}
                  onClick={onClose}
                  className="h-10 px-5 rounded-full bg-white/[0.07] hover:bg-white/15 disabled:opacity-35 text-xs font-semibold text-zinc-200 cursor-pointer"
                >
                  취소
                </button>

                <motion.button
                  type="submit"
                  whileHover={{ scale: running ? 1 : 1.03 }}
                  whileTap={{ scale: running ? 1 : 0.97 }}
                  disabled={running || !url.trim()}
                  className="h-10 px-6 rounded-full bg-gradient-to-r from-[#FF6B1A] to-[#EA580C] hover:brightness-110 disabled:opacity-40 text-xs font-bold text-white shadow-studio-orange flex items-center gap-2 cursor-pointer"
                >
                  {running ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>처리 중...</span>
                    </>
                  ) : mode === "oneClick" ? (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>한방에 MP3 생성 시작</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      <span>MP3만 다운로드</span>
                    </>
                  )}
                </motion.button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
