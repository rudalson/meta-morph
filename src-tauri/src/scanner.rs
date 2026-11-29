use crate::audio_meta::read_audio_item;
use crate::cache::CacheManager;
use crate::image_meta::read_image_item;
use crate::models::{DirNode, MediaItem, MediaKind, ScanResult};
use crate::utils::is_ffmpeg_available;
use crate::video_meta::read_video_item;
use rayon::prelude::*;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};
use walkdir::WalkDir;

pub fn list_root_locations() -> Vec<DirNode> {
    let mut nodes = Vec::new();

    let quick_dirs: Vec<(&str, Option<PathBuf>)> = vec![
        ("바탕화면", dirs::desktop_dir()),
        ("사진", dirs::picture_dir()),
        ("음악", dirs::audio_dir()),
        ("동영상", dirs::video_dir()),
        ("다운로드", dirs::download_dir()),
        ("문서", dirs::document_dir()),
    ];

    for (label, opt_path) in quick_dirs {
        if let Some(p) = opt_path {
            if p.exists() && p.is_dir() {
                nodes.push(DirNode {
                    name: label.to_string(),
                    path: p.to_string_lossy().into_owned(),
                    has_children: dir_has_subfolders(&p),
                    category: Some("quick".to_string()),
                });
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        for letter in b'A'..=b'Z' {
            let drive = format!("{}:\\", letter as char);
            let p = Path::new(&drive);
            if p.exists() {
                nodes.push(DirNode {
                    name: format!("로컬 디스크 ({}:)", letter as char),
                    path: drive,
                    has_children: true,
                    category: Some("drive".to_string()),
                });
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Some(home) = dirs::home_dir() {
            nodes.push(DirNode {
                name: "Home".to_string(),
                path: home.to_string_lossy().into_owned(),
                has_children: true,
                category: Some("drive".to_string()),
            });
        }
    }

    nodes
}

pub fn list_subdirectories(dir_path: &str) -> Result<Vec<DirNode>, String> {
    let entries = fs::read_dir(dir_path).map_err(|e| format!("폴더 열기 실패: {}", e))?;
    let mut dirs = Vec::new();

    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.')
            || name.starts_with('$')
            || name.eq_ignore_ascii_case("System Volume Information")
            || name.eq_ignore_ascii_case("node_modules")
        {
            continue;
        }
        let p = entry.path();
        dirs.push(DirNode {
            name,
            path: p.to_string_lossy().into_owned(),
            has_children: dir_has_subfolders(&p),
            category: Some("folder".to_string()),
        });
    }

    dirs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(dirs)
}

fn dir_has_subfolders(path: &Path) -> bool {
    let Ok(entries) = fs::read_dir(path) else {
        return false;
    };
    for entry in entries.flatten().take(40) {
        if let Ok(ft) = entry.file_type() {
            if ft.is_dir() {
                let name = entry.file_name();
                let s = name.to_string_lossy();
                if !s.starts_with('.') && !s.starts_with('$') {
                    return true;
                }
            }
        }
    }
    false
}

struct RawFileCandidate {
    path: PathBuf,
    path_str: String,
    file_name: String,
    extension: String,
    kind: MediaKind,
    size_bytes: u64,
    modified_ms: i64,
}

pub fn inspect_single_media_file(path: &Path, cache: &CacheManager) -> Result<MediaItem, String> {
    let meta = fs::metadata(path).map_err(|e| format!("파일 접근 실패: {}", e))?;
    if !meta.is_file() {
        return Err("일반 파일이 아닙니다.".to_string());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let kind = MediaKind::from_extension(&ext)
        .ok_or_else(|| format!("지원하지 않는 포맷입니다: .{}", ext))?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    let size_bytes = meta.len();
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    Ok(build_media_item(
        path,
        path.to_string_lossy().into_owned(),
        file_name,
        ext,
        kind,
        size_bytes,
        modified_ms,
        cache,
    ))
}

fn build_media_item(
    path: &Path,
    path_str: String,
    file_name: String,
    extension: String,
    kind: MediaKind,
    size_bytes: u64,
    modified_ms: i64,
    cache: &CacheManager,
) -> MediaItem {
    match kind {
        MediaKind::Audio => {
            let (thumb, audio) = read_audio_item(path, size_bytes, modified_ms, cache);
            MediaItem {
                path: path_str,
                file_name,
                extension,
                kind,
                size_bytes,
                modified_ms,
                thumbnail_path: thumb,
                audio: Some(audio),
                visual: None,
            }
        }
        MediaKind::Image => {
            let (thumb, visual) =
                read_image_item(path, &file_name, size_bytes, modified_ms, cache);
            MediaItem {
                path: path_str,
                file_name,
                extension,
                kind,
                size_bytes,
                modified_ms,
                thumbnail_path: thumb,
                audio: None,
                visual: Some(visual),
            }
        }
        MediaKind::Video => {
            let (thumb, visual) =
                read_video_item(path, &file_name, size_bytes, modified_ms, cache);
            MediaItem {
                path: path_str,
                file_name,
                extension,
                kind,
                size_bytes,
                modified_ms,
                thumbnail_path: thumb,
                audio: None,
                visual: Some(visual),
            }
        }
    }
}

pub fn scan_directory(
    dir_path: &str,
    recursive: bool,
    cache: &CacheManager,
) -> Result<ScanResult, String> {
    let started = Instant::now();
    let root = Path::new(dir_path);
    if !root.exists() || !root.is_dir() {
        return Err(format!("디렉토리가 존재하지 않습니다: {}", dir_path));
    }

    let max_depth = if recursive { usize::MAX } else { 1 };
    let mut candidates = Vec::new();

    for entry in WalkDir::new(root)
        .max_depth(max_depth)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            !name.starts_with('.') && !name.starts_with('$')
        })
        .flatten()
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let p = entry.path();
        let Some(ext_os) = p.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        let ext = ext_os.to_ascii_lowercase();
        let Some(kind) = MediaKind::from_extension(&ext) else {
            continue;
        };
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let size_bytes = meta.len();
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let file_name = entry.file_name().to_string_lossy().into_owned();
        let path_str = p.to_string_lossy().into_owned();

        candidates.push(RawFileCandidate {
            path: p.to_path_buf(),
            path_str,
            file_name,
            extension: ext,
            kind,
            size_bytes,
            modified_ms,
        });
    }

    let cached_map = cache.load_directory_map(dir_path);
    let mut hit_items = Vec::with_capacity(candidates.len());
    let mut misses = Vec::new();

    for cand in candidates {
        if let Some((c_size, c_mtime, item)) = cached_map.get(&cand.path_str) {
            if *c_size == cand.size_bytes && *c_mtime == cand.modified_ms {
                hit_items.push(item.clone());
                continue;
            }
        }
        misses.push(cand);
    }

    let parsed_misses: Vec<MediaItem> = misses
        .into_par_iter()
        .map(|cand| {
            build_media_item(
                &cand.path,
                cand.path_str,
                cand.file_name,
                cand.extension,
                cand.kind,
                cand.size_bytes,
                cand.modified_ms,
                cache,
            )
        })
        .collect();

    if !parsed_misses.is_empty() {
        cache.upsert_many(&parsed_misses);
    }

    hit_items.extend(parsed_misses);
    hit_items.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));

    Ok(ScanResult {
        directory: dir_path.to_string(),
        recursive,
        items: hit_items,
        elapsed_ms: started.elapsed().as_millis() as u64,
        ffmpeg_available: is_ffmpeg_available(),
    })
}

pub fn scan_dropped_paths(
    paths: &[String],
    recursive: bool,
    cache: &CacheManager,
) -> Result<ScanResult, String> {
    if paths.len() == 1 && Path::new(&paths[0]).is_dir() {
        return scan_directory(&paths[0], recursive, cache);
    }

    let started = Instant::now();
    let mut file_paths = Vec::new();

    for raw in paths {
        let p = Path::new(raw);
        if p.is_dir() {
            let max_depth = if recursive { usize::MAX } else { 1 };
            for entry in WalkDir::new(p).max_depth(max_depth).into_iter().flatten() {
                if entry.file_type().is_file() {
                    file_paths.push(entry.path().to_path_buf());
                }
            }
        } else if p.is_file() {
            file_paths.push(p.to_path_buf());
        }
    }

    let items: Vec<MediaItem> = file_paths
        .into_par_iter()
        .filter_map(|p| inspect_single_media_file(&p, cache).ok())
        .collect();

    cache.upsert_many(&items);

    let dir_label = if paths.len() == 1 {
        Path::new(&paths[0])
            .parent()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|| "드롭된 항목".to_string())
    } else {
        format!("드롭된 항목 ({}개 선택)", items.len())
    };

    Ok(ScanResult {
        directory: dir_label,
        recursive,
        items,
        elapsed_ms: started.elapsed().as_millis() as u64,
        ffmpeg_available: is_ffmpeg_available(),
    })
}
