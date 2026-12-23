use crate::audio_meta::{read_raw_cover_snapshot, write_audio_metadata, RawCoverSnapshot};
use crate::cache::CacheManager;
use crate::image_meta::write_image_metadata;
use crate::models::{
    BatchError, BatchSaveResult, FieldPatch, MediaItem, MediaKind, MetadataPatch, UndoStateInfo,
};
use crate::scanner::inspect_single_media_file;
use crate::video_meta::write_video_metadata;
use parking_lot::Mutex;
use rayon::prelude::*;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct FileMetaSnapshot {
    pub path: PathBuf,
    pub kind: MediaKind,
    pub item: MediaItem,
    pub raw_cover: Option<RawCoverSnapshot>,
}

#[derive(Debug, Clone)]
pub enum UndoEntry {
    MetadataEdit {
        label: String,
        preserve_mtime: bool,
        snapshots: Vec<FileMetaSnapshot>,
    },
    FileRename {
        label: String,
        // Pairs of (current_new_path, original_old_path)
        renames: Vec<(PathBuf, PathBuf)>,
    },
}

impl UndoEntry {
    pub fn label(&self) -> &str {
        match self {
            UndoEntry::MetadataEdit { label, .. } => label,
            UndoEntry::FileRename { label, .. } => label,
        }
    }

    pub fn count(&self) -> usize {
        match self {
            UndoEntry::MetadataEdit { snapshots, .. } => snapshots.len(),
            UndoEntry::FileRename { renames, .. } => renames.len(),
        }
    }
}

pub struct UndoManager {
    stack: Mutex<Vec<UndoEntry>>,
}

impl UndoManager {
    pub fn new() -> Self {
        Self {
            stack: Mutex::new(Vec::new()),
        }
    }

    pub fn push(&self, entry: UndoEntry) {
        let mut stack = self.stack.lock();
        if stack.len() >= 30 {
            stack.remove(0);
        }
        stack.push(entry);
    }

    pub fn state_info(&self) -> UndoStateInfo {
        let stack = self.stack.lock();
        if let Some(top) = stack.last() {
            UndoStateInfo {
                can_undo: true,
                label: Some(top.label().to_string()),
                item_count: Some(top.count()),
            }
        } else {
            UndoStateInfo {
                can_undo: false,
                label: None,
                item_count: None,
            }
        }
    }

    pub fn capture_snapshot(path: &Path, cache: &CacheManager) -> Option<FileMetaSnapshot> {
        let item = inspect_single_media_file(path, cache).ok()?;
        let raw_cover = if item.kind == MediaKind::Audio {
            read_raw_cover_snapshot(path)
        } else {
            None
        };
        Some(FileMetaSnapshot {
            path: path.to_path_buf(),
            kind: item.kind,
            item,
            raw_cover,
        })
    }

    pub fn undo_last(&self, cache: &CacheManager) -> Result<BatchSaveResult, String> {
        let entry = {
            let mut stack = self.stack.lock();
            stack
                .pop()
                .ok_or_else(|| "되돌릴 이전 작업 내역이 없습니다.".to_string())?
        };

        let mut updated_items = Vec::new();
        let mut errors = Vec::new();

        match entry {
            UndoEntry::MetadataEdit {
                preserve_mtime,
                snapshots,
                ..
            } => {
                let results: Vec<Result<MediaItem, BatchError>> = snapshots
                    .into_par_iter()
                    .map(|snap| {
                        let patch = snapshot_to_restore_patch(&snap.item);
                        let write_res = match snap.kind {
                            MediaKind::Audio => write_audio_metadata(
                                &snap.path,
                                &patch,
                                preserve_mtime,
                                Some(snap.raw_cover),
                            ),
                            MediaKind::Image => {
                                write_image_metadata(&snap.path, &patch, preserve_mtime)
                            }
                            MediaKind::Video => {
                                write_video_metadata(&snap.path, &patch, preserve_mtime)
                            }
                        };

                        match write_res {
                            Ok(()) => inspect_single_media_file(&snap.path, cache).map_err(|e| {
                                BatchError {
                                    path: snap.path.to_string_lossy().into_owned(),
                                    message: e,
                                }
                            }),
                            Err(e) => Err(BatchError {
                                path: snap.path.to_string_lossy().into_owned(),
                                message: e,
                            }),
                        }
                    })
                    .collect();

                for res in results {
                    match res {
                        Ok(item) => updated_items.push(item),
                        Err(err) => errors.push(err),
                    }
                }
                cache.upsert_many(&updated_items);
            }
            UndoEntry::FileRename { renames, .. } => {
                for (cur_path, orig_path) in renames.into_iter().rev() {
                    if cur_path.exists() {
                        match crate::batch::move_file_cross_volume(&cur_path, &orig_path) {
                            Ok(()) => {
                                cache.remove_path(&cur_path.to_string_lossy());
                                if let Ok(item) = inspect_single_media_file(&orig_path, cache) {
                                    updated_items.push(item);
                                }
                            }
                            Err(e) => errors.push(BatchError {
                                path: cur_path.to_string_lossy().into_owned(),
                                message: format!("파일 복원 실패: {}", e),
                            }),
                        }
                    }
                }
                cache.upsert_many(&updated_items);
            }
        }

        let info = self.state_info();
        Ok(BatchSaveResult {
            success_count: updated_items.len(),
            updated_items,
            errors,
            can_undo: info.can_undo,
            undo_label: info.label,
        })
    }
}

fn opt_to_patch<T: Clone>(opt: &Option<T>) -> FieldPatch<T> {
    match opt {
        Some(v) => FieldPatch::Set(v.clone()),
        None => FieldPatch::Clear,
    }
}

fn snapshot_to_restore_patch(item: &MediaItem) -> MetadataPatch {
    let mut patch = MetadataPatch::default();
    if let Some(a) = &item.audio {
        patch.title = opt_to_patch(&a.title);
        patch.artist = opt_to_patch(&a.artist);
        patch.album = opt_to_patch(&a.album);
        patch.album_artist = opt_to_patch(&a.album_artist);
        patch.composer = opt_to_patch(&a.composer);
        patch.track_number = opt_to_patch(&a.track_number);
        patch.track_total = opt_to_patch(&a.track_total);
        patch.disc_number = opt_to_patch(&a.disc_number);
        patch.year = opt_to_patch(&a.year);
        patch.genre = opt_to_patch(&a.genre);
        patch.comment = opt_to_patch(&a.comment);
        patch.lyrics = opt_to_patch(&a.lyrics);
    }
    if let Some(v) = &item.visual {
        patch.date_taken = opt_to_patch(&v.date_taken);
        patch.make = opt_to_patch(&v.make);
        patch.model = opt_to_patch(&v.model);
        patch.lens_model = opt_to_patch(&v.lens_model);
        patch.visual_artist = opt_to_patch(&v.artist);
        patch.copyright = opt_to_patch(&v.copyright);
        patch.description = opt_to_patch(&v.description);
        patch.gps_lat = opt_to_patch(&v.gps_lat);
        patch.gps_lng = opt_to_patch(&v.gps_lng);
        patch.gps_alt = opt_to_patch(&v.gps_alt);
    }
    patch
}
