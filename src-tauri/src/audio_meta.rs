use crate::cache::CacheManager;
use crate::models::{
    AudioKoreanRepairPreview, AudioMetadata, CoverArtPatch, FieldPatch, MetadataPatch,
};
use crate::utils::{atomic_modify_file, try_repair_cp949_mojibake};
use base64::Engine;
use image::{ImageFormat, RgbaImage};
use lofty::config::{ParseOptions, ParsingMode, WriteOptions};
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::prelude::*;
use lofty::probe::Probe;
use lofty::tag::{ItemValue, Tag, TagItem, TagType};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Cursor;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

const MAX_COVER_IMAGE_BYTES: usize = 25 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct RawCoverSnapshot {
    pub mime: String,
    pub bytes: Vec<u8>,
}

pub fn read_audio_item(
    path: &Path,
    size_bytes: u64,
    modified_ms: i64,
    cache: &CacheManager,
) -> (Option<String>, AudioMetadata) {
    let mut meta = AudioMetadata::default();
    let path_str = path.to_string_lossy();

    let parse_opts = ParseOptions::new().parsing_mode(ParsingMode::Relaxed);
    let tagged_res = Probe::open(path)
        .and_then(|p| p.options(parse_opts).read());

    let Ok(tagged) = tagged_res else {
        return (None, meta);
    };

    let props = tagged.properties();
    let dur = props.duration().as_secs_f64();
    if dur > 0.0 {
        meta.duration_secs = Some(dur);
    }
    meta.bitrate_kbps = props.audio_bitrate();
    meta.sample_rate_hz = props.sample_rate();
    meta.channels = props.channels();

    // Prefer primary tag (e.g. ID3v2), fallback to first_tag (e.g. ID3v1 on legacy MP3s)
    if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
        meta.title = tag.title().map(|s| s.into_owned()).filter(|s| !s.is_empty());
        meta.artist = tag.artist().map(|s| s.into_owned()).filter(|s| !s.is_empty());
        meta.album = tag.album().map(|s| s.into_owned()).filter(|s| !s.is_empty());
        meta.album_artist = tag
            .get_string(&ItemKey::AlbumArtist)
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty());
        meta.composer = tag
            .get_string(&ItemKey::Composer)
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty());
        meta.track_number = tag.track();
        meta.track_total = tag.track_total();
        meta.disc_number = tag.disk();
        meta.year = tag.year();
        meta.genre = tag.genre().map(|s| s.into_owned()).filter(|s| !s.is_empty());
        meta.comment = tag.comment().map(|s| s.into_owned()).filter(|s| !s.is_empty());
        meta.lyrics = tag
            .get_string(&ItemKey::Lyrics)
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty());

        // Check CP949 / EUC-KR broken Korean mojibake across text fields
        let mut preview = AudioKoreanRepairPreview::default();
        let mut broken = false;

        if let Some(r) = meta.title.as_deref().and_then(try_repair_cp949_mojibake) {
            preview.title = Some(r);
            broken = true;
        }
        if let Some(r) = meta.artist.as_deref().and_then(try_repair_cp949_mojibake) {
            preview.artist = Some(r);
            broken = true;
        }
        if let Some(r) = meta.album.as_deref().and_then(try_repair_cp949_mojibake) {
            preview.album = Some(r);
            broken = true;
        }
        if let Some(r) = meta
            .album_artist
            .as_deref()
            .and_then(try_repair_cp949_mojibake)
        {
            preview.album_artist = Some(r);
            broken = true;
        }
        if let Some(r) = meta.composer.as_deref().and_then(try_repair_cp949_mojibake) {
            preview.composer = Some(r);
            broken = true;
        }
        if let Some(r) = meta.genre.as_deref().and_then(try_repair_cp949_mojibake) {
            preview.genre = Some(r);
            broken = true;
        }
        if let Some(r) = meta.comment.as_deref().and_then(try_repair_cp949_mojibake) {
            preview.comment = Some(r);
            broken = true;
        }
        if let Some(r) = meta.lyrics.as_deref().and_then(try_repair_cp949_mojibake) {
            preview.lyrics = Some(r);
            broken = true;
        }

        if broken {
            meta.has_broken_korean = true;
            meta.repaired_preview = Some(preview);
        }

        // Extract cover art to cache for grid thumbnail & inspector preview
        let pic_opt = tag
            .get_picture_type(PictureType::CoverFront)
            .or_else(|| tag.pictures().first());

        if let Some(pic) = pic_opt {
            let bytes = pic.data();
            if !bytes.is_empty() {
                meta.has_cover_art = true;
                let mime_str = pic
                    .mime_type()
                    .map(|m| m.as_str().to_string())
                    .unwrap_or_else(|| "image/jpeg".to_string());
                let ext = pic
                    .mime_type()
                    .and_then(|m| m.ext())
                    .unwrap_or("jpg");
                meta.cover_mime = Some(mime_str);

                let cover_dest = cache.cover_path_for(&path_str, size_bytes, modified_ms, ext);
                if !cover_dest.exists() {
                    let _ = fs::write(&cover_dest, bytes);
                }
                if cover_dest.exists() {
                    let p = cover_dest.to_string_lossy().into_owned();
                    meta.cover_cache_path = Some(p.clone());
                    return (Some(p), meta);
                }
            }
        }
    }

    (None, meta)
}

pub fn read_raw_cover_snapshot(path: &Path) -> Option<RawCoverSnapshot> {
    let parse_opts = ParseOptions::new().parsing_mode(ParsingMode::Relaxed);
    let tagged = Probe::open(path).ok()?.options(parse_opts).read().ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    let pic = tag
        .get_picture_type(PictureType::CoverFront)
        .or_else(|| tag.pictures().first())?;
    if pic.data().is_empty() {
        return None;
    }
    Some(RawCoverSnapshot {
        mime: pic
            .mime_type()
            .map(|m| m.as_str().to_string())
            .unwrap_or_else(|| "image/jpeg".to_string()),
        bytes: pic.data().to_vec(),
    })
}

pub fn extract_cover_art_to_file(audio_path: &Path, dest_path: &Path) -> Result<(), String> {
    let snap = read_raw_cover_snapshot(audio_path)
        .ok_or_else(|| "내장된 앨범 커버 이미지가 없습니다.".to_string())?;
    fs::write(dest_path, &snap.bytes).map_err(|e| format!("커버 이미지 저장 실패: {}", e))
}

pub fn write_audio_metadata(
    path: &Path,
    patch: &MetadataPatch,
    preserve_mtime: bool,
    raw_cover_override: Option<Option<RawCoverSnapshot>>,
) -> Result<(), String> {
    // Pre-load replacement cover image bytes outside temp file closure if needed
    let cover_payload: Option<(MimeType, Vec<u8>)> = if let Some(Some(raw)) = &raw_cover_override {
        Some((MimeType::from_str(&raw.mime), raw.bytes.clone()))
    } else if let CoverArtPatch::SetFromPath(img_path) = &patch.cover_art {
        Some(load_cover_image_bytes(Path::new(img_path))?)
    } else {
        None
    };

    atomic_modify_file(path, preserve_mtime, true, |temp_path| {
        let parse_opts = ParseOptions::new().parsing_mode(ParsingMode::Relaxed);
        let mut tagged = Probe::open(temp_path)
            .map_err(|e| format!("오디오 열기 실패: {}", e))?
            .options(parse_opts)
            .read()
            .map_err(|e| format!("오디오 태그 파싱 실패: {}", e))?;

        if patch.strip_all_metadata {
            let tag_types: Vec<TagType> = tagged.tags().iter().map(|t| t.tag_type()).collect();
            for tt in tag_types {
                tagged.remove(tt);
            }
            tagged
                .save_to_path(temp_path, WriteOptions::default())
                .map_err(|e| format!("태그 삭제 저장 실패: {}", e))?;
            return Ok(());
        }

        let primary_type = tagged.primary_tag_type();
        if tagged.primary_tag().is_none() {
            // Migrate existing fallback tag (e.g., legacy ID3v1) into primary UTF-8 tag
            let migrated = if let Some(first) = tagged.first_tag() {
                let mut t = first.clone();
                t.re_map(primary_type);
                t
            } else {
                Tag::new(primary_type)
            };
            tagged.insert_tag(migrated);
        }

        // If repairing Korean encoding on MP3, drop legacy ID3v1 tag so Windows Explorer reads UTF-8 ID3v2 cleanly
        if patch.repair_korean_encoding && tagged.contains_tag_type(TagType::Id3v1) && primary_type != TagType::Id3v1 {
            tagged.remove(TagType::Id3v1);
        }

        let tag = tagged
            .primary_tag_mut()
            .ok_or_else(|| "기본 오디오 태그 컨테이너를 생성할 수 없습니다.".to_string())?;

        // Step 1: Optional CP949 -> UTF-8 repair before applying explicit field overrides
        if patch.repair_korean_encoding {
            repair_tag_item(tag, ItemKey::TrackTitle);
            repair_tag_item(tag, ItemKey::TrackArtist);
            repair_tag_item(tag, ItemKey::AlbumTitle);
            repair_tag_item(tag, ItemKey::AlbumArtist);
            repair_tag_item(tag, ItemKey::Composer);
            repair_tag_item(tag, ItemKey::Genre);
            repair_tag_item(tag, ItemKey::Comment);
            repair_tag_item(tag, ItemKey::Lyrics);
        }

        // Step 2: Apply FieldPatches
        apply_text_item(tag, ItemKey::TrackTitle, &patch.title);
        apply_text_item(tag, ItemKey::TrackArtist, &patch.artist);
        apply_text_item(tag, ItemKey::AlbumTitle, &patch.album);
        apply_text_item(tag, ItemKey::AlbumArtist, &patch.album_artist);
        apply_text_item(tag, ItemKey::Composer, &patch.composer);
        apply_text_item(tag, ItemKey::Genre, &patch.genre);
        apply_text_item(tag, ItemKey::Comment, &patch.comment);
        apply_text_item(tag, ItemKey::Lyrics, &patch.lyrics);

        match patch.track_number {
            FieldPatch::Set(v) => tag.set_track(v),
            FieldPatch::Clear => tag.remove_track(),
            FieldPatch::Keep => {}
        }
        match patch.track_total {
            FieldPatch::Set(v) => tag.set_track_total(v),
            FieldPatch::Clear => tag.remove_track_total(),
            FieldPatch::Keep => {}
        }
        match patch.disc_number {
            FieldPatch::Set(v) => tag.set_disk(v),
            FieldPatch::Clear => tag.remove_disk(),
            FieldPatch::Keep => {}
        }
        match patch.year {
            FieldPatch::Set(v) => tag.set_year(v),
            FieldPatch::Clear => tag.remove_year(),
            FieldPatch::Keep => {}
        }

        // Step 3: Cover Art
        if let Some(raw_opt) = &raw_cover_override {
            clear_all_pictures(tag);
            if let Some((mime, bytes)) = cover_payload {
                let pic = Picture::new_unchecked(PictureType::CoverFront, Some(mime), None, bytes);
                tag.push_picture(pic);
            }
            let _ = raw_opt;
        } else {
            match &patch.cover_art {
                CoverArtPatch::SetFromPath(_) => {
                    clear_all_pictures(tag);
                    if let Some((mime, bytes)) = cover_payload {
                        let pic =
                            Picture::new_unchecked(PictureType::CoverFront, Some(mime), None, bytes);
                        tag.push_picture(pic);
                    }
                }
                CoverArtPatch::Clear => {
                    clear_all_pictures(tag);
                }
                CoverArtPatch::Keep => {}
            }
        }

        tagged
            .save_to_path(temp_path, WriteOptions::default())
            .map_err(|e| format!("오디오 메타 저장 실패: {}", e))?;
        Ok(())
    })
}

fn repair_tag_item(tag: &mut Tag, key: ItemKey) {
    if let Some(val) = tag.get_string(&key).map(|s| s.to_string()) {
        if let Some(fixed) = try_repair_cp949_mojibake(&val) {
            tag.insert(TagItem::new(key, ItemValue::Text(fixed)));
        }
    }
}

fn apply_text_item(tag: &mut Tag, key: ItemKey, patch: &FieldPatch<String>) {
    match patch {
        FieldPatch::Set(val) => {
            if val.trim().is_empty() {
                tag.retain(|i| i.key() != &key);
            } else {
                tag.insert(TagItem::new(key, ItemValue::Text(val.clone())));
            }
        }
        FieldPatch::Clear => {
            tag.retain(|i| i.key() != &key);
        }
        FieldPatch::Keep => {}
    }
}

fn clear_all_pictures(tag: &mut Tag) {
    while !tag.pictures().is_empty() {
        tag.remove_picture(0);
    }
}

fn normalize_cover_image_bytes(raw: &[u8]) -> Result<(MimeType, &'static str, Vec<u8>), String> {
    if raw.is_empty() {
        return Err("이미지 데이터가 비어 있습니다.".to_string());
    }
    if raw.len() > MAX_COVER_IMAGE_BYTES {
        return Err("이미지 크기가 너무 큽니다 (최대 25MB).".to_string());
    }

    let detected = image::guess_format(raw).ok();
    match detected {
        Some(ImageFormat::Jpeg) => {
            image::load_from_memory_with_format(raw, ImageFormat::Jpeg)
                .map_err(|e| format!("유효하지 않은 JPEG 이미지입니다: {}", e))?;
            Ok((MimeType::Jpeg, "jpg", raw.to_vec()))
        }
        Some(ImageFormat::Png) => {
            image::load_from_memory_with_format(raw, ImageFormat::Png)
                .map_err(|e| format!("유효하지 않은 PNG 이미지입니다: {}", e))?;
            Ok((MimeType::Png, "png", raw.to_vec()))
        }
        _ => {
            // Convert WebP / TIFF / BMP / GIF / ICO to JPEG (or PNG if transparent) for universal player compatibility
            let img = image::load_from_memory(raw)
                .map_err(|e| format!("지원하지 않거나 손상된 이미지 형식입니다: {}", e))?;
            let mut out = Cursor::new(Vec::new());
            if img.color().has_alpha() {
                img.write_to(&mut out, ImageFormat::Png)
                    .map_err(|e| format!("커버 이미지 PNG 변환 실패: {}", e))?;
                Ok((MimeType::Png, "png", out.into_inner()))
            } else {
                img.to_rgb8()
                    .write_to(&mut out, ImageFormat::Jpeg)
                    .map_err(|e| format!("커버 이미지 JPEG 변환 실패: {}", e))?;
                Ok((MimeType::Jpeg, "jpg", out.into_inner()))
            }
        }
    }
}

fn load_cover_image_bytes(img_path: &Path) -> Result<(MimeType, Vec<u8>), String> {
    let raw = fs::read(img_path).map_err(|e| format!("커버 이미지 읽기 실패: {}", e))?;
    let (mime, _, bytes) = normalize_cover_image_bytes(&raw)?;
    Ok((mime, bytes))
}

pub fn stage_cover_bytes(cache: &CacheManager, raw: &[u8]) -> Result<String, String> {
    let (_, ext, final_bytes) = normalize_cover_image_bytes(raw)?;
    fs::create_dir_all(&cache.covers_dir)
        .map_err(|e| format!("커버 캐시 폴더 생성 실패: {}", e))?;

    let mut hasher = Sha256::new();
    hasher.update(&final_bytes);
    let hash = hex::encode(&hasher.finalize()[..16]);

    let dest = cache.covers_dir.join(format!("staged_{}.{}", hash, ext));
    if !dest.exists() {
        fs::write(&dest, &final_bytes)
            .map_err(|e| format!("임시 커버 이미지 저장 실패: {}", e))?;
    }
    Ok(dest.to_string_lossy().into_owned())
}

pub fn decode_data_image_url(data_url: &str) -> Result<Vec<u8>, String> {
    let trimmed = data_url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("data:image/") {
        return Err("유효한 data:image URL 형식이 아닙니다.".to_string());
    }
    let Some((header, payload)) = trimmed.split_once(',') else {
        return Err("손상된 data URL 형식입니다.".to_string());
    };
    if !header.to_ascii_lowercase().contains(";base64") {
        return Err("base64 인코딩된 data:image URL만 지원합니다.".to_string());
    }
    let compact: String = payload.chars().filter(|c| !c.is_whitespace()).collect();
    base64::engine::general_purpose::STANDARD
        .decode(compact.as_bytes())
        .map_err(|e| format!("이미지 base64 디코딩 실패: {}", e))
}

pub async fn stage_cover_from_url(cache: Arc<CacheManager>, raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err("이미지 URL을 입력해 주세요.".to_string());
    }

    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("data:") {
        let bytes = decode_data_image_url(trimmed)?;
        return tauri::async_runtime::spawn_blocking(move || stage_cover_bytes(&cache, &bytes))
            .await
            .map_err(|e| format!("커버 처리 태스크 오류: {}", e))?;
    }

    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("http:// 또는 https:// 로 시작하는 이미지 URL을 입력해 주세요.".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("HTTP 클라이언트 초기화 실패: {}", e))?;

    let resp = client
        .get(trimmed)
        .header(
            reqwest::header::ACCEPT,
            "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        )
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "이미지 서버 응답 시간이 초과되었습니다 (15초).".to_string()
            } else {
                format!("이미지 URL 요청 실패: {}", e)
            }
        })?;

    if !resp.status().is_success() {
        return Err(format!(
            "이미지를 가져올 수 없습니다 (HTTP {}).",
            resp.status().as_u16()
        ));
    }

    if let Some(ct) = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
    {
        let ct_lower = ct.to_ascii_lowercase();
        if ct_lower.starts_with("text/html") {
            return Err(
                "입력한 주소는 이미지가 아닌 웹페이지(HTML)입니다. 이미지의 직접 URL을 입력해 주세요."
                    .to_string(),
            );
        }
    }

    if let Some(len) = resp.content_length() {
        if len > MAX_COVER_IMAGE_BYTES as u64 {
            return Err("이미지 크기가 너무 큽니다 (최대 25MB).".to_string());
        }
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("이미지 다운로드 중 오류가 발생했습니다: {}", e))?;

    if bytes.len() > MAX_COVER_IMAGE_BYTES {
        return Err("이미지 크기가 너무 큽니다 (최대 25MB).".to_string());
    }

    let owned = bytes.to_vec();
    tauri::async_runtime::spawn_blocking(move || stage_cover_bytes(&cache, &owned))
        .await
        .map_err(|e| format!("커버 처리 태스크 오류: {}", e))?
}

enum ClipboardCoverResult {
    StagedPath(String),
    RemoteUrl(String),
}

pub async fn stage_cover_from_clipboard(cache: Arc<CacheManager>) -> Result<String, String> {
    let cache_for_blocking = Arc::clone(&cache);
    let lookup = tauri::async_runtime::spawn_blocking(move || -> Result<ClipboardCoverResult, String> {
        let mut clipboard = arboard::Clipboard::new()
            .map_err(|e| format!("클립보드에 접근할 수 없습니다: {}", e))?;

        // 1. Direct bitmap / screenshot / browser "Copy Image"
        if let Ok(img_data) = clipboard.get_image() {
            let width = u32::try_from(img_data.width)
                .map_err(|_| "클립보드 이미지 너비가 유효하지 않습니다.".to_string())?;
            let height = u32::try_from(img_data.height)
                .map_err(|_| "클립보드 이미지 높이가 유효하지 않습니다.".to_string())?;
            let rgba = RgbaImage::from_raw(width, height, img_data.bytes.into_owned())
                .ok_or_else(|| "클립보드 이미지 버퍼를 해석할 수 없습니다.".to_string())?;
            let mut png_buf = Cursor::new(Vec::new());
            image::DynamicImage::ImageRgba8(rgba)
                .write_to(&mut png_buf, ImageFormat::Png)
                .map_err(|e| format!("클립보드 이미지 PNG 인코딩 실패: {}", e))?;
            let staged = stage_cover_bytes(&cache_for_blocking, &png_buf.into_inner())?;
            return Ok(ClipboardCoverResult::StagedPath(staged));
        }

        // 2. Copied image file from Explorer / Finder
        if let Ok(files) = clipboard.get().file_list() {
            for file_path in files {
                if file_path.is_file() {
                    if let Ok(raw) = fs::read(&file_path) {
                        if let Ok(staged) = stage_cover_bytes(&cache_for_blocking, &raw) {
                            return Ok(ClipboardCoverResult::StagedPath(staged));
                        }
                    }
                }
            }
        }

        // 3. Copied image URL or data:image/... URI
        if let Ok(text) = clipboard.get_text() {
            let trimmed = text.trim();
            let lower = trimmed.to_ascii_lowercase();
            if lower.starts_with("data:image/") {
                let bytes = decode_data_image_url(trimmed)?;
                let staged = stage_cover_bytes(&cache_for_blocking, &bytes)?;
                return Ok(ClipboardCoverResult::StagedPath(staged));
            }
            if lower.starts_with("http://") || lower.starts_with("https://") {
                return Ok(ClipboardCoverResult::RemoteUrl(trimmed.to_string()));
            }
        }

        Err("클립보드에 이미지가 없습니다. 이미지나 스크린샷을 복사한 뒤 다시 시도해 주세요."
            .to_string())
    })
    .await
    .map_err(|e| format!("클립보드 읽기 태스크 오류: {}", e))??;

    match lookup {
        ClipboardCoverResult::StagedPath(path) => Ok(path),
        ClipboardCoverResult::RemoteUrl(url) => stage_cover_from_url(cache, &url).await,
    }
}
