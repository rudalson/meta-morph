use crate::cache::CacheManager;
use crate::models::{
    AudioKoreanRepairPreview, AudioMetadata, CoverArtPatch, FieldPatch, MetadataPatch,
};
use crate::utils::{atomic_modify_file, try_repair_cp949_mojibake};
use lofty::config::{ParseOptions, ParsingMode, WriteOptions};
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::prelude::*;
use lofty::probe::Probe;
use lofty::tag::{ItemValue, Tag, TagItem, TagType};
use std::fs;
use std::io::Cursor;
use std::path::Path;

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

fn load_cover_image_bytes(img_path: &Path) -> Result<(MimeType, Vec<u8>), String> {
    let raw = fs::read(img_path).map_err(|e| format!("커버 이미지 읽기 실패: {}", e))?;
    let ext = img_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    match ext.as_str() {
        "jpg" | "jpeg" => Ok((MimeType::Jpeg, raw)),
        "png" => Ok((MimeType::Png, raw)),
        _ => {
            // Convert WebP / TIFF / BMP to JPEG so MP3/M4A/FLAC players universally support it
            let img = image::load_from_memory(&raw)
                .map_err(|e| format!("커버 이미지 디코딩 실패: {}", e))?;
            let mut out = Cursor::new(Vec::new());
            img.to_rgb8()
                .write_to(&mut out, image::ImageFormat::Jpeg)
                .map_err(|e| format!("커버 이미지 JPEG 변환 실패: {}", e))?;
            Ok((MimeType::Jpeg, out.into_inner()))
        }
    }
}
