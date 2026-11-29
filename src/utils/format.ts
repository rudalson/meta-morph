import type { FieldPatch, MediaItem, MetadataPatch } from "../types";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatDuration(secs?: number): string {
  if (secs === undefined || secs === null || !Number.isFinite(secs) || secs <= 0) {
    return "";
  }
  const total = Math.round(secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatDateMs(ms: number): string {
  if (!ms) return "-";
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export interface SharedValue<T> {
  isMixed: boolean;
  value: T | undefined;
}

export function getSharedValue<T>(
  items: MediaItem[],
  getter: (item: MediaItem) => T | undefined
): SharedValue<T> {
  if (items.length === 0) {
    return { isMixed: false, value: undefined };
  }
  const first = getter(items[0]);
  for (let i = 1; i < items.length; i++) {
    const cur = getter(items[i]);
    if (cur !== first) {
      return { isMixed: true, value: undefined };
    }
  }
  return { isMixed: false, value: first };
}

export function createEmptyPatch(): MetadataPatch {
  const keep = <T,>(): FieldPatch<T> => ({ mode: "keep" });
  return {
    title: keep(),
    artist: keep(),
    album: keep(),
    albumArtist: keep(),
    composer: keep(),
    trackNumber: keep(),
    trackTotal: keep(),
    discNumber: keep(),
    year: keep(),
    genre: keep(),
    comment: keep(),
    lyrics: keep(),
    coverArt: { mode: "keep" },
    repairKoreanEncoding: false,

    dateTaken: keep(),
    make: keep(),
    model: keep(),
    lensModel: keep(),
    visualArtist: keep(),
    copyright: keep(),
    description: keep(),
    gpsLat: keep(),
    gpsLng: keep(),
    gpsAlt: keep(),

    stripGps: false,
    stripAllMetadata: false,
  };
}

export function countDirtyChanges(patch: MetadataPatch): number {
  let count = 0;
  const fieldKeys: (keyof MetadataPatch)[] = [
    "title",
    "artist",
    "album",
    "albumArtist",
    "composer",
    "trackNumber",
    "trackTotal",
    "discNumber",
    "year",
    "genre",
    "comment",
    "lyrics",
    "dateTaken",
    "make",
    "model",
    "lensModel",
    "visualArtist",
    "copyright",
    "description",
    "gpsLat",
    "gpsLng",
    "gpsAlt",
  ];

  for (const k of fieldKeys) {
    const v = patch[k] as FieldPatch<unknown>;
    if (v && v.mode !== "keep") count++;
  }
  if (patch.coverArt.mode !== "keep") count++;
  if (patch.repairKoreanEncoding) count++;
  if (patch.stripGps) count++;
  if (patch.stripAllMetadata) count++;
  return count;
}
