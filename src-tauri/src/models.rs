use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaKind {
    Audio,
    Image,
    Video,
}

impl MediaKind {
    pub fn from_extension(ext: &str) -> Option<Self> {
        match ext.to_ascii_lowercase().as_str() {
            "mp3" | "flac" | "m4a" | "wav" | "ogg" => Some(MediaKind::Audio),
            "jpg" | "jpeg" | "png" | "webp" | "tiff" | "tif" => Some(MediaKind::Image),
            "mp4" | "mov" | "mkv" => Some(MediaKind::Video),
            _ => None,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            MediaKind::Audio => "audio",
            MediaKind::Image => "image",
            MediaKind::Video => "video",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirNode {
    pub name: String,
    pub path: String,
    pub has_children: bool,
    pub category: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioKoreanRepairPreview {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub composer: Option<String>,
    pub genre: Option<String>,
    pub comment: Option<String>,
    pub lyrics: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioMetadata {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub composer: Option<String>,
    pub track_number: Option<u32>,
    pub track_total: Option<u32>,
    pub disc_number: Option<u32>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub comment: Option<String>,
    pub lyrics: Option<String>,
    pub has_cover_art: bool,
    pub cover_mime: Option<String>,
    pub cover_cache_path: Option<String>,
    pub duration_secs: Option<f64>,
    pub bitrate_kbps: Option<u32>,
    pub sample_rate_hz: Option<u32>,
    pub channels: Option<u8>,
    pub has_broken_korean: bool,
    pub repaired_preview: Option<AudioKoreanRepairPreview>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExifVisualMetadata {
    pub date_taken: Option<String>,
    pub suggested_date_from_filename: Option<String>,
    pub make: Option<String>,
    pub model: Option<String>,
    pub lens_model: Option<String>,
    pub artist: Option<String>,
    pub copyright: Option<String>,
    pub description: Option<String>,
    pub gps_lat: Option<f64>,
    pub gps_lng: Option<f64>,
    pub gps_alt: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub orientation: Option<u16>,
    pub iso: Option<u32>,
    pub f_number: Option<String>,
    pub exposure_time: Option<String>,
    pub focal_length: Option<String>,
    pub duration_secs: Option<f64>,
    pub video_codec: Option<String>,
    pub frame_rate: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    pub path: String,
    pub file_name: String,
    pub extension: String,
    pub kind: MediaKind,
    pub size_bytes: u64,
    pub modified_ms: i64,
    pub thumbnail_path: Option<String>,
    pub audio: Option<AudioMetadata>,
    pub visual: Option<ExifVisualMetadata>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "mode", content = "value", rename_all = "camelCase")]
pub enum FieldPatch<T> {
    Keep,
    Set(T),
    Clear,
}

impl<T> Default for FieldPatch<T> {
    fn default() -> Self {
        FieldPatch::Keep
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "mode", content = "value", rename_all = "camelCase")]
pub enum CoverArtPatch {
    Keep,
    SetFromPath(String),
    Clear,
}

impl Default for CoverArtPatch {
    fn default() -> Self {
        CoverArtPatch::Keep
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataPatch {
    #[serde(default)]
    pub title: FieldPatch<String>,
    #[serde(default)]
    pub artist: FieldPatch<String>,
    #[serde(default)]
    pub album: FieldPatch<String>,
    #[serde(default)]
    pub album_artist: FieldPatch<String>,
    #[serde(default)]
    pub composer: FieldPatch<String>,
    #[serde(default)]
    pub track_number: FieldPatch<u32>,
    #[serde(default)]
    pub track_total: FieldPatch<u32>,
    #[serde(default)]
    pub disc_number: FieldPatch<u32>,
    #[serde(default)]
    pub year: FieldPatch<u32>,
    #[serde(default)]
    pub genre: FieldPatch<String>,
    #[serde(default)]
    pub comment: FieldPatch<String>,
    #[serde(default)]
    pub lyrics: FieldPatch<String>,
    #[serde(default)]
    pub cover_art: CoverArtPatch,
    #[serde(default)]
    pub repair_korean_encoding: bool,

    #[serde(default)]
    pub date_taken: FieldPatch<String>,
    #[serde(default)]
    pub make: FieldPatch<String>,
    #[serde(default)]
    pub model: FieldPatch<String>,
    #[serde(default)]
    pub lens_model: FieldPatch<String>,
    #[serde(default)]
    pub visual_artist: FieldPatch<String>,
    #[serde(default)]
    pub copyright: FieldPatch<String>,
    #[serde(default)]
    pub description: FieldPatch<String>,
    #[serde(default)]
    pub gps_lat: FieldPatch<f64>,
    #[serde(default)]
    pub gps_lng: FieldPatch<f64>,
    #[serde(default)]
    pub gps_alt: FieldPatch<f64>,

    #[serde(default)]
    pub strip_gps: bool,
    #[serde(default)]
    pub strip_all_metadata: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub directory: String,
    pub recursive: bool,
    pub items: Vec<MediaItem>,
    pub elapsed_ms: u64,
    pub ffmpeg_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchError {
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchSaveResult {
    pub updated_items: Vec<MediaItem>,
    pub success_count: usize,
    pub errors: Vec<BatchError>,
    pub can_undo: bool,
    pub undo_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatternPreviewItem {
    pub path: String,
    pub old_name: String,
    pub new_name: Option<String>,
    pub extracted_fields: Option<HashMap<String, String>>,
    pub conflict: bool,
    pub changed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoStateInfo {
    pub can_undo: bool,
    pub label: Option<String>,
    pub item_count: Option<usize>,
}
