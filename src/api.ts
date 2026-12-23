import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  BatchSaveResult,
  DirNode,
  MediaItem,
  MetadataPatch,
  PatternPreviewItem,
  PipelineProgressEvent,
  ScanResult,
  UndoStateInfo,
  YoutubeOneClickResult,
} from "./types";

export function toAssetUrl(filePath?: string | null): string {
  if (!filePath) return "";
  try {
    return convertFileSrc(filePath);
  } catch {
    return filePath;
  }
}

export const api = {
  getRootLocations: () => invoke<DirNode[]>("get_root_locations"),

  getSubdirectories: (dirPath: string) =>
    invoke<DirNode[]>("get_subdirectories", { dirPath }),

  scanDirectory: (dirPath: string, recursive: boolean) =>
    invoke<ScanResult>("scan_directory_cmd", { dirPath, recursive }),

  scanDroppedPaths: (paths: string[], recursive: boolean) =>
    invoke<ScanResult>("scan_dropped_paths_cmd", { paths, recursive }),

  saveMetadata: (
    paths: string[],
    patch: MetadataPatch,
    preserveMtime: boolean
  ) =>
    invoke<BatchSaveResult>("save_metadata_cmd", {
      paths,
      patch,
      preserveMtime,
    }),

  autoTrackNumbers: (
    orderedPaths: string[],
    startAt: number,
    setTotal: boolean,
    discNumber: number | null,
    preserveMtime: boolean
  ) =>
    invoke<BatchSaveResult>("auto_track_numbers_cmd", {
      orderedPaths,
      startAt,
      setTotal,
      discNumber,
      preserveMtime,
    }),

  shiftDates: (
    paths: string[],
    offsetMinutes: number,
    preserveMtime: boolean
  ) =>
    invoke<BatchSaveResult>("shift_dates_cmd", {
      paths,
      offsetMinutes,
      preserveMtime,
    }),

  previewPattern: (
    mode: "metaToFilename" | "filenameToMeta",
    items: MediaItem[],
    pattern: string
  ) =>
    invoke<PatternPreviewItem[]>("preview_pattern_cmd", {
      mode,
      items,
      pattern,
    }),

  applyPattern: (
    mode: "metaToFilename" | "filenameToMeta",
    items: MediaItem[],
    pattern: string,
    preserveMtime: boolean
  ) =>
    invoke<BatchSaveResult>("apply_pattern_cmd", {
      mode,
      items,
      pattern,
      preserveMtime,
    }),

  moveFiles: (paths: string[], targetDir: string) =>
    invoke<BatchSaveResult>("move_files_cmd", { paths, targetDir }),

  getUndoState: () => invoke<UndoStateInfo>("get_undo_state_cmd"),

  undoLast: () => invoke<BatchSaveResult>("undo_last_cmd"),

  extractCoverArt: (audioPath: string, destPath: string) =>
    invoke<void>("extract_cover_art_cmd", { audioPath, destPath }),

  stageCoverFromUrl: (url: string) =>
    invoke<string>("stage_cover_from_url_cmd", { url }),

  stageCoverFromClipboard: () =>
    invoke<string>("stage_cover_from_clipboard_cmd"),

  stageCoverFromBase64: (data: string) =>
    invoke<string>("stage_cover_from_base64_cmd", { data }),

  revealInExplorer: (path: string) =>
    invoke<void>("reveal_in_explorer_cmd", { path }),

  clearCache: () => invoke<void>("clear_cache_cmd"),

  readClipboardText: () => invoke<string | null>("read_clipboard_text_cmd"),

  youtubeOneClick: (url: string, targetDir: string) =>
    invoke<YoutubeOneClickResult>("youtube_one_click_cmd", { url, targetDir }),

  youtubeDownloadOnly: (url: string, targetDir: string) =>
    invoke<MediaItem>("youtube_download_only_cmd", { url, targetDir }),

  normalizeAudio: (paths: string[], preserveMtime: boolean) =>
    invoke<BatchSaveResult>("normalize_audio_cmd", { paths, preserveMtime }),

  autoPopulateArtistTitle: (paths: string[], preserveMtime: boolean) =>
    invoke<BatchSaveResult>("auto_populate_artist_title_cmd", {
      paths,
      preserveMtime,
    }),

  autoFetchGoogleCover: (paths: string[], preserveMtime: boolean) =>
    invoke<BatchSaveResult>("auto_fetch_google_cover_cmd", {
      paths,
      preserveMtime,
    }),

  onPipelineProgress: (callback: (ev: PipelineProgressEvent) => void) =>
    listen<PipelineProgressEvent>("youtube-pipeline-progress", (ev) =>
      callback(ev.payload)
    ),

  pickDirectory: async (): Promise<string | null> => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "미디어 폴더 선택",
    });
    return typeof selected === "string" ? selected : null;
  },

  pickImageFile: async (): Promise<string | null> => {
    const selected = await open({
      directory: false,
      multiple: false,
      title: "앨범 커버 이미지 선택",
      filters: [
        {
          name: "Images",
          extensions: ["jpg", "jpeg", "png", "webp", "bmp"],
        },
      ],
    });
    return typeof selected === "string" ? selected : null;
  },

  pickSaveCoverDestination: async (defaultName: string): Promise<string | null> => {
    const dest = await save({
      title: "앨범 커버 이미지 저장",
      defaultPath: defaultName,
      filters: [
        { name: "JPEG Image", extensions: ["jpg", "jpeg"] },
        { name: "PNG Image", extensions: ["png"] },
      ],
    });
    return typeof dest === "string" ? dest : null;
  },

  onDirectoryChanged: (callback: (dir: string) => void) =>
    listen<string>("directory-changed", (ev) => callback(ev.payload)),

  onFileDrop: async (
    onDropPaths: (paths: string[]) => void,
    onHoverChange?: (hovering: boolean) => void
  ) => {
    try {
      return await getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type === "over" || event.payload.type === "enter") {
          onHoverChange?.(true);
        } else if (event.payload.type === "leave") {
          onHoverChange?.(false);
        } else if (event.payload.type === "drop") {
          onHoverChange?.(false);
          if (event.payload.paths?.length) {
            onDropPaths(event.payload.paths);
          }
        }
      });
    } catch {
      return () => {};
    }
  },
};
