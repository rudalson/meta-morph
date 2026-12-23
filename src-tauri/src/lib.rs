pub mod audio_meta;
pub mod batch;
pub mod cache;
pub mod image_meta;
pub mod models;
pub mod scanner;
pub mod undo;
pub mod utils;
pub mod video_meta;
pub mod watcher;
pub mod youtube_pipeline;

#[cfg(test)]
mod tests;

use audio_meta::{
    decode_data_image_url, extract_cover_art_to_file, stage_cover_bytes,
    stage_cover_from_clipboard, stage_cover_from_url,
};
use base64::Engine;
use cache::CacheManager;
use models::{
    BatchSaveResult, DirNode, MediaItem, MetadataPatch, PatternPreviewItem, ScanResult,
    UndoStateInfo,
};
use std::path::Path;
use std::sync::Arc;
use tauri::{AppHandle, State};
use undo::UndoManager;
use watcher::DirectoryWatcherState;
use youtube_pipeline::YoutubeOneClickResult;

pub struct AppState {
    pub cache: Arc<CacheManager>,
    pub watcher: DirectoryWatcherState,
    pub undo: Arc<UndoManager>,
}

#[tauri::command]
fn get_root_locations() -> Vec<DirNode> {
    scanner::list_root_locations()
}

#[tauri::command]
fn get_subdirectories(dir_path: String) -> Result<Vec<DirNode>, String> {
    scanner::list_subdirectories(&dir_path)
}

#[tauri::command]
async fn scan_directory_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    dir_path: String,
    recursive: bool,
) -> Result<ScanResult, String> {
    let _ = state.watcher.watch(app, &dir_path, recursive);
    let cache = Arc::clone(&state.cache);
    tauri::async_runtime::spawn_blocking(move || scanner::scan_directory(&dir_path, recursive, &cache))
        .await
        .map_err(|e| format!("스캔 태스크 오류: {}", e))?
}

#[tauri::command]
async fn scan_dropped_paths_cmd(
    state: State<'_, AppState>,
    paths: Vec<String>,
    recursive: bool,
) -> Result<ScanResult, String> {
    let cache = Arc::clone(&state.cache);
    tauri::async_runtime::spawn_blocking(move || scanner::scan_dropped_paths(&paths, recursive, &cache))
        .await
        .map_err(|e| format!("드롭 스캔 오류: {}", e))?
}

#[tauri::command]
async fn save_metadata_cmd(
    state: State<'_, AppState>,
    paths: Vec<String>,
    patch: MetadataPatch,
    preserve_mtime: bool,
) -> Result<BatchSaveResult, String> {
    let cache = Arc::clone(&state.cache);
    let undo = Arc::clone(&state.undo);
    tauri::async_runtime::spawn_blocking(move || {
        Ok(batch::apply_metadata_patch(
            &paths,
            &patch,
            preserve_mtime,
            &cache,
            &undo,
        ))
    })
    .await
    .map_err(|e| format!("저장 태스크 오류: {}", e))?
}

#[tauri::command]
async fn auto_track_numbers_cmd(
    state: State<'_, AppState>,
    ordered_paths: Vec<String>,
    start_at: u32,
    set_total: bool,
    disc_number: Option<u32>,
    preserve_mtime: bool,
) -> Result<BatchSaveResult, String> {
    let cache = Arc::clone(&state.cache);
    let undo = Arc::clone(&state.undo);
    tauri::async_runtime::spawn_blocking(move || {
        Ok(batch::batch_auto_track_numbers(
            &ordered_paths,
            start_at,
            set_total,
            disc_number,
            preserve_mtime,
            &cache,
            &undo,
        ))
    })
    .await
    .map_err(|e| format!("트랙 번호 작업 오류: {}", e))?
}

#[tauri::command]
async fn shift_dates_cmd(
    state: State<'_, AppState>,
    paths: Vec<String>,
    offset_minutes: i64,
    preserve_mtime: bool,
) -> Result<BatchSaveResult, String> {
    let cache = Arc::clone(&state.cache);
    let undo = Arc::clone(&state.undo);
    tauri::async_runtime::spawn_blocking(move || {
        Ok(batch::batch_shift_dates(
            &paths,
            offset_minutes,
            preserve_mtime,
            &cache,
            &undo,
        ))
    })
    .await
    .map_err(|e| format!("촬영일시 보정 오류: {}", e))?
}

#[tauri::command]
fn preview_pattern_cmd(
    mode: String,
    items: Vec<MediaItem>,
    pattern: String,
) -> Result<Vec<PatternPreviewItem>, String> {
    match mode.as_str() {
        "metaToFilename" => Ok(batch::preview_meta_to_filename(&items, &pattern)),
        "filenameToMeta" => batch::preview_filename_to_meta(&items, &pattern),
        _ => Err("알 수 없는 패턴 변환 모드입니다.".to_string()),
    }
}

#[tauri::command]
async fn apply_pattern_cmd(
    state: State<'_, AppState>,
    mode: String,
    items: Vec<MediaItem>,
    pattern: String,
    preserve_mtime: bool,
) -> Result<BatchSaveResult, String> {
    let cache = Arc::clone(&state.cache);
    let undo = Arc::clone(&state.undo);
    tauri::async_runtime::spawn_blocking(move || match mode.as_str() {
        "metaToFilename" => Ok(batch::apply_meta_to_filename(&items, &pattern, &cache, &undo)),
        "filenameToMeta" => {
            batch::apply_filename_to_meta(&items, &pattern, preserve_mtime, &cache, &undo)
        }
        _ => Err("알 수 없는 패턴 변환 모드입니다.".to_string()),
    })
    .await
    .map_err(|e| format!("패턴 변환 오류: {}", e))?
}

#[tauri::command]
async fn move_files_cmd(
    state: State<'_, AppState>,
    paths: Vec<String>,
    target_dir: String,
) -> Result<BatchSaveResult, String> {
    let cache = Arc::clone(&state.cache);
    let undo = Arc::clone(&state.undo);
    tauri::async_runtime::spawn_blocking(move || {
        batch::move_files_to_directory(&paths, &target_dir, &cache, &undo)
    })
    .await
    .map_err(|e| format!("파일 이동 태스크 오류: {}", e))?
}

#[tauri::command]
fn get_undo_state_cmd(state: State<'_, AppState>) -> UndoStateInfo {
    state.undo.state_info()
}

#[tauri::command]
async fn undo_last_cmd(state: State<'_, AppState>) -> Result<BatchSaveResult, String> {
    let cache = Arc::clone(&state.cache);
    let undo = Arc::clone(&state.undo);
    tauri::async_runtime::spawn_blocking(move || undo.undo_last(&cache))
        .await
        .map_err(|e| format!("실행 취소 오류: {}", e))?
}

#[tauri::command]
fn extract_cover_art_cmd(audio_path: String, dest_path: String) -> Result<(), String> {
    extract_cover_art_to_file(Path::new(&audio_path), Path::new(&dest_path))
}

#[tauri::command]
async fn stage_cover_from_url_cmd(
    state: State<'_, AppState>,
    url: String,
) -> Result<String, String> {
    let cache = Arc::clone(&state.cache);
    stage_cover_from_url(cache, &url).await
}

#[tauri::command]
async fn stage_cover_from_clipboard_cmd(state: State<'_, AppState>) -> Result<String, String> {
    let cache = Arc::clone(&state.cache);
    stage_cover_from_clipboard(cache).await
}

#[tauri::command]
async fn stage_cover_from_base64_cmd(
    state: State<'_, AppState>,
    data: String,
) -> Result<String, String> {
    let cache = Arc::clone(&state.cache);
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = data.trim();
        let bytes = if trimmed.to_ascii_lowercase().starts_with("data:") {
            decode_data_image_url(trimmed)?
        } else {
            base64::engine::general_purpose::STANDARD
                .decode(trimmed.as_bytes())
                .map_err(|e| format!("이미지 데이터 디코딩 실패: {}", e))?
        };
        stage_cover_bytes(&cache, &bytes)
    })
    .await
    .map_err(|e| format!("이미지 처리 태스크 오류: {}", e))?
}

#[tauri::command]
fn reveal_in_explorer_cmd(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err("파일 또는 폴더가 존재하지 않습니다.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        if p.is_dir() {
            std::process::Command::new("explorer.exe")
                .arg(p)
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            std::process::Command::new("explorer.exe")
                .arg(format!("/select,{}", path))
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(p)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        let dir = if p.is_dir() { p } else { p.parent().unwrap_or(p) };
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn clear_cache_cmd(state: State<'_, AppState>) -> Result<(), String> {
    state.cache.clear_all()
}

#[tauri::command]
fn read_clipboard_text_cmd() -> Option<String> {
    let mut cb = arboard::Clipboard::new().ok()?;
    cb.get_text().ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

#[tauri::command]
async fn youtube_one_click_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
    target_dir: String,
) -> Result<YoutubeOneClickResult, String> {
    let cache = Arc::clone(&state.cache);
    youtube_pipeline::run_youtube_one_click_pipeline(app, url, target_dir, cache).await
}

#[tauri::command]
async fn youtube_download_only_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
    target_dir: String,
) -> Result<MediaItem, String> {
    let cache = Arc::clone(&state.cache);
    tauri::async_runtime::spawn_blocking(move || {
        youtube_pipeline::download_youtube_mp3_only(Some(&app), &url, &target_dir, &cache)
    })
    .await
    .map_err(|e| format!("다운로드 태스크 오류: {}", e))?
}

#[tauri::command]
async fn normalize_audio_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
    preserve_mtime: bool,
) -> Result<BatchSaveResult, String> {
    let cache = Arc::clone(&state.cache);
    tauri::async_runtime::spawn_blocking(move || {
        youtube_pipeline::batch_normalize_audio_files(Some(&app), &paths, preserve_mtime, &cache)
    })
    .await
    .map_err(|e| format!("노멀라이즈 태스크 오류: {}", e))?
}

#[tauri::command]
async fn auto_populate_artist_title_cmd(
    state: State<'_, AppState>,
    paths: Vec<String>,
    preserve_mtime: bool,
) -> Result<BatchSaveResult, String> {
    let cache = Arc::clone(&state.cache);
    let undo = Arc::clone(&state.undo);
    tauri::async_runtime::spawn_blocking(move || {
        youtube_pipeline::batch_auto_populate_artist_title(&paths, preserve_mtime, &cache, &undo)
    })
    .await
    .map_err(|e| format!("가수·제목 자동 입력 태스크 오류: {}", e))?
}

#[tauri::command]
async fn auto_fetch_google_cover_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
    preserve_mtime: bool,
) -> Result<BatchSaveResult, String> {
    let cache = Arc::clone(&state.cache);
    let undo = Arc::clone(&state.undo);
    youtube_pipeline::batch_auto_fetch_google_covers(
        Some(app),
        paths,
        preserve_mtime,
        cache,
        undo,
    )
    .await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let cache = Arc::new(CacheManager::new().expect("로컬 캐시 DB 초기화 실패"));
    let watcher = DirectoryWatcherState::new();
    let undo = Arc::new(UndoManager::new());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            cache,
            watcher,
            undo,
        })
        .invoke_handler(tauri::generate_handler![
            get_root_locations,
            get_subdirectories,
            scan_directory_cmd,
            scan_dropped_paths_cmd,
            save_metadata_cmd,
            auto_track_numbers_cmd,
            shift_dates_cmd,
            preview_pattern_cmd,
            apply_pattern_cmd,
            move_files_cmd,
            get_undo_state_cmd,
            undo_last_cmd,
            extract_cover_art_cmd,
            stage_cover_from_url_cmd,
            stage_cover_from_clipboard_cmd,
            stage_cover_from_base64_cmd,
            reveal_in_explorer_cmd,
            clear_cache_cmd,
            read_clipboard_text_cmd,
            youtube_one_click_cmd,
            youtube_download_only_cmd,
            normalize_audio_cmd,
            auto_populate_artist_title_cmd,
            auto_fetch_google_cover_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
