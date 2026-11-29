import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowRight,
  Clock,
  FileSpreadsheet,
  Hash,
  Loader2,
  Tags,
  X,
} from "lucide-react";
import { api } from "../api";
import type {
  BatchSaveResult,
  MediaItem,
  PatternPreviewItem,
} from "../types";

interface BatchToolsModalProps {
  open: boolean;
  items: MediaItem[];
  preserveMtime: boolean;
  onClose: () => void;
  onCompleted: (res: BatchSaveResult, message: string) => void;
  onError: (msg: string) => void;
}

type TabId = "metaToFile" | "fileToMeta" | "timeShift" | "autoTrack";

export const BatchToolsModal: React.FC<BatchToolsModalProps> = ({
  open,
  items,
  preserveMtime,
  onClose,
  onCompleted,
  onError,
}) => {
  const [tab, setTab] = useState<TabId>("metaToFile");
  const [busy, setBusy] = useState(false);

  const [renamePattern, setRenamePattern] = useState(
    "{track} - {artist} - {title}"
  );
  const [extractPattern, setExtractPattern] = useState("{artist} - {title}");
  const [previews, setPreviews] = useState<PatternPreviewItem[]>([]);
  const [patternError, setPatternError] = useState<string | null>(null);

  const [shiftDays, setShiftDays] = useState(0);
  const [shiftHours, setShiftHours] = useState(9);
  const [shiftMinutes, setShiftMinutes] = useState(0);

  const [trackStart, setTrackStart] = useState(1);
  const [setTrackTotal, setSetTrackTotal] = useState(true);
  const [discNum, setDiscNum] = useState("");

  useEffect(() => {
    if (!open) return;
    const hasAudio = items.some((i) => i.kind === "audio");
    if (!hasAudio && renamePattern.includes("{track}")) {
      setRenamePattern("{date}_{model}_{seq}");
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (tab !== "metaToFile" && tab !== "fileToMeta") return;

    const mode = tab === "metaToFile" ? "metaToFilename" : "filenameToMeta";
    const pat = tab === "metaToFile" ? renamePattern : extractPattern;
    if (!pat.trim()) {
      setPreviews([]);
      return;
    }

    api
      .previewPattern(mode, items, pat)
      .then((res) => {
        setPreviews(res);
        setPatternError(null);
      })
      .catch((e) => {
        setPreviews([]);
        setPatternError(String(e));
      });
  }, [open, tab, renamePattern, extractPattern, items]);

  const totalShiftMinutes =
    shiftDays * 1440 + shiftHours * 60 + shiftMinutes;

  const handleRunPattern = async () => {
    const mode = tab === "metaToFile" ? "metaToFilename" : "filenameToMeta";
    const pat = tab === "metaToFile" ? renamePattern : extractPattern;
    setBusy(true);
    try {
      const res = await api.applyPattern(mode, items, pat, preserveMtime);
      onCompleted(
        res,
        tab === "metaToFile"
          ? `${res.successCount}개 파일의 이름을 일괄 변경했습니다.`
          : `${res.successCount}개 파일에서 메타데이터를 추출했습니다.`
      );
      onClose();
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRunTimeShift = async () => {
    if (totalShiftMinutes === 0) return;
    setBusy(true);
    try {
      const res = await api.shiftDates(
        items.map((i) => i.path),
        totalShiftMinutes,
        preserveMtime
      );
      onCompleted(
        res,
        `${res.successCount}개 미디어의 촬영일시를 보정했습니다.`
      );
      onClose();
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRunAutoTrack = async () => {
    setBusy(true);
    try {
      const disc = discNum.trim() ? Number(discNum) : null;
      const res = await api.autoTrackNumbers(
        items.map((i) => i.path),
        trackStart,
        setTrackTotal,
        disc,
        preserveMtime
      );
      onCompleted(
        res,
        `${res.successCount}곡에 트랙 번호를 자동 부여했습니다.`
      );
      onClose();
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const audioCount = items.filter((i) => i.kind === "audio").length;
  const visualCount = items.filter((i) => i.kind !== "audio").length;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-6"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.93, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            transition={{ type: "spring", stiffness: 380, damping: 28 }}
            className="w-full max-w-3xl bg-[#14141C] border border-white/15 rounded-[28px] shadow-2xl flex flex-col max-h-[85vh] overflow-hidden"
          >
            {/* Header */}
            <div className="px-6 pt-5 pb-4 border-b border-white/[0.07] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="px-3 py-1 rounded-full bg-[#FF6B1A] text-white text-xs font-bold shadow-studio-orange">
                  {items.length} Selected
                </span>
                <div>
                  <h2 className="text-base font-bold text-white tracking-tight">
                    Studio Batch Power Tools
                  </h2>
                  <p className="text-[11px] text-zinc-400">
                    원자적 일괄 처리 · mtime 보존 · Ctrl+Z 완벽 복원 지원
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/15 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Sliding Pill Tabs */}
            <div className="px-6 py-3 border-b border-white/[0.07] flex flex-wrap gap-2 bg-[#0F0F15]">
              {[
                {
                  id: "metaToFile" as const,
                  label: "메타 → 파일명",
                  icon: FileSpreadsheet,
                },
                {
                  id: "fileToMeta" as const,
                  label: "파일명 → 메타",
                  icon: Tags,
                },
                {
                  id: "timeShift" as const,
                  label: "촬영일 시차 보정",
                  icon: Clock,
                },
                {
                  id: "autoTrack" as const,
                  label: "트랙 자동 순번",
                  icon: Hash,
                },
              ].map((t) => {
                const Icon = t.icon;
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className="relative px-4 py-2 rounded-full text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {active && (
                      <motion.span
                        layoutId="batchModalActivePill"
                        transition={{
                          type: "spring",
                          stiffness: 420,
                          damping: 30,
                        }}
                        className="absolute inset-0 rounded-full bg-white shadow"
                      />
                    )}
                    <Icon
                      className={`relative z-10 w-3.5 h-3.5 ${
                        active ? "text-[#FF6B1A]" : "text-zinc-400"
                      }`}
                    />
                    <span
                      className={`relative z-10 ${
                        active
                          ? "text-zinc-950"
                          : "text-zinc-400 hover:text-zinc-100"
                      }`}
                    >
                      {t.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Tab Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {tab === "metaToFile" && (
                <>
                  <div className="space-y-2.5">
                    <label className="text-xs font-semibold text-zinc-300 block">
                      파일명 생성 패턴 (확장자 자동 유지)
                    </label>
                    <input
                      type="text"
                      value={renamePattern}
                      onChange={(e) => setRenamePattern(e.target.value)}
                      className="w-full h-10 px-4 rounded-2xl bg-[#0B0B10] border border-white/10 focus:border-[#FF6B1A] focus:outline-none text-xs font-mono text-white"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        "{track} - {artist} - {title}",
                        "{artist} - {title}",
                        "{date}_{model}_{seq}",
                        "{date}_{filename}",
                        "{year} - {album} - {track} - {title}",
                      ].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setRenamePattern(preset)}
                          className="px-3 py-1 rounded-full bg-white/[0.06] hover:bg-[#FF6B1A] text-[11px] font-mono text-zinc-200 hover:text-white transition-colors cursor-pointer"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/10 overflow-hidden bg-[#0E0E14]">
                    <div className="grid grid-cols-[1fr_24px_1fr] gap-2 px-4 py-2.5 bg-[#171721] text-[11px] font-bold text-zinc-400 border-b border-white/[0.07]">
                      <div>현재 파일명</div>
                      <div />
                      <div>변경 후 파일명 미리보기</div>
                    </div>
                    <div className="max-h-60 overflow-y-auto divide-y divide-white/[0.05]">
                      {previews.map((p) => (
                        <div
                          key={p.path}
                          className="grid grid-cols-[1fr_24px_1fr] gap-2 items-center px-4 py-2 text-xs"
                        >
                          <span className="truncate text-zinc-400 font-mono">
                            {p.oldName}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-[#FF6B1A]" />
                          <span
                            className={`truncate font-mono font-semibold ${
                              p.conflict
                                ? "text-rose-400"
                                : p.changed
                                ? "text-emerald-300"
                                : "text-zinc-500"
                            }`}
                          >
                            {p.newName}
                            {p.conflict ? " (충돌!)" : ""}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {tab === "fileToMeta" && (
                <>
                  <div className="space-y-2.5">
                    <label className="text-xs font-semibold text-zinc-300 block">
                      파일명 파싱 패턴 (토큰:{" "}
                      {
                        "{track}, {artist}, {title}, {album}, {year}, {make}, {model}, {ignore}"
                      }
                      )
                    </label>
                    <input
                      type="text"
                      value={extractPattern}
                      onChange={(e) => setExtractPattern(e.target.value)}
                      className="w-full h-10 px-4 rounded-2xl bg-[#0B0B10] border border-white/10 focus:border-[#FF6B1A] focus:outline-none text-xs font-mono text-white"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        "{artist} - {title}",
                        "{track} - {artist} - {title}",
                        "{track}. {title}",
                        "{artist} - {album} - {title}",
                      ].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setExtractPattern(preset)}
                          className="px-3 py-1 rounded-full bg-white/[0.06] hover:bg-[#FF6B1A] text-[11px] font-mono text-zinc-200 hover:text-white transition-colors cursor-pointer"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>

                  {patternError && (
                    <div className="p-3 rounded-2xl bg-rose-950/40 border border-rose-500/40 text-xs text-rose-300 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      {patternError}
                    </div>
                  )}

                  <div className="rounded-2xl border border-white/10 overflow-hidden bg-[#0E0E14]">
                    <div className="grid grid-cols-[1fr_1.4fr] gap-2 px-4 py-2.5 bg-[#171721] text-[11px] font-bold text-zinc-400 border-b border-white/[0.07]">
                      <div>파일명</div>
                      <div>추출될 메타데이터 미리보기</div>
                    </div>
                    <div className="max-h-60 overflow-y-auto divide-y divide-white/[0.05]">
                      {previews.map((p) => (
                        <div
                          key={p.path}
                          className="grid grid-cols-[1fr_1.4fr] gap-2 items-center px-4 py-2 text-xs"
                        >
                          <span className="truncate text-zinc-400 font-mono">
                            {p.oldName}
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {p.extractedFields ? (
                              Object.entries(p.extractedFields).map(
                                ([k, v]) => (
                                  <span
                                    key={k}
                                    className="px-2.5 py-0.5 rounded-full bg-[#FF6B1A]/20 border border-[#FF6B1A]/40 text-[11px] text-orange-100"
                                  >
                                    {k}: <strong>{v}</strong>
                                  </span>
                                )
                              )
                            ) : (
                              <span className="text-zinc-600 text-[11px]">
                                패턴 불일치 (건너뜀)
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {tab === "timeShift" && (
                <div className="space-y-4">
                  <div className="text-xs text-zinc-300">
                    선택된 이미지·동영상(<strong>{visualCount}개</strong>)의
                    촬영일시를 일괄 가감합니다.
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    {[
                      {
                        label: "일 (Days, ±)",
                        val: shiftDays,
                        set: setShiftDays,
                      },
                      {
                        label: "시간 (Hours, ±)",
                        val: shiftHours,
                        set: setShiftHours,
                      },
                      {
                        label: "분 (Minutes, ±)",
                        val: shiftMinutes,
                        set: setShiftMinutes,
                      },
                    ].map((inp) => (
                      <div key={inp.label}>
                        <label className="text-[11px] text-zinc-400 block mb-1">
                          {inp.label}
                        </label>
                        <input
                          type="number"
                          value={inp.val}
                          onChange={(e) => inp.set(Number(e.target.value) || 0)}
                          className="w-full h-10 px-3 rounded-2xl bg-[#0B0B10] border border-white/10 focus:border-[#FF6B1A] focus:outline-none text-xs text-white"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {[
                      { label: "+9시간 (UTC → 한국시간)", d: 0, h: 9, m: 0 },
                      { label: "-9시간", d: 0, h: -9, m: 0 },
                      { label: "+1시간", d: 0, h: 1, m: 0 },
                      { label: "-1시간", d: 0, h: -1, m: 0 },
                      { label: "+1일", d: 1, h: 0, m: 0 },
                      { label: "-1일", d: -1, h: 0, m: 0 },
                    ].map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setShiftDays(p.d);
                          setShiftHours(p.h);
                          setShiftMinutes(p.m);
                        }}
                        className="px-3.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-[#FF6B1A] text-xs text-zinc-200 hover:text-white transition-colors cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <div className="p-3.5 rounded-2xl bg-[#0E0E14] border border-white/10 text-xs text-zinc-300">
                    총 보정 시간:{" "}
                    <strong className="text-[#FF8A47] font-mono">
                      {totalShiftMinutes >= 0
                        ? `+${totalShiftMinutes}`
                        : totalShiftMinutes}
                      분
                    </strong>
                  </div>
                </div>
              )}

              {tab === "autoTrack" && (
                <div className="space-y-4">
                  <div className="text-xs text-zinc-300">
                    현재 정렬된 순서대로 선택된 오디오(
                    <strong>{audioCount}곡</strong>)에 트랙 번호를 자동
                    부여합니다.
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] text-zinc-400 block mb-1">
                        시작 번호
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={trackStart}
                        onChange={(e) =>
                          setTrackStart(
                            Math.max(1, Number(e.target.value) || 1)
                          )
                        }
                        className="w-full h-10 px-3 rounded-2xl bg-[#0B0B10] border border-white/10 focus:border-[#FF6B1A] focus:outline-none text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-zinc-400 block mb-1">
                        디스크 번호 (선택사항)
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={discNum}
                        onChange={(e) => setDiscNum(e.target.value)}
                        placeholder="유지"
                        className="w-full h-10 px-3 rounded-2xl bg-[#0B0B10] border border-white/10 focus:border-[#FF6B1A] focus:outline-none text-xs text-white"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={setTrackTotal}
                      onChange={(e) => setSetTrackTotal(e.target.checked)}
                      className="accent-[#FF6B1A]"
                    />
                    전체 트랙 수(Track Total = {audioCount}) 함께 기록
                  </label>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-white/[0.07] bg-[#0F0F15] flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-5 rounded-full bg-white/[0.07] hover:bg-white/15 text-xs font-semibold text-zinc-200 cursor-pointer"
              >
                취소
              </button>

              {(tab === "metaToFile" || tab === "fileToMeta") && (
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.97 }}
                  disabled={busy || previews.every((p) => !p.changed)}
                  onClick={handleRunPattern}
                  className="h-10 px-6 rounded-full bg-[#FF6B1A] hover:bg-[#FF7D36] disabled:opacity-35 text-xs font-bold text-white shadow-studio-orange flex items-center gap-2 cursor-pointer"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {tab === "metaToFile"
                    ? "파일명 일괄 변경 실행"
                    : "추출 메타 일괄 반영"}
                </motion.button>
              )}

              {tab === "timeShift" && (
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.97 }}
                  disabled={busy || visualCount === 0 || totalShiftMinutes === 0}
                  onClick={handleRunTimeShift}
                  className="h-10 px-6 rounded-full bg-[#FF6B1A] hover:bg-[#FF7D36] disabled:opacity-35 text-xs font-bold text-white shadow-studio-orange flex items-center gap-2 cursor-pointer"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  촬영일시 보정 실행
                </motion.button>
              )}

              {tab === "autoTrack" && (
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.97 }}
                  disabled={busy || audioCount === 0}
                  onClick={handleRunAutoTrack}
                  className="h-10 px-6 rounded-full bg-[#FF6B1A] hover:bg-[#FF7D36] disabled:opacity-35 text-xs font-bold text-white shadow-studio-orange flex items-center gap-2 cursor-pointer"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  트랙 번호 일괄 부여
                </motion.button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
