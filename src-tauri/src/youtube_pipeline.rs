use crate::audio_meta::{
    read_raw_cover_snapshot, stage_cover_bytes, write_audio_metadata,
};
use crate::cache::CacheManager;
use crate::models::{
    BatchError, BatchSaveResult, CoverArtPatch, FieldPatch, MediaItem, MediaKind, MetadataPatch,
};
use crate::scanner::inspect_single_media_file;
use crate::undo::{FileMetaSnapshot, UndoEntry, UndoManager};
use crate::utils::{atomic_modify_file, sanitize_filename_component};
use image::{GenericImageView, ImageFormat};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::env;
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tempfile::tempdir_in;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PipelineProgressEvent {
    pub step: u8,
    pub total_steps: u8,
    pub stage: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YoutubeOneClickResult {
    pub item: MediaItem,
    pub artist: String,
    pub title: String,
    pub cover_source: Option<String>,
    pub normalized: bool,
}

#[derive(Debug, Clone)]
struct YoutubeTrackInfo {
    raw_title: String,
    parsed_artist: String,
    parsed_title: String,
    album: Option<String>,
    thumbnail_url: Option<String>,
}

fn hidden_cmd(bin: &Path) -> Command {
    let mut cmd = Command::new(bin);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub fn resolve_yt_dlp_binary() -> Option<PathBuf> {
    static BEST_YTDLP: OnceLock<Option<PathBuf>> = OnceLock::new();
    BEST_YTDLP
        .get_or_init(|| {
            let mut candidates: Vec<PathBuf> = Vec::new();

            if let Some(path_os) = env::var_os("PATH") {
                for dir in env::split_paths(&path_os) {
                    #[cfg(target_os = "windows")]
                    let bin = dir.join("yt-dlp.exe");
                    #[cfg(not(target_os = "windows"))]
                    let bin = dir.join("yt-dlp");
                    if bin.exists() && !candidates.contains(&bin) {
                        candidates.push(bin);
                    }
                }
            }

            #[cfg(target_os = "windows")]
            {
                if let Ok(profile) = env::var("USERPROFILE") {
                    let p = PathBuf::from(&profile);
                    for rel in [
                        "miniforge3\\Scripts\\yt-dlp.exe",
                        "anaconda3\\Scripts\\yt-dlp.exe",
                        "miniconda3\\Scripts\\yt-dlp.exe",
                        "scoop\\shims\\yt-dlp.exe",
                        ".cargo\\bin\\yt-dlp.exe",
                    ] {
                        let cand = p.join(rel);
                        if cand.exists() && !candidates.contains(&cand) {
                            candidates.push(cand);
                        }
                    }
                }
                if let Ok(local) = env::var("LOCALAPPDATA") {
                    let l = PathBuf::from(&local);
                    let winget = l.join("Microsoft\\WinGet\\Links\\yt-dlp.exe");
                    if winget.exists() && !candidates.contains(&winget) {
                        candidates.push(winget);
                    }
                    let py_root = l.join("Programs\\Python");
                    if let Ok(entries) = fs::read_dir(&py_root) {
                        for e in entries.flatten() {
                            let cand = e.path().join("Scripts\\yt-dlp.exe");
                            if cand.exists() && !candidates.contains(&cand) {
                                candidates.push(cand);
                            }
                        }
                    }
                }
            }

            // Probe `--version` on every discovered yt-dlp and pick the NEWEST version!
            let mut best: Option<(String, PathBuf)> = None;
            for cand in candidates {
                if let Ok(out) = hidden_cmd(&cand).arg("--version").output() {
                    if out.status.success() {
                        let ver = String::from_utf8_lossy(&out.stdout).trim().to_string();
                        let replace = match &best {
                            None => true,
                            Some((cur_ver, _)) => ver > *cur_ver,
                        };
                        if replace {
                            best = Some((ver, cand));
                        }
                    }
                }
            }

            if let Some((_, best_path)) = best {
                return Some(best_path);
            }

            // Fallback check for bare command
            if let Ok(out) = hidden_cmd(Path::new("yt-dlp")).arg("--version").output() {
                if out.status.success() {
                    return Some(PathBuf::from("yt-dlp"));
                }
            }
            None
        })
        .clone()
}

pub fn resolve_ffmpeg_binary() -> Option<PathBuf> {
    if let Ok(out) = {
        let mut c = Command::new("ffmpeg");
        #[cfg(target_os = "windows")]
        c.creation_flags(CREATE_NO_WINDOW);
        c.arg("-version").output()
    } {
        if out.status.success() {
            return Some(PathBuf::from("ffmpeg"));
        }
    }

    #[cfg(target_os = "windows")]
    {
        let pf = PathBuf::from("C:\\Program Files");
        if let Ok(entries) = fs::read_dir(&pf) {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().to_ascii_lowercase();
                if name.starts_with("ffmpeg") {
                    let bin = e.path().join("bin\\ffmpeg.exe");
                    if bin.exists() {
                        return Some(bin);
                    }
                }
            }
        }
    }

    None
}

fn emit_progress(app: Option<&AppHandle>, step: u8, total_steps: u8, stage: &str, message: impl Into<String>) {
    if let Some(handle) = app {
        let _ = handle.emit(
            "youtube-pipeline-progress",
            PipelineProgressEvent {
                step,
                total_steps,
                stage: stage.to_string(),
                message: message.into(),
            },
        );
    }
}

/// Smart music Artist & Title parser for YouTube video titles and untagged local filenames.
pub fn parse_music_artist_and_title(
    raw_title: &str,
    structured_artist: Option<&str>,
    structured_track: Option<&str>,
    uploader: Option<&str>,
) -> (String, String) {
    // 1. Prefer structured YouTube Music / ID3 track + artist when both exist
    if let (Some(art), Some(trk)) = (structured_artist, structured_track) {
        let clean_art = clean_channel_or_artist_name(art);
        let clean_trk = clean_title_noise(trk);
        if !clean_art.is_empty() && !clean_trk.is_empty() {
            return (clean_art, clean_trk);
        }
    }

    // 2. Inspect pipe-separated segments first (e.g. "김광석 - 사랑했지만 | ... | COVER by ...")
    let pipe_segments: Vec<&str> = raw_title
        .split(['|', '｜'])
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();

    for seg in &pipe_segments {
        if let Some((a, t)) = try_split_artist_title_pair(seg) {
            return (a, t);
        }
    }

    // 3. Try full raw title after cleaning leading brackets / track numbers
    let base = pipe_segments.first().copied().unwrap_or(raw_title);
    if let Some((a, t)) = try_split_artist_title_pair(base) {
        return (a, t);
    }

    // 4. Fallback: cleaned uploader/channel as Artist, cleaned first segment as Title
    let fallback_title = clean_title_noise(base);
    let fallback_artist = uploader
        .map(clean_channel_or_artist_name)
        .filter(|s| !s.is_empty())
        .unwrap_or_default();

    (
        fallback_artist,
        if fallback_title.is_empty() {
            raw_title.trim().to_string()
        } else {
            fallback_title
        },
    )
}

fn try_split_artist_title_pair(segment: &str) -> Option<(String, String)> {
    static RE_LEADING_PREFIX: OnceLock<Regex> = OnceLock::new();
    let re_lead = RE_LEADING_PREFIX.get_or_init(|| {
        Regex::new(r"^(?:\s*(?:\[[^\]]{1,24}\]|\((?:MV|M/V|Official|Live|Audio|4K|HD)[^)]*\)|\d{1,3}\s*[.)\-]))+\s*")
            .unwrap()
    });

    let stripped = re_lead.replace(segment.trim(), "");
    let separators = [" - ", " – ", " — ", " _ ", " : "];

    for sep in separators {
        if let Some((left, right)) = stripped.split_once(sep) {
            let l = clean_title_noise(left);
            let r = clean_title_noise(right);
            if !l.is_empty() && !r.is_empty() {
                // If left is quoted ('사랑했지만' - 김광석) and right is not, swap!
                let left_quoted = is_wrapped_in_quotes(left.trim());
                let right_quoted = is_wrapped_in_quotes(right.trim());
                if left_quoted && !right_quoted {
                    return Some((unquote(&r), unquote(&l)));
                }
                return Some((unquote(&l), unquote(&r)));
            }
        }
    }

    None
}

fn is_wrapped_in_quotes(s: &str) -> bool {
    (s.starts_with('\'') && s.ends_with('\''))
        || (s.starts_with('"') && s.ends_with('"'))
        || (s.starts_with('「') && s.ends_with('」'))
        || (s.starts_with('『') && s.ends_with('』'))
}

fn unquote(s: &str) -> String {
    s.trim()
        .trim_matches(|c| matches!(c, '\'' | '"' | '“' | '”' | '‘' | '’' | '「' | '」' | '『' | '』'))
        .trim()
        .to_string()
}

fn clean_channel_or_artist_name(raw: &str) -> String {
    static RE_TOPIC: OnceLock<Regex> = OnceLock::new();
    let re = RE_TOPIC.get_or_init(|| {
        Regex::new(r"(?i)\s*(?:-\s*Topic|Official\s*Channel|Official|OFFICIAL)\s*$").unwrap()
    });
    let s = re.replace(raw.trim(), "");
    // Take primary artist if comma-separated duplicate list only when clean
    s.trim().to_string()
}

fn clean_title_noise(raw: &str) -> String {
    static RE_NOISE_SUFFIX: OnceLock<Regex> = OnceLock::new();
    let re = RE_NOISE_SUFFIX.get_or_init(|| {
        Regex::new(
            r"(?ix)
            \s*
            (?:
                \[(?:Official|M/V|MV|Lyrics?|Audio|Live|Video|4K|HD|가사|뮤직비디오|직캠|Full)[^\]]*\]
                |
                \((?:Official|M/V|MV|Lyrics?|Audio|Live|Video|4K|HD|가사|뮤직비디오|Synced\s*Lyrics)[^)]*\)
            )+
            \s*$
            ",
        )
        .unwrap()
    });
    let cleaned = re.replace_all(raw.trim(), "");
    cleaned.trim().to_string()
}

fn parse_youtube_info_json(json: &Value) -> YoutubeTrackInfo {
    let raw_title = json
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Downloaded Audio")
        .trim()
        .to_string();

    let structured_artist = json
        .get("artist")
        .and_then(|v| v.as_str())
        .or_else(|| json.get("creator").and_then(|v| v.as_str()))
        .filter(|s| !s.trim().is_empty());

    let structured_track = json
        .get("track")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty());

    let uploader = json
        .get("channel")
        .and_then(|v| v.as_str())
        .or_else(|| json.get("uploader").and_then(|v| v.as_str()))
        .filter(|s| !s.trim().is_empty());

    let album = json
        .get("album")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let thumbnail_url = json
        .get("thumbnail")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let (parsed_artist, parsed_title) = parse_music_artist_and_title(
        &raw_title,
        structured_artist,
        structured_track,
        uploader,
    );

    YoutubeTrackInfo {
        raw_title,
        parsed_artist,
        parsed_title,
        album,
        thumbnail_url,
    }
}

fn build_enriched_yt_dlp_cmd(yt_dlp: &Path, ffmpeg: &Path) -> Command {
    let mut cmd = hidden_cmd(yt_dlp);

    // Enrich PATH with yt-dlp's Scripts/Python root, ffmpeg's bin dir, and Node.js dir
    // so GUI-launched processes have identical JS runtime & postprocessor support as terminal!
    let mut extra_dirs: Vec<PathBuf> = Vec::new();
    if yt_dlp.is_absolute() {
        if let Some(scripts_dir) = yt_dlp.parent() {
            extra_dirs.push(scripts_dir.to_path_buf());
            if let Some(py_root) = scripts_dir.parent() {
                extra_dirs.push(py_root.to_path_buf());
            }
        }
    }
    if ffmpeg.is_absolute() {
        if let Some(ff_dir) = ffmpeg.parent() {
            extra_dirs.push(ff_dir.to_path_buf());
        }
    }
    #[cfg(target_os = "windows")]
    {
        let node_dir = PathBuf::from("C:\\Program Files\\nodejs");
        if node_dir.exists() {
            extra_dirs.push(node_dir);
        }
    }

    if let Some(orig_path) = env::var_os("PATH") {
        extra_dirs.extend(env::split_paths(&orig_path));
    }
    if let Ok(joined) = env::join_paths(extra_dirs) {
        cmd.env("PATH", joined);
    }

    cmd
}

fn unique_dest_mp3_path(target_dir: &Path, desired_stem: &str) -> PathBuf {
    let clean_stem = {
        let s = sanitize_filename_component(desired_stem);
        if s.is_empty() {
            "audio_track".to_string()
        } else {
            s
        }
    };
    let first = target_dir.join(format!("{}.mp3", clean_stem));
    if !first.exists() {
        return first;
    }
    for idx in 2..=999 {
        let candidate = target_dir.join(format!("{} ({}).mp3", clean_stem, idx));
        if !candidate.exists() {
            return candidate;
        }
    }
    target_dir.join(format!("{}_new.mp3", clean_stem))
}

/// Single-pass download: fetches both `.info.json` metadata and `.mp3` audio in ONE yt-dlp session,
/// with automatic player-client retry if YouTube returns HTTP 403.
fn download_youtube_single_pass(
    yt_dlp: &Path,
    ffmpeg: &Path,
    url: &str,
    target_dir: &Path,
    use_parsed_filename: bool,
) -> Result<(YoutubeTrackInfo, PathBuf), String> {
    let staging =
        tempdir_in(target_dir).map_err(|e| format!("임시 다운로드 폴더 생성 실패: {}", e))?;
    let out_template = staging.path().join("download.%(ext)s");

    let run_attempt = |fallback_client: bool| -> Result<(), String> {
        let mut cmd = build_enriched_yt_dlp_cmd(yt_dlp, ffmpeg);
        cmd.args([
            "--no-playlist",
            "--no-warnings",
            "--rm-cache-dir",
            "--force-ipv4",
            "--write-info-json",
            "-x",
            "--audio-format",
            "mp3",
            "--audio-quality",
            "0",
        ]);

        if fallback_client {
            cmd.args([
                "--extractor-args",
                "youtube:player_client=default,mweb,tv_embedded",
            ]);
        }

        if ffmpeg.is_absolute() {
            if let Some(ff_dir) = ffmpeg.parent() {
                cmd.arg("--ffmpeg-location").arg(ff_dir);
            }
        }

        cmd.arg("-o").arg(&out_template).arg(url);

        let out = cmd
            .output()
            .map_err(|e| format!("yt-dlp 다운로드 실행 실패: {}", e))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            let err_line = stderr
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("알 수 없는 오류");
            return Err(err_line.to_string());
        }
        Ok(())
    };

    if let Err(first_err) = run_attempt(false) {
        // Clear partial files and retry with alternate player clients on 403 / extraction error
        if let Ok(entries) = fs::read_dir(staging.path()) {
            for e in entries.flatten() {
                let _ = fs::remove_file(e.path());
            }
        }
        if let Err(second_err) = run_attempt(true) {
            return Err(format!(
                "MP3 다운로드 실패: {} (사용된 yt-dlp: {})",
                second_err,
                yt_dlp.display()
            ));
        }
        let _ = first_err;
    }

    // Read produced .info.json
    let info_path = fs::read_dir(staging.path())
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .find(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.ends_with(".info.json"))
                .unwrap_or(false)
        });

    let info = if let Some(ip) = info_path {
        let bytes = fs::read(&ip).unwrap_or_default();
        if let Ok(json) = serde_json::from_slice::<Value>(&bytes) {
            parse_youtube_info_json(&json)
        } else {
            YoutubeTrackInfo {
                raw_title: "Downloaded Audio".to_string(),
                parsed_artist: String::new(),
                parsed_title: "Downloaded Audio".to_string(),
                album: None,
                thumbnail_url: None,
            }
        }
    } else {
        YoutubeTrackInfo {
            raw_title: "Downloaded Audio".to_string(),
            parsed_artist: String::new(),
            parsed_title: "Downloaded Audio".to_string(),
            album: None,
            thumbnail_url: None,
        }
    };

    // Locate produced .mp3 in staging dir
    let produced = fs::read_dir(staging.path())
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .find(|p| {
            p.extension()
                .and_then(|x| x.to_str())
                .map(|x| x.eq_ignore_ascii_case("mp3"))
                .unwrap_or(false)
        })
        .ok_or_else(|| "변환된 MP3 파일을 찾을 수 없습니다.".to_string())?;

    let desired_stem = if use_parsed_filename
        && !info.parsed_artist.is_empty()
        && !info.parsed_title.is_empty()
    {
        format!("{} - {}", info.parsed_artist, info.parsed_title)
    } else if use_parsed_filename && !info.parsed_title.is_empty() {
        info.parsed_title.clone()
    } else {
        info.raw_title.clone()
    };

    let dest_mp3_path = unique_dest_mp3_path(target_dir, &desired_stem);

    fs::rename(&produced, &dest_mp3_path)
        .or_else(|_| {
            fs::copy(&produced, &dest_mp3_path)?;
            let _ = fs::remove_file(&produced);
            Ok::<(), std::io::Error>(())
        })
        .map_err(|e| format!("MP3 파일 이동 실패: {}", e))?;

    Ok((info, dest_mp3_path))
}

/// Step 1 (Individual): Download YouTube URL as MP3 only into `target_dir`.
pub fn download_youtube_mp3_only(
    app: Option<&AppHandle>,
    url: &str,
    target_dir: &str,
    cache: &CacheManager,
) -> Result<MediaItem, String> {
    let dir_path = Path::new(target_dir);
    if !dir_path.exists() || !dir_path.is_dir() {
        return Err("현재 선택된 저장 폴더가 유효하지 않습니다. 먼저 폴더를 열어주세요.".to_string());
    }
    let yt_dlp = resolve_yt_dlp_binary().ok_or_else(|| {
        "시스템에서 yt-dlp를 찾을 수 없습니다. (pip install yt-dlp 또는 winget install yt-dlp.yt-dlp)".to_string()
    })?;
    let ffmpeg = resolve_ffmpeg_binary().ok_or_else(|| {
        "시스템에서 FFmpeg를 찾을 수 없습니다.".to_string()
    })?;

    emit_progress(app, 1, 1, "download", "유튜브 오디오 스트림 분석 및 MP3 다운로드 중...");
    let (_info, dest_path) =
        download_youtube_single_pass(&yt_dlp, &ffmpeg, url, dir_path, false)?;

    let item = inspect_single_media_file(&dest_path, cache)?;
    cache.upsert_many(std::slice::from_ref(&item));
    emit_progress(app, 1, 1, "done", "MP3 다운로드 완료!");
    Ok(item)
}

/// Step 2 (Core): EBU R128 Loudness Normalization (-14 LUFS, -1.5 dBTP) on a single audio file,
/// preserving existing tags and embedded cover art!
pub fn normalize_single_audio_file(
    ffmpeg: &Path,
    audio_path: &Path,
    preserve_mtime: bool,
    cache: &CacheManager,
) -> Result<(), String> {
    // Capture existing metadata & raw cover art so normalization never loses tags/cover
    let existing_item = inspect_single_media_file(audio_path, cache).ok();
    let existing_cover = read_raw_cover_snapshot(audio_path);

    let ext = audio_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mp3")
        .to_ascii_lowercase();

    atomic_modify_file(audio_path, preserve_mtime, false, |temp_path| {
        let _ = fs::remove_file(temp_path);

        let mut cmd = hidden_cmd(ffmpeg);
        cmd.arg("-y")
            .arg("-i")
            .arg(audio_path)
            .args(["-vn", "-af", "loudnorm=I=-14:TP=-1.5:LRA=11"]);

        match ext.as_str() {
            "mp3" => {
                cmd.args(["-c:a", "libmp3lame", "-q:a", "0"]);
            }
            "flac" => {
                cmd.args(["-c:a", "flac"]);
            }
            "m4a" => {
                cmd.args(["-c:a", "aac", "-b:a", "256k"]);
            }
            "ogg" => {
                cmd.args(["-c:a", "libvorbis", "-q:a", "6"]);
            }
            "wav" => {
                cmd.args(["-c:a", "pcm_s16le"]);
            }
            other => {
                return Err(format!("노멀라이즈를 지원하지 않는 오디오 확장자: .{}", other));
            }
        }

        cmd.arg(temp_path);
        let out = cmd
            .output()
            .map_err(|e| format!("FFmpeg 노멀라이즈 실행 실패: {}", e))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(format!(
                "음량 노멀라이즈 실패: {}",
                stderr.lines().last().unwrap_or("FFmpeg 오류")
            ));
        }
        Ok(())
    })?;

    // Re-apply full metadata & raw cover art cleanly if the file had any
    if let Some(prev) = existing_item {
        if let Some(a) = prev.audio {
            let mut restore = MetadataPatch::default();
            if let Some(v) = a.title {
                restore.title = FieldPatch::Set(v);
            }
            if let Some(v) = a.artist {
                restore.artist = FieldPatch::Set(v);
            }
            if let Some(v) = a.album {
                restore.album = FieldPatch::Set(v);
            }
            if let Some(v) = a.album_artist {
                restore.album_artist = FieldPatch::Set(v);
            }
            if let Some(v) = a.composer {
                restore.composer = FieldPatch::Set(v);
            }
            if let Some(v) = a.track_number {
                restore.track_number = FieldPatch::Set(v);
            }
            if let Some(v) = a.track_total {
                restore.track_total = FieldPatch::Set(v);
            }
            if let Some(v) = a.disc_number {
                restore.disc_number = FieldPatch::Set(v);
            }
            if let Some(v) = a.year {
                restore.year = FieldPatch::Set(v);
            }
            if let Some(v) = a.genre {
                restore.genre = FieldPatch::Set(v);
            }
            if let Some(v) = a.comment {
                restore.comment = FieldPatch::Set(v);
            }
            if let Some(v) = a.lyrics {
                restore.lyrics = FieldPatch::Set(v);
            }
            if existing_cover.is_some()
                || matches!(restore.title, FieldPatch::Set(_))
                || matches!(restore.artist, FieldPatch::Set(_))
            {
                let _ = write_audio_metadata(audio_path, &restore, preserve_mtime, Some(existing_cover));
            }
        }
    }

    Ok(())
}

/// Step 2 (Individual Batch): Normalize selected audio files (-14 LUFS).
pub fn batch_normalize_audio_files(
    app: Option<&AppHandle>,
    paths: &[String],
    preserve_mtime: bool,
    cache: &CacheManager,
) -> Result<BatchSaveResult, String> {
    let ffmpeg = resolve_ffmpeg_binary()
        .ok_or_else(|| "음량 Normalize를 위해 시스템에 FFmpeg가 필요합니다.".to_string())?;

    let audio_paths: Vec<&String> = paths
        .iter()
        .filter(|p| {
            Path::new(p)
                .extension()
                .and_then(|e| e.to_str())
                .and_then(MediaKind::from_extension)
                == Some(MediaKind::Audio)
        })
        .collect();

    if audio_paths.is_empty() {
        return Err("선택된 오디오 파일이 없습니다.".to_string());
    }

    let total = audio_paths.len();
    let mut updated_items = Vec::new();
    let mut errors = Vec::new();

    for (idx, p_str) in audio_paths.into_iter().enumerate() {
        let p = Path::new(p_str);
        let fname = p.file_name().and_then(|n| n.to_str()).unwrap_or(p_str);
        emit_progress(
            app,
            (idx + 1).min(255) as u8,
            total.min(255) as u8,
            "normalize",
            format!("음량 Normalize (-14 LUFS) 처리 중 ({}/{}): {}", idx + 1, total, fname),
        );

        match normalize_single_audio_file(&ffmpeg, p, preserve_mtime, cache) {
            Ok(()) => match inspect_single_media_file(p, cache) {
                Ok(item) => updated_items.push(item),
                Err(e) => errors.push(BatchError {
                    path: p_str.clone(),
                    message: e,
                }),
            },
            Err(e) => errors.push(BatchError {
                path: p_str.clone(),
                message: e,
            }),
        }
    }

    cache.upsert_many(&updated_items);
    Ok(BatchSaveResult {
        success_count: updated_items.len(),
        updated_items,
        errors,
        can_undo: false,
        undo_label: None,
    })
}

/// Step 3 (Individual Batch): Smart-parse Artist & Title from filename or raw title tag and write to audio files.
pub fn batch_auto_populate_artist_title(
    paths: &[String],
    preserve_mtime: bool,
    cache: &CacheManager,
    undo: &UndoManager,
) -> Result<BatchSaveResult, String> {
    let audio_paths: Vec<String> = paths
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

    if audio_paths.is_empty() {
        return Err("선택된 오디오 파일이 없습니다.".to_string());
    }

    let mut snapshots: Vec<FileMetaSnapshot> = Vec::new();
    let mut updated_items = Vec::new();
    let mut errors = Vec::new();

    for p_str in &audio_paths {
        let p = Path::new(p_str);
        let Some(snap) = UndoManager::capture_snapshot(p, cache) else {
            errors.push(BatchError {
                path: p_str.clone(),
                message: "오디오 파일을 읽을 수 없습니다.".to_string(),
            });
            continue;
        };

        let stem = p
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&snap.item.file_name);

        let existing_title = snap.item.audio.as_ref().and_then(|a| a.title.as_deref());
        let existing_artist = snap.item.audio.as_ref().and_then(|a| a.artist.as_deref());

        // Prefer parsing filename stem if artist is missing or stem has "Artist - Title"
        let (mut artist, mut title) = parse_music_artist_and_title(stem, None, None, None);
        if artist.is_empty() {
            if let Some(t) = existing_title {
                let (a2, t2) = parse_music_artist_and_title(t, None, None, existing_artist);
                if !a2.is_empty() {
                    artist = a2;
                }
                if !t2.is_empty() {
                    title = t2;
                }
            }
        }
        if artist.is_empty() {
            if let Some(ea) = existing_artist {
                artist = ea.to_string();
            }
        }

        let mut patch = MetadataPatch::default();
        if !title.is_empty() {
            patch.title = FieldPatch::Set(title);
        }
        if !artist.is_empty() {
            patch.artist = FieldPatch::Set(artist);
        }

        match write_audio_metadata(p, &patch, preserve_mtime, None) {
            Ok(()) => {
                snapshots.push(snap);
                if let Ok(item) = inspect_single_media_file(p, cache) {
                    updated_items.push(item);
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
        undo.push(UndoEntry::MetadataEdit {
            label: format!("가수·제목 자동 입력 ({}곡)", updated_items.len()),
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

// =========================================================================
// Step 4: Google / Multi-Tier High-Res Square Album Cover Search & Embed
// =========================================================================

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("HTTP 클라이언트 생성 실패: {}", e))
}

/// Searches Google (YouTube Music `lh3.googleusercontent.com` 1000x1000 album art),
/// Deezer 1000x1000 album covers, and Square Web Images for `(artist, title)`.
pub async fn search_google_cover_candidates(
    client: &reqwest::Client,
    artist: &str,
    title: &str,
) -> Vec<(String, &'static str)> {
    let query = if artist.trim().is_empty() {
        title.trim().to_string()
    } else {
        format!("{} {}", artist.trim(), title.trim())
    };
    if query.is_empty() {
        return Vec::new();
    }

    let mut urls: Vec<(String, &'static str)> = Vec::new();

    // Tier 1: Google Music (music.youtube.com -> lh3.googleusercontent.com 1000x1000 square covers)
    let ytm_payload = serde_json::json!({
        "context": {
            "client": {
                "clientName": "WEB_REMIX",
                "clientVersion": "1.20250101.01.00",
                "hl": "ko",
                "gl": "KR"
            }
        },
        "query": query
    });

    if let Ok(resp) = client
        .post("https://music.youtube.com/youtubei/v1/search?prettyPrint=false")
        .header(reqwest::header::CONTENT_TYPE, "application/json; charset=utf-8")
        .body(ytm_payload.to_string())
        .send()
        .await
    {
        if let Ok(body_text) = resp.text().await {
            static RE_LH3: OnceLock<Regex> = OnceLock::new();
            let re = RE_LH3.get_or_init(|| {
                Regex::new(r"https://lh3\.googleusercontent\.com/[A-Za-z0-9_\-]+(?:=w\d+-h\d+[^\\'\x22\s]*)?")
                    .unwrap()
            });
            static RE_SIZE_SUFFIX: OnceLock<Regex> = OnceLock::new();
            let re_sz = RE_SIZE_SUFFIX.get_or_init(|| Regex::new(r"=w\d+-h\d+.*$").unwrap());

            for m in re.find_iter(&body_text) {
                let raw_u = m.as_str();
                let hi_res = if re_sz.is_match(raw_u) {
                    re_sz.replace(raw_u, "=w1000-h1000-l90-rj").into_owned()
                } else {
                    format!("{}=w1000-h1000-l90-rj", raw_u)
                };
                if !urls.iter().any(|(u, _)| u == &hi_res) {
                    urls.push((hi_res, "Google Music"));
                }
                if urls.len() >= 4 {
                    break;
                }
            }
        }
    }

    // Tier 2: Deezer Official 1000x1000 Album Cover
    let dz_url = format!(
        "https://api.deezer.com/search?q={}&limit=3",
        urlencoding_simple(&query)
    );
    if let Ok(resp) = client.get(&dz_url).send().await {
        if let Ok(text) = resp.text().await {
            if let Ok(json) = serde_json::from_str::<Value>(&text) {
                if let Some(arr) = json.get("data").and_then(|d| d.as_array()) {
                    for entry in arr {
                        if let Some(cover) = entry
                            .get("album")
                            .and_then(|al| al.get("cover_xl").or_else(|| al.get("cover_big")))
                            .and_then(|c| c.as_str())
                        {
                            let s = cover.to_string();
                            if !s.is_empty() && !urls.iter().any(|(u, _)| u == &s) {
                                urls.push((s, "Album Art DB"));
                            }
                        }
                    }
                }
            }
        }
    }

    // Tier 3: Square Web Image Search ("{artist} {title} 앨범 커버")
    let web_q = urlencoding_simple(&format!("{} 앨범 커버", query));
    let bing_url = format!(
        "https://www.bing.com/images/search?q={}&qft=+filterui:aspect-square",
        web_q
    );
    if let Ok(resp) = client.get(&bing_url).send().await {
        if let Ok(html) = resp.text().await {
            static RE_MURL: OnceLock<Regex> = OnceLock::new();
            let re_m = RE_MURL
                .get_or_init(|| Regex::new(r"murl&quot;:&quot;(https?://[^&]+?)&quot;").unwrap());
            for caps in re_m.captures_iter(&html).take(5) {
                let u = caps[1].to_string();
                if !urls.iter().any(|(existing, _)| existing == &u) {
                    urls.push((u, "Web Image Search"));
                }
            }
        }
    }

    urls
}

fn urlencoding_simple(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 3);
    for b in input.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            b' ' => out.push('+'),
            other => out.push_str(&format!("%{:02X}", other)),
        }
    }
    out
}

/// Downloads the first valid cover image, center-cropping rectangular video thumbnails into a clean 1:1 square!
async fn download_and_stage_best_cover(
    client: &reqwest::Client,
    cache: &CacheManager,
    artist: &str,
    title: &str,
    fallback_thumb: Option<&str>,
) -> Result<(String, &'static str), String> {
    let mut candidates = search_google_cover_candidates(client, artist, title).await;
    if let Some(fb) = fallback_thumb {
        if !fb.trim().is_empty() {
            candidates.push((fb.to_string(), "YouTube Thumbnail (1:1 Crop)"));
        }
    }

    for (url, source_label) in candidates {
        let Ok(resp) = client
            .get(&url)
            .header(
                reqwest::header::ACCEPT,
                "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
            )
            .send()
            .await
        else {
            continue;
        };

        if !resp.status().is_success() {
            continue;
        }
        let Ok(bytes) = resp.bytes().await else {
            continue;
        };
        if bytes.len() < 2048 || bytes.len() > 20 * 1024 * 1024 {
            continue;
        }

        // Decode & validate dimensions; center-crop to 1:1 square if aspect ratio deviates
        let Ok(img) = image::load_from_memory(&bytes) else {
            continue;
        };
        let (w, h) = img.dimensions();
        if w < 180 || h < 180 {
            continue;
        }

        let ratio = w as f32 / h as f32;
        let final_bytes = if !(0.88..=1.14).contains(&ratio) {
            let side = w.min(h);
            let x = (w - side) / 2;
            let y = (h - side) / 2;
            let cropped = img.crop_imm(x, y, side, side);
            let mut buf = Cursor::new(Vec::new());
            if cropped.to_rgb8().write_to(&mut buf, ImageFormat::Jpeg).is_err() {
                continue;
            }
            buf.into_inner()
        } else {
            bytes.to_vec()
        };

        if let Ok(staged_path) = stage_cover_bytes(cache, &final_bytes) {
            return Ok((staged_path, source_label));
        }
    }

    Err(format!(
        "'{} {}'에 대한 적절한 앨범 커버 이미지를 찾지 못했습니다.",
        artist, title
    ))
}

/// Step 4 (Individual Batch): Automatically search Google/music DBs and embed album cover for selected audio files!
pub async fn batch_auto_fetch_google_covers(
    app: Option<AppHandle>,
    paths: Vec<String>,
    preserve_mtime: bool,
    cache: std::sync::Arc<CacheManager>,
    undo: std::sync::Arc<UndoManager>,
) -> Result<BatchSaveResult, String> {
    let audio_paths: Vec<String> = paths
        .into_iter()
        .filter(|p| {
            Path::new(p)
                .extension()
                .and_then(|e| e.to_str())
                .and_then(MediaKind::from_extension)
                == Some(MediaKind::Audio)
        })
        .collect();

    if audio_paths.is_empty() {
        return Err("선택된 오디오 파일이 없습니다.".to_string());
    }

    let client = build_http_client()?;
    let total = audio_paths.len();
    let mut snapshots = Vec::new();
    let mut updated_items = Vec::new();
    let mut errors = Vec::new();

    for (idx, p_str) in audio_paths.into_iter().enumerate() {
        let p = PathBuf::from(&p_str);
        let Some(snap) = UndoManager::capture_snapshot(&p, &cache) else {
            errors.push(BatchError {
                path: p_str,
                message: "파일 메타 조회 실패".to_string(),
            });
            continue;
        };

        let stem = p
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&snap.item.file_name);

        let tag_artist = snap
            .item
            .audio
            .as_ref()
            .and_then(|a| a.artist.clone())
            .unwrap_or_default();
        let tag_title = snap
            .item
            .audio
            .as_ref()
            .and_then(|a| a.title.clone())
            .unwrap_or_default();

        let (artist, title) = if !tag_artist.is_empty() && !tag_title.is_empty() {
            (tag_artist, tag_title)
        } else {
            let (pa, pt) = parse_music_artist_and_title(
                stem,
                if tag_artist.is_empty() {
                    None
                } else {
                    Some(tag_artist.as_str())
                },
                if tag_title.is_empty() {
                    None
                } else {
                    Some(tag_title.as_str())
                },
                None,
            );
            (pa, pt)
        };

        emit_progress(
            app.as_ref(),
            (idx + 1).min(255) as u8,
            total.min(255) as u8,
            "cover",
            format!(
                "구글 앨범 커버 검색 중 ({}/{}): {} - {}",
                idx + 1,
                total,
                artist,
                title
            ),
        );

        match download_and_stage_best_cover(&client, &cache, &artist, &title, None).await {
            Ok((staged_cover_path, _source)) => {
                let mut patch = MetadataPatch::default();
                patch.cover_art = CoverArtPatch::SetFromPath(staged_cover_path);

                let cache_clone = std::sync::Arc::clone(&cache);
                let p_clone = p.clone();
                let write_res = tauri::async_runtime::spawn_blocking(move || {
                    write_audio_metadata(&p_clone, &patch, preserve_mtime, None)?;
                    inspect_single_media_file(&p_clone, &cache_clone)
                })
                .await
                .map_err(|e| e.to_string())?;

                match write_res {
                    Ok(item) => {
                        snapshots.push(snap);
                        updated_items.push(item);
                    }
                    Err(e) => errors.push(BatchError {
                        path: p_str,
                        message: e,
                    }),
                }
            }
            Err(e) => errors.push(BatchError {
                path: p_str,
                message: e,
            }),
        }
    }

    if !updated_items.is_empty() {
        cache.upsert_many(&updated_items);
        undo.push(UndoEntry::MetadataEdit {
            label: format!("구글 앨범 커버 자동 삽입 ({}곡)", updated_items.len()),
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

// =========================================================================
// Full One-Click Pipeline: Download MP3 -> Normalize -> Tag -> Google Cover
// =========================================================================

pub async fn run_youtube_one_click_pipeline(
    app: AppHandle,
    url: String,
    target_dir: String,
    cache: std::sync::Arc<CacheManager>,
) -> Result<YoutubeOneClickResult, String> {
    let trimmed_url = url.trim().to_string();
    if trimmed_url.is_empty() {
        return Err("유튜브 또는 미디어 링크를 입력해 주세요.".to_string());
    }

    let dir_check = Path::new(&target_dir);
    if !dir_check.exists() || !dir_check.is_dir() {
        return Err("저장할 현재 폴더가 선택되지 않았습니다. 먼저 좌측에서 폴더를 선택해 주세요.".to_string());
    }

    let yt_dlp = resolve_yt_dlp_binary().ok_or_else(|| {
        "시스템에서 yt-dlp를 찾을 수 없습니다. (pip install yt-dlp 또는 winget install yt-dlp.yt-dlp)".to_string()
    })?;
    let ffmpeg = resolve_ffmpeg_binary()
        .ok_or_else(|| "시스템에서 FFmpeg를 찾을 수 없습니다.".to_string())?;

    // STEP 1: Fetch metadata & Download MP3
    emit_progress(
        Some(&app),
        1,
        4,
        "download",
        "① 유튜브 링크 분석 및 고음질 MP3 다운로드 중...",
    );

    let url_for_dl = trimmed_url.clone();
    let dir_for_dl = target_dir.clone();
    let yt_for_dl = yt_dlp.clone();
    let ff_for_dl = ffmpeg.clone();

    let (info, dest_mp3_path) = tauri::async_runtime::spawn_blocking(
        move || -> Result<(YoutubeTrackInfo, PathBuf), String> {
            download_youtube_single_pass(
                &yt_for_dl,
                &ff_for_dl,
                &url_for_dl,
                Path::new(&dir_for_dl),
                true,
            )
        },
    )
    .await
    .map_err(|e| format!("다운로드 태스크 오류: {}", e))??;

    // STEP 2: EBU R128 Loudness Normalize (-14 LUFS)
    emit_progress(
        Some(&app),
        2,
        4,
        "normalize",
        format!(
            "② 음량 밸런스 Normalize (-14 LUFS) 적용 중: {} - {}",
            info.parsed_artist, info.parsed_title
        ),
    );

    let mp3_for_norm = dest_mp3_path.clone();
    let ff_for_norm = ffmpeg.clone();
    let cache_for_norm = std::sync::Arc::clone(&cache);
    tauri::async_runtime::spawn_blocking(move || {
        normalize_single_audio_file(&ff_for_norm, &mp3_for_norm, false, &cache_for_norm)
    })
    .await
    .map_err(|e| format!("노멀라이즈 태스크 오류: {}", e))??;

    // STEP 3 & 4: Search Google Album Cover + Write Artist, Title, Album & Cover Art!
    emit_progress(
        Some(&app),
        3,
        4,
        "metadata",
        format!(
            "③ 가수({}) · 제목({}) 메타데이터 구성 중...",
            if info.parsed_artist.is_empty() { "미상" } else { &info.parsed_artist },
            &info.parsed_title
        ),
    );

    emit_progress(
        Some(&app),
        4,
        4,
        "cover",
        format!(
            "④ 구글에서 '{} {}' 앨범 커버 다운로드 및 삽입 중...",
            info.parsed_artist, info.parsed_title
        ),
    );

    let client = build_http_client()?;
    let cover_result = download_and_stage_best_cover(
        &client,
        &cache,
        &info.parsed_artist,
        &info.parsed_title,
        info.thumbnail_url.as_deref(),
    )
    .await
    .ok();

    let cover_source = cover_result.as_ref().map(|(_, src)| src.to_string());
    let mut patch = MetadataPatch::default();
    if !info.parsed_title.is_empty() {
        patch.title = FieldPatch::Set(info.parsed_title.clone());
    }
    if !info.parsed_artist.is_empty() {
        patch.artist = FieldPatch::Set(info.parsed_artist.clone());
    }
    if let Some(alb) = &info.album {
        patch.album = FieldPatch::Set(alb.clone());
    }
    if let Some((staged_cover, _)) = cover_result {
        patch.cover_art = CoverArtPatch::SetFromPath(staged_cover);
    }

    let mp3_for_tag = dest_mp3_path.clone();
    let cache_for_tag = std::sync::Arc::clone(&cache);
    let final_item = tauri::async_runtime::spawn_blocking(move || -> Result<MediaItem, String> {
        write_audio_metadata(&mp3_for_tag, &patch, false, None)?;
        let item = inspect_single_media_file(&mp3_for_tag, &cache_for_tag)?;
        cache_for_tag.upsert_many(std::slice::from_ref(&item));
        Ok(item)
    })
    .await
    .map_err(|e| format!("메타 저장 태스크 오류: {}", e))??;

    emit_progress(Some(&app), 4, 4, "done", "원클릭 MP3 제작 완료!");

    Ok(YoutubeOneClickResult {
        item: final_item,
        artist: info.parsed_artist,
        title: info.parsed_title,
        cover_source,
        normalized: true,
    })
}
