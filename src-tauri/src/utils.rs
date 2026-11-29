use chrono::{NaiveDate, NaiveDateTime, NaiveTime};
use encoding_rs::EUC_KR;
use regex::Regex;
use std::fs::{self, File, FileTimes};
use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;
use tempfile::Builder;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
pub const CREATE_NO_WINDOW: u32 = 0x08000000;

pub fn hidden_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub fn is_ffmpeg_available() -> bool {
    static AVAILABLE: OnceLock<bool> = OnceLock::new();
    *AVAILABLE.get_or_init(|| {
        hidden_command("ffmpeg")
            .arg("-version")
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    })
}

/// Detects CP949 / EUC-KR bytes mistakenly stored as ISO-8859-1 (Latin-1) in legacy MP3 tags
/// and returns the clean UTF-8 Hangul string when valid.
pub fn try_repair_cp949_mojibake(input: &str) -> Option<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }

    // If it already contains valid Hangul syllables or chars > U+00FF, it's already Unicode.
    let mut has_high_latin1 = false;
    let mut raw_bytes = Vec::with_capacity(input.len());

    for ch in input.chars() {
        let code = ch as u32;
        if (0xAC00..=0xD7A3).contains(&code) || code > 0xFF {
            return None;
        }
        if code >= 0x80 {
            has_high_latin1 = true;
        }
        raw_bytes.push(code as u8);
    }

    if !has_high_latin1 {
        return None;
    }

    let Some(decoded) = EUC_KR.decode_without_bom_handling_and_without_replacement(&raw_bytes) else {
        return None;
    };

    let repaired = decoded.into_owned();
    let hangul_count = repaired
        .chars()
        .filter(|&c| ('\u{AC00}'..='\u{D7A3}').contains(&c))
        .count();

    if hangul_count > 0 && repaired != input {
        Some(repaired)
    } else {
        None
    }
}

/// Extracts a suggested shooting date ("YYYY-MM-DD HH:MM:SS") from common filename patterns
/// (KakaoTalk, Screenshots, Android/iPhone IMG_/VID_/PXL_, date-prefixed names) without applying it.
pub fn suggest_date_from_filename(file_name: &str) -> Option<String> {
    static RE_DATETIME_SEP: OnceLock<Regex> = OnceLock::new();
    static RE_DATETIME_COMPACT: OnceLock<Regex> = OnceLock::new();
    static RE_DATE_ONLY: OnceLock<Regex> = OnceLock::new();
    static RE_UNIX_MS: OnceLock<Regex> = OnceLock::new();

    let stem = Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name);

    // 1. YYYY[-_.]MM[-_.]DD[T _-]HH[-_.:]MM[-_.:]SS
    let re1 = RE_DATETIME_SEP.get_or_init(|| {
        Regex::new(r"(?x)
            (?P<y>19[7-9]\d|20[0-4]\d)
            [-_.]
            (?P<m>0[1-9]|1[0-2])
            [-_.]
            (?P<d>0[1-9]|[12]\d|3[01])
            [T\s_-]+
            (?P<H>[01]\d|2[0-3])
            [-_.:]
            (?P<M>[0-5]\d)
            [-_.:]
            (?P<S>[0-5]\d)
        ")
        .unwrap()
    });

    if let Some(caps) = re1.captures(stem) {
        if let Some(dt) = build_valid_dt(&caps["y"], &caps["m"], &caps["d"], &caps["H"], &caps["M"], &caps["S"]) {
            return Some(dt);
        }
    }

    // 2. YYYYMMDD[_-]HHMMSS (e.g. KakaoTalk_20250815_142210123, IMG_20250815_142210, Screenshot_20250815-142210)
    let re2 = RE_DATETIME_COMPACT.get_or_init(|| {
        Regex::new(r"(?x)
            (?:^|[^0-9])
            (?P<y>19[7-9]\d|20[0-4]\d)
            (?P<m>0[1-9]|1[0-2])
            (?P<d>0[1-9]|[12]\d|3[01])
            [_\s-]?
            (?P<H>[01]\d|2[0-3])
            (?P<M>[0-5]\d)
            (?P<S>[0-5]\d)
        ")
        .unwrap()
    });

    if let Some(caps) = re2.captures(stem) {
        if let Some(dt) = build_valid_dt(&caps["y"], &caps["m"], &caps["d"], &caps["H"], &caps["M"], &caps["S"]) {
            return Some(dt);
        }
    }

    // 3. Date-only YYYY[-_.]?MM[-_.]?DD
    let re3 = RE_DATE_ONLY.get_or_init(|| {
        Regex::new(r"(?:^|[^0-9])(?P<y>19[7-9]\d|20[0-4]\d)[-_.]?(?P<m>0[1-9]|1[0-2])[-_.]?(?P<d>0[1-9]|[12]\d|3[01])(?:$|[^0-9])")
            .unwrap()
    });

    if let Some(caps) = re3.captures(stem) {
        if let Some(dt) = build_valid_dt(&caps["y"], &caps["m"], &caps["d"], "00", "00", "00") {
            return Some(dt);
        }
    }

    // 4. 13-digit Unix epoch ms (e.g. KakaoTalk_Photo_1723700000000 or 1723700000000.jpg)
    let re4 = RE_UNIX_MS.get_or_init(|| Regex::new(r"(?:^|[^0-9])(?P<ms>1[5-9]\d{11})(?:$|[^0-9])").unwrap());
    if let Some(caps) = re4.captures(stem) {
        if let Ok(ms) = caps["ms"].parse::<i64>() {
            if let Some(dt) = chrono::DateTime::from_timestamp_millis(ms) {
                let local = dt.with_timezone(&chrono::Local);
                return Some(local.format("%Y-%m-%d %H:%M:%S").to_string());
            }
        }
    }

    None
}

fn build_valid_dt(y: &str, m: &str, d: &str, hh: &str, mm: &str, ss: &str) -> Option<String> {
    let year: i32 = y.parse().ok()?;
    let month: u32 = m.parse().ok()?;
    let day: u32 = d.parse().ok()?;
    let hour: u32 = hh.parse().ok()?;
    let min: u32 = mm.parse().ok()?;
    let sec: u32 = ss.parse().ok()?;

    let date = NaiveDate::from_ymd_opt(year, month, day)?;
    let time = NaiveTime::from_hms_opt(hour, min, sec)?;
    let dt = NaiveDateTime::new(date, time);
    Some(dt.format("%Y-%m-%d %H:%M:%S").to_string())
}

/// Normalizes EXIF date strings ("YYYY:MM:DD HH:MM:SS" or ISO8601) into "YYYY-MM-DD HH:MM:SS".
pub fn normalize_date_str(raw: &str) -> Option<String> {
    let s = raw.trim().trim_matches('\0').trim();
    if s.is_empty() || s.starts_with("0000") {
        return None;
    }

    // Handle "YYYY:MM:DD HH:MM:SS"
    if s.len() >= 19 && s.as_bytes().get(4) == Some(&b':') && s.as_bytes().get(7) == Some(&b':') {
        let mut normalized = s[..19].to_string();
        normalized.replace_range(4..5, "-");
        normalized.replace_range(7..8, "-");
        if NaiveDateTime::parse_from_str(&normalized, "%Y-%m-%d %H:%M:%S").is_ok() {
            return Some(normalized);
        }
    }

    // Handle ISO 8601 (e.g. "2025-08-15T14:22:10.000000Z" from MP4/MKV creation_time)
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
        return Some(dt.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M:%S").to_string());
    }

    // Handle "YYYY-MM-DD HH:MM:SS" or "YYYY-MM-DD HH:MM"
    let replaced = s.replace('T', " ");
    if replaced.len() >= 19 {
        if let Ok(dt) = NaiveDateTime::parse_from_str(&replaced[..19], "%Y-%m-%d %H:%M:%S") {
            return Some(dt.format("%Y-%m-%d %H:%M:%S").to_string());
        }
    }
    if replaced.len() == 16 {
        if let Ok(dt) = NaiveDateTime::parse_from_str(&replaced, "%Y-%m-%d %H:%M") {
            return Some(dt.format("%Y-%m-%d %H:%M:%S").to_string());
        }
    }
    if replaced.len() == 10 {
        if let Ok(d) = NaiveDate::parse_from_str(&replaced, "%Y-%m-%d") {
            return Some(format!("{} 00:00:00", d.format("%Y-%m-%d")));
        }
    }

    None
}

/// Converts "YYYY-MM-DD HH:MM:SS" (or "YYYY-MM-DDTHH:MM") to EXIF format "YYYY:MM:DD HH:MM:SS".
pub fn to_exif_date_str(input: &str) -> Option<String> {
    let norm = normalize_date_str(input)?;
    let mut exif_fmt = norm;
    exif_fmt.replace_range(4..5, ":");
    exif_fmt.replace_range(7..8, ":");
    Some(exif_fmt)
}

/// Atomically modifies a file by staging a copy in the same directory, applying `mutator`,
/// persisting over the original path, and optionally restoring original OS `mtime` & `atime`.
pub fn atomic_modify_file<F>(
    target_path: &Path,
    preserve_mtime: bool,
    copy_original_first: bool,
    mutator: F,
) -> Result<(), String>
where
    F: FnOnce(&Path) -> Result<(), String>,
{
    let orig_meta = fs::metadata(target_path).map_err(|e| format!("메타 조회 실패: {}", e))?;
    let orig_atime = orig_meta.accessed().ok();
    let orig_mtime = orig_meta.modified().ok();

    let parent = target_path
        .parent()
        .ok_or_else(|| "상위 디렉토리를 찾을 수 없습니다.".to_string())?;
    let ext = target_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("tmp");

    let temp_file = Builder::new()
        .prefix(".metaeditor_tmp_")
        .suffix(&format!(".{}", ext))
        .tempfile_in(parent)
        .map_err(|e| format!("임시 파일 생성 실패: {}", e))?;

    let (_, temp_path) = temp_file
        .keep()
        .map_err(|e| format!("임시 파일 유지 실패: {}", e))?;

    if copy_original_first {
        if let Err(e) = fs::copy(target_path, &temp_path) {
            let _ = fs::remove_file(&temp_path);
            return Err(format!("임시 복제 실패: {}", e));
        }
    }

    if let Err(err) = mutator(&temp_path) {
        let _ = fs::remove_file(&temp_path);
        return Err(err);
    }

    if let Err(e) = fs::rename(&temp_path, target_path) {
        // Fallback on Windows if rename collides with antivirus/indexer handle briefly
        if fs::copy(&temp_path, target_path).is_err() {
            let _ = fs::remove_file(&temp_path);
            return Err(format!("원본 교체 실패: {}", e));
        }
        let _ = fs::remove_file(&temp_path);
    }

    if preserve_mtime {
        if let Ok(f) = File::options().write(true).open(target_path) {
            let mut times = FileTimes::new();
            if let Some(at) = orig_atime {
                times = times.set_accessed(at);
            }
            if let Some(mt) = orig_mtime {
                times = times.set_modified(mt);
            }
            let _ = f.set_times(times);
        }
    }

    Ok(())
}

pub fn sanitize_filename_component(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect::<String>()
        .trim()
        .to_string()
}
