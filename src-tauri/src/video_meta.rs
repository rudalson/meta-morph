use crate::cache::CacheManager;
use crate::models::{ExifVisualMetadata, FieldPatch, MetadataPatch};
use crate::utils::{
    atomic_modify_file, hidden_command, is_ffmpeg_available, normalize_date_str,
    suggest_date_from_filename,
};
use lofty::prelude::*;
use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::OnceLock;

pub fn read_video_item(
    path: &Path,
    file_name: &str,
    size_bytes: u64,
    modified_ms: i64,
    cache: &CacheManager,
) -> (Option<String>, ExifVisualMetadata) {
    let mut meta = ExifVisualMetadata::default();
    let path_str = path.to_string_lossy();

    if is_ffmpeg_available() {
        parse_with_ffprobe(path, &mut meta);
    } else {
        parse_mp4_fallback_lofty(path, &mut meta);
    }

    if meta.date_taken.is_none() {
        meta.suggested_date_from_filename = suggest_date_from_filename(file_name);
    }

    let thumb_path = if is_ffmpeg_available() {
        ensure_video_thumbnail(path, &path_str, size_bytes, modified_ms, cache)
    } else {
        None
    };

    (thumb_path, meta)
}

fn parse_with_ffprobe(path: &Path, meta: &mut ExifVisualMetadata) {
    let output = hidden_command("ffprobe")
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(path)
        .output();

    let Ok(out) = output else {
        return;
    };
    if !out.status.success() {
        return;
    }
    let Ok(json) = serde_json::from_slice::<Value>(&out.stdout) else {
        return;
    };

    let mut all_tags: HashMap<String, String> = HashMap::new();

    if let Some(streams) = json.get("streams").and_then(|v| v.as_array()) {
        for stream in streams {
            if stream.get("codec_type").and_then(|v| v.as_str()) == Some("video") {
                if meta.width.is_none() {
                    meta.width = stream.get("width").and_then(|v| v.as_u64()).map(|v| v as u32);
                }
                if meta.height.is_none() {
                    meta.height = stream.get("height").and_then(|v| v.as_u64()).map(|v| v as u32);
                }
                if meta.video_codec.is_none() {
                    meta.video_codec = stream
                        .get("codec_name")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_uppercase());
                }
                if meta.frame_rate.is_none() {
                    if let Some(fps_raw) = stream.get("avg_frame_rate").and_then(|v| v.as_str()) {
                        meta.frame_rate = format_fps(fps_raw);
                    }
                }
            }
            if let Some(st_tags) = stream.get("tags").and_then(|v| v.as_object()) {
                for (k, v) in st_tags {
                    if let Some(s) = v.as_str() {
                        all_tags.entry(k.to_ascii_lowercase()).or_insert_with(|| s.to_string());
                    }
                }
            }
        }
    }

    if let Some(format) = json.get("format") {
        if let Some(dur_str) = format.get("duration").and_then(|v| v.as_str()) {
            if let Ok(secs) = dur_str.parse::<f64>() {
                meta.duration_secs = Some(secs);
            }
        }
        if let Some(fmt_tags) = format.get("tags").and_then(|v| v.as_object()) {
            for (k, v) in fmt_tags {
                if let Some(s) = v.as_str() {
                    all_tags.insert(k.to_ascii_lowercase(), s.to_string());
                }
            }
        }
    }

    let date_raw = all_tags
        .get("com.apple.quicktime.creationdate")
        .or_else(|| all_tags.get("creation_time"))
        .or_else(|| all_tags.get("date"));
    meta.date_taken = date_raw.and_then(|d| normalize_date_str(d));

    meta.make = all_tags
        .get("com.apple.quicktime.make")
        .or_else(|| all_tags.get("make"))
        .or_else(|| all_tags.get("com.android.manufacturer"))
        .cloned();

    meta.model = all_tags
        .get("com.apple.quicktime.model")
        .or_else(|| all_tags.get("model"))
        .or_else(|| all_tags.get("com.android.model"))
        .cloned();

    meta.lens_model = all_tags
        .get("com.apple.quicktime.lens_model")
        .or_else(|| all_tags.get("lens_model"))
        .cloned();

    meta.artist = all_tags
        .get("artist")
        .or_else(|| all_tags.get("author"))
        .or_else(|| all_tags.get("director"))
        .cloned();

    meta.copyright = all_tags.get("copyright").cloned();

    meta.description = all_tags
        .get("description")
        .or_else(|| all_tags.get("comment"))
        .or_else(|| all_tags.get("title"))
        .cloned();

    if let Some(loc) = all_tags
        .get("com.apple.quicktime.location.iso6709")
        .or_else(|| all_tags.get("location"))
    {
        if let Some((lat, lng, alt)) = parse_iso6709(loc) {
            meta.gps_lat = Some(lat);
            meta.gps_lng = Some(lng);
            meta.gps_alt = alt;
        }
    }
}

fn parse_mp4_fallback_lofty(path: &Path, meta: &mut ExifVisualMetadata) {
    if let Ok(tagged) = lofty::read_from_path(path) {
        let props = tagged.properties();
        let dur = props.duration().as_secs_f64();
        if dur > 0.0 {
            meta.duration_secs = Some(dur);
        }
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            meta.artist = tag.artist().map(|s| s.into_owned());
            meta.description = tag
                .comment()
                .or_else(|| tag.title())
                .map(|s| s.into_owned());
            meta.copyright = tag.get_string(&ItemKey::CopyrightMessage).map(|s| s.to_string());
        }
    }
}

fn format_fps(raw: &str) -> Option<String> {
    let parts: Vec<&str> = raw.split('/').collect();
    if parts.len() == 2 {
        let num: f64 = parts[0].parse().ok()?;
        let den: f64 = parts[1].parse().ok()?;
        if den > 0.0 && num > 0.0 {
            let fps = num / den;
            return Some(format!("{:.2} fps", fps).replace(".00 fps", " fps"));
        }
    }
    None
}

fn parse_iso6709(s: &str) -> Option<(f64, f64, Option<f64>)> {
    static RE_ISO: OnceLock<Regex> = OnceLock::new();
    let re = RE_ISO.get_or_init(|| {
        Regex::new(r"^(?P<lat>[+-]\d+(?:\.\d+)?)(?P<lng>[+-]\d+(?:\.\d+)?)(?P<alt>[+-]\d+(?:\.\d+)?)?")
            .unwrap()
    });
    let caps = re.captures(s.trim())?;
    let lat: f64 = caps["lat"].parse().ok()?;
    let lng: f64 = caps["lng"].parse().ok()?;
    let alt: Option<f64> = caps.name("alt").and_then(|m| m.as_str().parse().ok());
    Some((
        (lat * 1_000_000.0).round() / 1_000_000.0,
        (lng * 1_000_000.0).round() / 1_000_000.0,
        alt,
    ))
}

fn format_iso6709(lat: f64, lng: f64, alt: Option<f64>) -> String {
    match alt {
        Some(a) => format!("{:+09.5}{:+010.5}{:+.1}/", lat, lng, a),
        None => format!("{:+09.5}{:+010.5}/", lat, lng),
    }
}

fn ensure_video_thumbnail(
    path: &Path,
    path_str: &str,
    size_bytes: u64,
    modified_ms: i64,
    cache: &CacheManager,
) -> Option<String> {
    let dest = cache.thumbnail_path_for(path_str, size_bytes, modified_ms, "jpg");
    if dest.exists() {
        return Some(dest.to_string_lossy().into_owned());
    }

    // Try seeking to 0.5s first, fallback to 0.0s for very short clips
    let ok = hidden_command("ffmpeg")
        .args(["-y", "-ss", "0.5", "-i"])
        .arg(path)
        .args(["-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "4"])
        .arg(&dest)
        .output()
        .map(|o| o.status.success() && dest.exists())
        .unwrap_or(false);

    if !ok {
        let _ = hidden_command("ffmpeg")
            .args(["-y", "-i"])
            .arg(path)
            .args(["-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "4"])
            .arg(&dest)
            .output();
    }

    if dest.exists() {
        Some(dest.to_string_lossy().into_owned())
    } else {
        None
    }
}

pub fn write_video_metadata(
    path: &Path,
    patch: &MetadataPatch,
    preserve_mtime: bool,
) -> Result<(), String> {
    if !is_ffmpeg_available() {
        return Err("동영상 메타데이터 편집을 위해 시스템에 FFmpeg가 필요합니다.".to_string());
    }

    // Read current metadata so partial GPS updates work seamlessly
    let mut existing = ExifVisualMetadata::default();
    parse_with_ffprobe(path, &mut existing);

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mp4")
        .to_ascii_lowercase();

    atomic_modify_file(path, preserve_mtime, false, |temp_path| {
        // Remove empty placeholder created by NamedTempFile so ffmpeg writes fresh container
        let _ = fs::remove_file(temp_path);

        let mut cmd = hidden_command("ffmpeg");
        cmd.arg("-y").arg("-i").arg(path).args(["-map", "0", "-c", "copy"]);

        if ext == "mp4" || ext == "mov" {
            cmd.args(["-movflags", "use_metadata_tags"]);
        }

        if patch.strip_all_metadata {
            cmd.args(["-map_metadata", "-1"]);
        } else {
            cmd.args(["-map_metadata", "0"]);

            // Date Taken -> creation_time (ISO8601)
            match &patch.date_taken {
                FieldPatch::Set(val) => {
                    let norm = normalize_date_str(val).ok_or_else(|| {
                        format!("잘못된 날짜 형식입니다 (YYYY-MM-DD HH:MM:SS 필요): {}", val)
                    })?;
                    let iso = format!("{}Z", norm.replace(' ', "T"));
                    cmd.arg("-metadata").arg(format!("creation_time={}", iso));
                    if ext == "mov" || ext == "mp4" {
                        cmd.arg("-metadata")
                            .arg(format!("com.apple.quicktime.creationdate={}", norm.replace(' ', "T")));
                    }
                }
                FieldPatch::Clear => {
                    cmd.arg("-metadata").arg("creation_time=");
                    cmd.arg("-metadata").arg("com.apple.quicktime.creationdate=");
                }
                FieldPatch::Keep => {}
            }

            push_ffmpeg_meta(&mut cmd, "make", &patch.make);
            push_ffmpeg_meta(&mut cmd, "com.apple.quicktime.make", &patch.make);
            push_ffmpeg_meta(&mut cmd, "model", &patch.model);
            push_ffmpeg_meta(&mut cmd, "com.apple.quicktime.model", &patch.model);
            push_ffmpeg_meta(&mut cmd, "lens_model", &patch.lens_model);
            push_ffmpeg_meta(&mut cmd, "artist", &patch.visual_artist);
            push_ffmpeg_meta(&mut cmd, "copyright", &patch.copyright);
            push_ffmpeg_meta(&mut cmd, "description", &patch.description);
            push_ffmpeg_meta(&mut cmd, "comment", &patch.description);

            if patch.strip_gps
                || matches!(patch.gps_lat, FieldPatch::Clear)
                || matches!(patch.gps_lng, FieldPatch::Clear)
            {
                cmd.arg("-metadata").arg("location=");
                cmd.arg("-metadata")
                    .arg("com.apple.quicktime.location.ISO6709=");
            } else if matches!(patch.gps_lat, FieldPatch::Set(_))
                || matches!(patch.gps_lng, FieldPatch::Set(_))
                || matches!(patch.gps_alt, FieldPatch::Set(_))
            {
                let lat = match patch.gps_lat {
                    FieldPatch::Set(v) => Some(v),
                    FieldPatch::Keep => existing.gps_lat,
                    FieldPatch::Clear => None,
                };
                let lng = match patch.gps_lng {
                    FieldPatch::Set(v) => Some(v),
                    FieldPatch::Keep => existing.gps_lng,
                    FieldPatch::Clear => None,
                };
                let alt = match patch.gps_alt {
                    FieldPatch::Set(v) => Some(v),
                    FieldPatch::Keep => existing.gps_alt,
                    FieldPatch::Clear => None,
                };
                if let (Some(la), Some(ln)) = (lat, lng) {
                    let iso = format_iso6709(la, ln, alt);
                    cmd.arg("-metadata").arg(format!("location={}", iso));
                    cmd.arg("-metadata")
                        .arg(format!("com.apple.quicktime.location.ISO6709={}", iso));
                }
            }
        }

        cmd.arg(temp_path);

        let out = cmd.output().map_err(|e| format!("FFmpeg 실행 실패: {}", e))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(format!("동영상 메타 쓰기 실패: {}", stderr.lines().last().unwrap_or("알 수 없는 오류")));
        }
        Ok(())
    })
}

fn push_ffmpeg_meta(cmd: &mut std::process::Command, key: &str, patch: &FieldPatch<String>) {
    match patch {
        FieldPatch::Set(v) => {
            cmd.arg("-metadata").arg(format!("{}={}", key, v));
        }
        FieldPatch::Clear => {
            cmd.arg("-metadata").arg(format!("{}=", key));
        }
        FieldPatch::Keep => {}
    }
}
