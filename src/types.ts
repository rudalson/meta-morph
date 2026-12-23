export type MediaKind = "audio" | "image" | "video";

export interface DirNode {
  name: string;
  path: string;
  hasChildren: boolean;
  category?: "quick" | "drive" | "folder";
}

export interface AudioKoreanRepairPreview {
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  composer?: string;
  genre?: string;
  comment?: string;
  lyrics?: string;
}

export interface AudioMetadata {
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  composer?: string;
  trackNumber?: number;
  trackTotal?: number;
  discNumber?: number;
  year?: number;
  genre?: string;
  comment?: string;
  lyrics?: string;
  hasCoverArt: boolean;
  coverMime?: string;
  coverCachePath?: string;
  durationSecs?: number;
  bitrateKbps?: number;
  sampleRateHz?: number;
  channels?: number;
  hasBrokenKorean: boolean;
  repairedPreview?: AudioKoreanRepairPreview;
}

export interface ExifVisualMetadata {
  dateTaken?: string;
  suggestedDateFromFilename?: string;
  make?: string;
  model?: string;
  lensModel?: string;
  artist?: string;
  copyright?: string;
  description?: string;
  gpsLat?: number;
  gpsLng?: number;
  gpsAlt?: number;
  width?: number;
  height?: number;
  orientation?: number;
  iso?: number;
  fNumber?: string;
  exposureTime?: string;
  focalLength?: string;
  durationSecs?: number;
  videoCodec?: string;
  frameRate?: string;
}

export interface MediaItem {
  path: string;
  fileName: string;
  extension: string;
  kind: MediaKind;
  sizeBytes: number;
  modifiedMs: number;
  thumbnailPath?: string;
  audio?: AudioMetadata;
  visual?: ExifVisualMetadata;
}

export type FieldPatch<T> =
  | { mode: "keep" }
  | { mode: "set"; value: T }
  | { mode: "clear" };

export type CoverArtPatch =
  | { mode: "keep" }
  | { mode: "setFromPath"; value: string }
  | { mode: "clear" };

export interface MetadataPatch {
  // Audio fields
  title: FieldPatch<string>;
  artist: FieldPatch<string>;
  album: FieldPatch<string>;
  albumArtist: FieldPatch<string>;
  composer: FieldPatch<string>;
  trackNumber: FieldPatch<number>;
  trackTotal: FieldPatch<number>;
  discNumber: FieldPatch<number>;
  year: FieldPatch<number>;
  genre: FieldPatch<string>;
  comment: FieldPatch<string>;
  lyrics: FieldPatch<string>;
  coverArt: CoverArtPatch;
  repairKoreanEncoding: boolean;

  // Image & Video EXIF/container fields
  dateTaken: FieldPatch<string>;
  make: FieldPatch<string>;
  model: FieldPatch<string>;
  lensModel: FieldPatch<string>;
  visualArtist: FieldPatch<string>;
  copyright: FieldPatch<string>;
  description: FieldPatch<string>;
  gpsLat: FieldPatch<number>;
  gpsLng: FieldPatch<number>;
  gpsAlt: FieldPatch<number>;

  // Privacy cleaners
  stripGps: boolean;
  stripAllMetadata: boolean;
}

export interface ScanResult {
  directory: string;
  recursive: boolean;
  items: MediaItem[];
  elapsedMs: number;
  ffmpegAvailable: boolean;
}

export interface BatchSaveResult {
  updatedItems: MediaItem[];
  successCount: number;
  errors: { path: string; message: string }[];
  canUndo: boolean;
  undoLabel?: string;
}

export interface PatternPreviewItem {
  path: string;
  oldName: string;
  newName?: string;
  extractedFields?: Record<string, string>;
  conflict: boolean;
  changed: boolean;
}

export interface UndoStateInfo {
  canUndo: boolean;
  label?: string;
  itemCount?: number;
}

export interface PipelineProgressEvent {
  step: number;
  totalSteps: number;
  stage: "download" | "normalize" | "metadata" | "cover" | "done" | string;
  message: string;
}

export interface YoutubeOneClickResult {
  item: MediaItem;
  artist: string;
  title: string;
  coverSource?: string;
  normalized: boolean;
}
