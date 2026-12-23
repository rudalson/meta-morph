use crate::audio_meta::write_audio_metadata;
use crate::cache::CacheManager;
use crate::image_meta::write_image_metadata;
use crate::models::{
    BatchError, BatchSaveResult, FieldPatch, MediaItem, MediaKind, MetadataPatch,
    PatternPreviewItem,
};
use crate::scanner::inspect_single_media_file;
use crate::undo::{FileMetaSnapshot, UndoEntry, UndoManager};
use crate::utils::{normalize_date_str, sanitize_filename_component};
use crate::video_meta::write_video_metadata;
use chrono::{Duration, NaiveDateTime};
use rayon::prelude::*;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

pub fn apply_metadata_patch(
    paths: &[String],
    patch: &MetadataPatch,
    preserve_mtime: bool,
    cache: &CacheManager,
    undo: &UndoManager,
) -> BatchSaveResult {
    // 1. Capture pre-edit snapshots in parallel for Ctrl+Z Undo
    let snapshots: Vec<FileMetaSnapshot> = paths
        .par_iter()
        .filter_map(|p| UndoManager::capture_snapshot(Path::new(p), cache))
        .collect();

    // 2. Apply metadata edits in parallel
    let results: Vec<Result<MediaItem, BatchError>> = paths
        .par_iter()
        .map(|p_str| {
            let path = Path::new(p_str);
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let Some(kind) = MediaKind::from_extension(&ext) else {
                return Err(BatchError {
                    path: p_str.clone(),
                    message: "지원하지 않는 파일 확장자".to_string(),
                });
            };

            let res = match kind {
                MediaKind::Audio => write_audio_metadata(path, patch, preserve_mtime, None),
                MediaKind::Image => write_image_metadata(path, patch, preserve_mtime),
                MediaKind::Video => write_video_metadata(path, patch, preserve_mtime),
            };

            match res {
                Ok(()) => inspect_single_media_file(path, cache).map_err(|e| BatchError {
                    path: p_str.clone(),
                    message: e,
                }),
                Err(e) => Err(BatchError {
                    path: p_str.clone(),
                    message: e,
                }),
            }
        })
        .collect();

    let mut updated_items = Vec::new();
    let mut errors = Vec::new();

    for r in results {
        match r {
            Ok(item) => updated_items.push(item),
            Err(err) => errors.push(err),
        }
    }

    if !updated_items.is_empty() {
        cache.upsert_many(&updated_items);
        if !snapshots.is_empty() {
            undo.push(UndoEntry::MetadataEdit {
                label: format!("메타데이터 편집 ({}개 파일)", updated_items.len()),
                preserve_mtime,
                snapshots,
            });
        }
    }

    let info = undo.state_info();
    BatchSaveResult {
        success_count: updated_items.len(),
        updated_items,
        errors,
        can_undo: info.can_undo,
        undo_label: info.label,
    }
}

pub fn batch_auto_track_numbers(
    ordered_paths: &[String],
    start_at: u32,
    set_total: bool,
    disc_number: Option<u32>,
    preserve_mtime: bool,
    cache: &CacheManager,
    undo: &UndoManager,
) -> BatchSaveResult {
    let audio_paths: Vec<String> = ordered_paths
        .iter()
        .filter(|p| {
            Path::new(p)
                .extension()
                .and_then(|e| e.to_str())
                .and_then(MediaKind::from_extension)
                == Some(MediaKind::Audio)
        })
        .cloned()
        .collect();

    let total = audio_paths.len() as u32;
    let snapshots: Vec<FileMetaSnapshot> = audio_paths
        .par_iter()
        .filter_map(|p| UndoManager::capture_snapshot(Path::new(p), cache))
        .collect();

    let indexed: Vec<(usize, String)> = audio_paths.into_iter().enumerate().collect();
    let results: Vec<Result<MediaItem, BatchError>> = indexed
        .into_par_iter()
        .map(|(idx, p_str)| {
            let mut patch = MetadataPatch::default();
            patch.track_number = FieldPatch::Set(start_at + idx as u32);
            if set_total {
                patch.track_total = FieldPatch::Set(start_at + total - 1);
            }
            if let Some(disc) = disc_number {
                patch.disc_number = FieldPatch::Set(disc);
            }
            let path = Path::new(&p_str);
            write_audio_metadata(path, &patch, preserve_mtime, None)
                .and_then(|_| inspect_single_media_file(path, cache))
                .map_err(|e| BatchError {
                    path: p_str,
                    message: e,
                })
        })
        .collect();

    let mut updated_items = Vec::new();
    let mut errors = Vec::new();
    for r in results {
        match r {
            Ok(i) => updated_items.push(i),
            Err(e) => errors.push(e),
        }
    }

    if !updated_items.is_empty() {
        cache.upsert_many(&updated_items);
        undo.push(UndoEntry::MetadataEdit {
            label: format!("트랙 번호 자동 부여 ({}곡)", updated_items.len()),
            preserve_mtime,
            snapshots,
        });
    }

    let info = undo.state_info();
    BatchSaveResult {
        success_count: updated_items.len(),
        updated_items,
        errors,
        can_undo: info.can_undo,
        undo_label: info.label,
    }
}

pub fn batch_shift_dates(
    paths: &[String],
    offset_minutes: i64,
    preserve_mtime: bool,
    cache: &CacheManager,
    undo: &UndoManager,
) -> BatchSaveResult {
    let snapshots: Vec<FileMetaSnapshot> = paths
        .par_iter()
        .filter_map(|p| UndoManager::capture_snapshot(Path::new(p), cache))
        .collect();

    let results: Vec<Result<MediaItem, BatchError>> = snapshots
        .par_iter()
        .map(|snap| {
            if snap.kind == MediaKind::Audio {
                return Err(BatchError {
                    path: snap.item.path.clone(),
                    message: "오디오 파일은 촬영일시 시차 보정 대상이 아닙니다.".to_string(),
                });
            }

            let cur_dt_str = snap
                .item
                .visual
                .as_ref()
                .and_then(|v| v.date_taken.as_deref())
                .and_then(normalize_date_str)
                .ok_or_else(|| BatchError {
                    path: snap.item.path.clone(),
                    message: "기존 촬영일시(DateTimeOriginal)가 없어 시차 보정을 건너뛰었습니다."
                        .to_string(),
                })?;

            let parsed = NaiveDateTime::parse_from_str(&cur_dt_str, "%Y-%m-%d %H:%M:%S")
                .map_err(|e| BatchError {
                    path: snap.item.path.clone(),
                    message: format!("날짜 파싱 실패: {}", e),
                })?;

            let shifted = parsed + Duration::minutes(offset_minutes);
            let mut patch = MetadataPatch::default();
            patch.date_taken = FieldPatch::Set(shifted.format("%Y-%m-%d %H:%M:%S").to_string());

            let write_res = match snap.kind {
                MediaKind::Image => write_image_metadata(&snap.path, &patch, preserve_mtime),
                MediaKind::Video => write_video_metadata(&snap.path, &patch, preserve_mtime),
                MediaKind::Audio => unreachable!(),
            };

            write_res
                .and_then(|_| inspect_single_media_file(&snap.path, cache))
                .map_err(|e| BatchError {
                    path: snap.item.path.clone(),
                    message: e,
                })
        })
        .collect();

    let mut updated_items = Vec::new();
    let mut errors = Vec::new();
    for r in results {
        match r {
            Ok(i) => updated_items.push(i),
            Err(e) => errors.push(e),
        }
    }

    if !updated_items.is_empty() {
        cache.upsert_many(&updated_items);
        undo.push(UndoEntry::MetadataEdit {
            label: format!("촬영일시 시차 보정 ({}개 파일)", updated_items.len()),
            preserve_mtime,
            snapshots,
        });
    }

    let info = undo.state_info();
    BatchSaveResult {
        success_count: updated_items.len(),
        updated_items,
        errors,
        can_undo: info.can_undo,
        undo_label: info.label,
    }
}

pub fn preview_meta_to_filename(
    items: &[MediaItem],
    pattern: &str,
) -> Vec<PatternPreviewItem> {
    let mut seen_targets = HashSet::new();
    let mut previews = Vec::with_capacity(items.len());

    for (idx, item) in items.iter().enumerate() {
        let rendered_stem = render_filename_pattern(pattern, item, idx + 1);
        let clean_stem = sanitize_filename_component(&rendered_stem);
        let new_name = if clean_stem.is_empty() {
            item.file_name.clone()
        } else {
            format!("{}.{}", clean_stem, item.extension)
        };

        let parent = Path::new(&item.path)
            .parent()
            .unwrap_or_else(|| Path::new(""));
        let candidate_path = parent.join(&new_name);
        let cand_key = candidate_path.to_string_lossy().to_lowercase();

        let changed = !new_name.eq_ignore_ascii_case(&item.file_name);
        let disk_conflict = changed && candidate_path.exists();
        let batch_conflict = !seen_targets.insert(cand_key);

        previews.push(PatternPreviewItem {
            path: item.path.clone(),
            old_name: item.file_name.clone(),
            new_name: Some(new_name),
            extracted_fields: None,
            conflict: disk_conflict || batch_conflict,
            changed,
        });
    }

    previews
}

pub fn apply_meta_to_filename(
    items: &[MediaItem],
    pattern: &str,
    cache: &CacheManager,
    undo: &UndoManager,
) -> BatchSaveResult {
    let previews = preview_meta_to_filename(items, pattern);
    let mut updated_items = Vec::new();
    let mut errors = Vec::new();
    let mut renames_for_undo: Vec<(PathBuf, PathBuf)> = Vec::new();

    for prev in previews {
        if !prev.changed {
            continue;
        }
        if prev.conflict {
            errors.push(BatchError {
                path: prev.path,
                message: "동일한 이름의 파일이 이미 존재하여 건너뛰었습니다.".to_string(),
            });
            continue;
        }
        let Some(new_name) = prev.new_name else {
            continue;
        };
        let old_path = PathBuf::from(&prev.path);
        let Some(parent) = old_path.parent() else {
            continue;
        };
        let new_path = parent.join(&new_name);

        match fs::rename(&old_path, &new_path) {
            Ok(()) => {
                cache.remove_path(&prev.path);
                renames_for_undo.push((new_path.clone(), old_path));
                if let Ok(new_item) = inspect_single_media_file(&new_path, cache) {
                    updated_items.push(new_item);
                }
            }
            Err(e) => errors.push(BatchError {
                path: prev.path,
                message: format!("파일명 변경 실패: {}", e),
            }),
        }
    }

    if !updated_items.is_empty() {
        cache.upsert_many(&updated_items);
        undo.push(UndoEntry::FileRename {
            label: format!("패턴 파일명 변경 ({}개 파일)", renames_for_undo.len()),
            renames: renames_for_undo,
        });
    }

    let info = undo.state_info();
    BatchSaveResult {
        success_count: updated_items.len(),
        updated_items,
        errors,
        can_undo: info.can_undo,
        undo_label: info.label,
    }
}

fn render_filename_pattern(pattern: &str, item: &MediaItem, seq: usize) -> String {
    let stem = Path::new(&item.file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&item.file_name);

    let title = item
        .audio
        .as_ref()
        .and_then(|a| a.title.as_deref())
        .unwrap_or(stem);
    let artist = item
        .audio
        .as_ref()
        .and_then(|a| a.artist.as_deref())
        .or_else(|| item.visual.as_ref().and_then(|v| v.artist.as_deref()))
        .unwrap_or("Unknown");
    let album = item
        .audio
        .as_ref()
        .and_then(|a| a.album.as_deref())
        .unwrap_or("UnknownAlbum");
    let album_artist = item
        .audio
        .as_ref()
        .and_then(|a| a.album_artist.as_deref())
        .unwrap_or(artist);
    let composer = item
        .audio
        .as_ref()
        .and_then(|a| a.composer.as_deref())
        .unwrap_or("");
    let track = item
        .audio
        .as_ref()
        .and_then(|a| a.track_number)
        .map(|t| format!("{:02}", t))
        .unwrap_or_else(|| format!("{:02}", seq));
    let year = item
        .audio
        .as_ref()
        .and_then(|a| a.year)
        .map(|y| y.to_string())
        .or_else(|| {
            item.visual
                .as_ref()
                .and_then(|v| v.date_taken.as_ref())
                .and_then(|d| d.get(0..4).map(|s| s.to_string()))
        })
        .unwrap_or_default();
    let genre = item
        .audio
        .as_ref()
        .and_then(|a| a.genre.as_deref())
        .unwrap_or("");
    let date_compact = item
        .visual
        .as_ref()
        .and_then(|v| v.date_taken.as_deref())
        .map(|d| d.replace(['-', ':'], "").replace(' ', "_"))
        .unwrap_or_else(|| "NoDate".to_string());
    let make = item
        .visual
        .as_ref()
        .and_then(|v| v.make.as_deref())
        .unwrap_or("");
    let model = item
        .visual
        .as_ref()
        .and_then(|v| v.model.as_deref())
        .unwrap_or("Camera");

    pattern
        .replace("{title}", title)
        .replace("{artist}", artist)
        .replace("{album}", album)
        .replace("{albumArtist}", album_artist)
        .replace("{composer}", composer)
        .replace("{track}", &track)
        .replace("{year}", &year)
        .replace("{genre}", genre)
        .replace("{date}", &date_compact)
        .replace("{make}", make)
        .replace("{model}", model)
        .replace("{seq}", &format!("{:03}", seq))
        .replace("{filename}", stem)
}

fn compile_filename_extractor(pattern: &str) -> Result<Regex, String> {
    let mut regex_str = String::from("^");
    let mut rest = pattern;

    while let Some(open_idx) = rest.find('{') {
        regex_str.push_str(&regex::escape(&rest[..open_idx]));
        let after_open = &rest[open_idx + 1..];
        let close_idx = after_open
            .find('}')
            .ok_or_else(|| "패턴의 중괄호 '{}'가 닫히지 않았습니다.".to_string())?;
        let token = &after_open[..close_idx];
        let group_pat = match token {
            "track" | "year" | "disc" => format!(r"(?P<{}>\d+)", token),
            "title" | "artist" | "album" | "albumArtist" | "composer" | "genre" | "make"
            | "model" | "date" => format!(r"(?P<{}>.+?)", token),
            "ignore" => r".+?".to_string(),
            other => return Err(format!("지원하지 않는 추출 토큰입니다: {{{}}}", other)),
        };
        regex_str.push_str(&group_pat);
        rest = &after_open[close_idx + 1..];
    }

    regex_str.push_str(&regex::escape(rest));
    regex_str.push('$');

    Regex::new(&regex_str).map_err(|e| format!("패턴 정규식 생성 실패: {}", e))
}

pub fn preview_filename_to_meta(
    items: &[MediaItem],
    pattern: &str,
) -> Result<Vec<PatternPreviewItem>, String> {
    let re = compile_filename_extractor(pattern)?;
    let group_names: Vec<String> = re
        .capture_names()
        .flatten()
        .map(|s| s.to_string())
        .collect();

    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let stem = Path::new(&item.file_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&item.file_name);

        if let Some(caps) = re.captures(stem) {
            let mut map = HashMap::new();
            for g in &group_names {
                if let Some(m) = caps.name(g) {
                    let val = m.as_str().trim().to_string();
                    if !val.is_empty() {
                        map.insert(g.clone(), val);
                    }
                }
            }
            let changed = !map.is_empty();
            out.push(PatternPreviewItem {
                path: item.path.clone(),
                old_name: item.file_name.clone(),
                new_name: None,
                extracted_fields: Some(map),
                conflict: false,
                changed,
            });
        } else {
            out.push(PatternPreviewItem {
                path: item.path.clone(),
                old_name: item.file_name.clone(),
                new_name: None,
                extracted_fields: None,
                conflict: false,
                changed: false,
            });
        }
    }

    Ok(out)
}

pub fn apply_filename_to_meta(
    items: &[MediaItem],
    pattern: &str,
    preserve_mtime: bool,
    cache: &CacheManager,
    undo: &UndoManager,
) -> Result<BatchSaveResult, String> {
    let previews = preview_filename_to_meta(items, pattern)?;
    let matched: Vec<PatternPreviewItem> = previews.into_iter().filter(|p| p.changed).collect();

    let snapshots: Vec<FileMetaSnapshot> = matched
        .par_iter()
        .filter_map(|p| UndoManager::capture_snapshot(Path::new(&p.path), cache))
        .collect();

    let results: Vec<Result<MediaItem, BatchError>> = matched
        .into_par_iter()
        .map(|prev| {
            let fields = prev.extracted_fields.unwrap_or_default();
            let mut patch = MetadataPatch::default();

            if let Some(v) = fields.get("title") {
                patch.title = FieldPatch::Set(v.clone());
            }
            if let Some(v) = fields.get("artist") {
                patch.artist = FieldPatch::Set(v.clone());
                patch.visual_artist = FieldPatch::Set(v.clone());
            }
            if let Some(v) = fields.get("album") {
                patch.album = FieldPatch::Set(v.clone());
            }
            if let Some(v) = fields.get("albumArtist") {
                patch.album_artist = FieldPatch::Set(v.clone());
            }
            if let Some(v) = fields.get("composer") {
                patch.composer = FieldPatch::Set(v.clone());
            }
            if let Some(v) = fields.get("genre") {
                patch.genre = FieldPatch::Set(v.clone());
            }
            if let Some(v) = fields.get("track").and_then(|s| s.parse::<u32>().ok()) {
                patch.track_number = FieldPatch::Set(v);
            }
            if let Some(v) = fields.get("disc").and_then(|s| s.parse::<u32>().ok()) {
                patch.disc_number = FieldPatch::Set(v);
            }
            if let Some(v) = fields.get("year").and_then(|s| s.parse::<u32>().ok()) {
                patch.year = FieldPatch::Set(v);
            }
            if let Some(v) = fields.get("make") {
                patch.make = FieldPatch::Set(v.clone());
            }
            if let Some(v) = fields.get("model") {
                patch.model = FieldPatch::Set(v.clone());
            }
            if let Some(v) = fields.get("date").and_then(|d| normalize_date_str(d)) {
                patch.date_taken = FieldPatch::Set(v);
            }

            let path = Path::new(&prev.path);
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let kind = MediaKind::from_extension(&ext).ok_or_else(|| BatchError {
                path: prev.path.clone(),
                message: "지원하지 않는 확장자".to_string(),
            })?;

            let res = match kind {
                MediaKind::Audio => write_audio_metadata(path, &patch, preserve_mtime, None),
                MediaKind::Image => write_image_metadata(path, &patch, preserve_mtime),
                MediaKind::Video => write_video_metadata(path, &patch, preserve_mtime),
            };

            res.and_then(|_| inspect_single_media_file(path, cache))
                .map_err(|e| BatchError {
                    path: prev.path,
                    message: e,
                })
        })
        .collect();

    let mut updated_items = Vec::new();
    let mut errors = Vec::new();
    for r in results {
        match r {
            Ok(i) => updated_items.push(i),
            Err(e) => errors.push(e),
        }
    }

    if !updated_items.is_empty() {
        cache.upsert_many(&updated_items);
        undo.push(UndoEntry::MetadataEdit {
            label: format!("파일명에서 메타 추출 ({}개 파일)", updated_items.len()),
            preserve_mtime,
            snapshots,
        });
    }

    let info = undo.state_info();
    Ok(BatchSaveResult {
        success_count: updated_items.len(),
        updated_items,
        errors,
        can_undo: info.can_undo,
        undo_label: info.label,
    })
}

pub fn move_file_cross_volume(src: &Path, dest: &Path) -> Result<(), String> {
    if fs::rename(src, dest).is_ok() {
        return Ok(());
    }

    let orig_meta = fs::metadata(src).map_err(|e| format!("원본 파일 정보 조회 실패: {}", e))?;
    let orig_atime = orig_meta.accessed().ok();
    let orig_mtime = orig_meta.modified().ok();

    fs::copy(src, dest).map_err(|e| format!("파일 복사 실패: {}", e))?;

    if let Ok(f) = fs::File::options().write(true).open(dest) {
        let mut times = fs::FileTimes::new();
        if let Some(at) = orig_atime {
            times = times.set_accessed(at);
        }
        if let Some(mt) = orig_mtime {
            times = times.set_modified(mt);
        }
        let _ = f.set_times(times);
    }

    if let Err(e) = fs::remove_file(src) {
        let _ = fs::remove_file(dest);
        return Err(format!("원본 파일 삭제 실패 (파일이 사용 중일 수 있습니다): {}", e));
    }

    Ok(())
}

pub fn move_files_to_directory(
    paths: &[String],
    target_dir: &str,
    cache: &CacheManager,
    undo: &UndoManager,
) -> Result<BatchSaveResult, String> {
    let target_path = Path::new(target_dir);
    if !target_path.exists() || !target_path.is_dir() {
        return Err(format!("대상 폴더가 존재하지 않습니다: {}", target_dir));
    }

    let target_norm = target_path
        .canonicalize()
        .unwrap_or_else(|_| target_path.to_path_buf())
        .to_string_lossy()
        .trim_end_matches(['\\', '/'])
        .to_lowercase();

    let mut updated_items = Vec::new();
    let mut errors = Vec::new();
    let mut renames_for_undo: Vec<(PathBuf, PathBuf)> = Vec::new();

    for p_str in paths {
        let old_path = PathBuf::from(p_str);
        if !old_path.is_file() {
            errors.push(BatchError {
                path: p_str.clone(),
                message: "파일이 존재하지 않거나 일반 파일이 아닙니다.".to_string(),
            });
            continue;
        }

        let Some(file_name) = old_path.file_name() else {
            errors.push(BatchError {
                path: p_str.clone(),
                message: "파일명을 확인할 수 없습니다.".to_string(),
            });
            continue;
        };

        if let Some(parent) = old_path.parent() {
            let parent_norm = parent
                .canonicalize()
                .unwrap_or_else(|_| parent.to_path_buf())
                .to_string_lossy()
                .trim_end_matches(['\\', '/'])
                .to_lowercase();
            if parent_norm == target_norm {
                errors.push(BatchError {
                    path: p_str.clone(),
                    message: "이미 해당 폴더에 있는 파일입니다.".to_string(),
                });
                continue;
            }
        }

        let dest_path = target_path.join(file_name);
        if dest_path.exists() {
            errors.push(BatchError {
                path: p_str.clone(),
                message: "대상 폴더에 동일한 이름의 파일이 이미 존재합니다.".to_string(),
            });
            continue;
        }

        match move_file_cross_volume(&old_path, &dest_path) {
            Ok(()) => {
                cache.remove_path(p_str);
                renames_for_undo.push((dest_path.clone(), old_path));
                match inspect_single_media_file(&dest_path, cache) {
                    Ok(item) => updated_items.push(item),
                    Err(e) => errors.push(BatchError {
                        path: p_str.clone(),
                        message: format!("이동 후 메타 확인 실패: {}", e),
                    }),
                }
            }
            Err(e) => errors.push(BatchError {
                path: p_str.clone(),
                message: e,
            }),
        }
    }

    if !updated_items.is_empty() {
        cache.upsert_many(&updated_items);
    }
    if !renames_for_undo.is_empty() {
        undo.push(UndoEntry::FileRename {
            label: format!("파일 이동 ({}개)", renames_for_undo.len()),
            renames: renames_for_undo,
        });
    }

    let info = undo.state_info();
    Ok(BatchSaveResult {
        success_count: updated_items.len(),
        updated_items,
        errors,
        can_undo: info.can_undo,
        undo_label: info.label,
    })
}
