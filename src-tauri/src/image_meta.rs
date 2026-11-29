use crate::cache::CacheManager;
use crate::models::{ExifVisualMetadata, FieldPatch, MetadataPatch};
use crate::utils::{
    atomic_modify_file, normalize_date_str, suggest_date_from_filename, to_exif_date_str,
    try_repair_cp949_mojibake,
};
use exif::{In, Reader as ExifReader, Tag as KamadakTag, Value as ExifValue};
use image::DynamicImage;
use little_exif::exif_tag::ExifTag;
use little_exif::ifd::ExifTagGroup;
use little_exif::metadata::Metadata as LittleMetadata;
use little_exif::rational::uR64;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;

pub fn read_image_item(
    path: &Path,
    file_name: &str,
    size_bytes: u64,
    modified_ms: i64,
    cache: &CacheManager,
) -> (Option<String>, ExifVisualMetadata) {
    let mut meta = ExifVisualMetadata::default();

    // 1. Fast header-only dimensions
    if let Ok((w, h)) = image::image_dimensions(path) {
        meta.width = Some(w);
        meta.height = Some(h);
    }

    // 2. Fast header-only EXIF read via kamadak-exif
    if let Ok(file) = File::open(path) {
        let mut buf = BufReader::new(file);
        if let Ok(exif) = ExifReader::new().read_from_container(&mut buf) {
            let date_raw = get_exif_utf8(&exif, KamadakTag::DateTimeOriginal)
                .or_else(|| get_exif_utf8(&exif, KamadakTag::DateTimeDigitized))
                .or_else(|| get_exif_utf8(&exif, KamadakTag::DateTime));
            meta.date_taken = date_raw.as_deref().and_then(normalize_date_str);

            meta.make = get_exif_utf8(&exif, KamadakTag::Make);
            meta.model = get_exif_utf8(&exif, KamadakTag::Model);
            meta.lens_model = get_exif_utf8(&exif, KamadakTag::LensModel);
            meta.artist = get_exif_utf8(&exif, KamadakTag::Artist);
            meta.copyright = get_exif_utf8(&exif, KamadakTag::Copyright);
            meta.description = get_exif_utf8(&exif, KamadakTag::ImageDescription)
                .or_else(|| get_user_comment(&exif));

            if let Some(f) = exif.get_field(KamadakTag::Orientation, In::PRIMARY) {
                meta.orientation = f.value.get_uint(0).map(|v| v as u16);
            }
            if let Some(f) = exif.get_field(KamadakTag::PhotographicSensitivity, In::PRIMARY) {
                meta.iso = f.value.get_uint(0);
            }
            if let Some(f) = exif.get_field(KamadakTag::FNumber, In::PRIMARY) {
                if let Some(r) = first_rational_f64(&f.value) {
                    meta.f_number = Some(format!("f/{:.1}", r));
                }
            }
            if let Some(f) = exif.get_field(KamadakTag::ExposureTime, In::PRIMARY) {
                meta.exposure_time = Some(f.display_value().with_unit(&exif).to_string());
            }
            if let Some(f) = exif.get_field(KamadakTag::FocalLength, In::PRIMARY) {
                if let Some(r) = first_rational_f64(&f.value) {
                    meta.focal_length = Some(format!("{:.0} mm", r));
                }
            }

            if meta.width.is_none() {
                meta.width = exif
                    .get_field(KamadakTag::PixelXDimension, In::PRIMARY)
                    .and_then(|f| f.value.get_uint(0));
            }
            if meta.height.is_none() {
                meta.height = exif
                    .get_field(KamadakTag::PixelYDimension, In::PRIMARY)
                    .and_then(|f| f.value.get_uint(0));
            }

            // GPS Coordinates
            if let (Some(lat), Some(lng)) = (
                parse_gps_coord(&exif, KamadakTag::GPSLatitude, KamadakTag::GPSLatitudeRef, "S"),
                parse_gps_coord(&exif, KamadakTag::GPSLongitude, KamadakTag::GPSLongitudeRef, "W"),
            ) {
                meta.gps_lat = Some(lat);
                meta.gps_lng = Some(lng);
            }
            if let Some(alt_field) = exif.get_field(KamadakTag::GPSAltitude, In::PRIMARY) {
                if let Some(mut alt) = first_rational_f64(&alt_field.value) {
                    let below_sea = exif
                        .get_field(KamadakTag::GPSAltitudeRef, In::PRIMARY)
                        .and_then(|r| r.value.get_uint(0))
                        .unwrap_or(0)
                        == 1;
                    if below_sea {
                        alt = -alt;
                    }
                    meta.gps_alt = Some((alt * 100.0).round() / 100.0);
                }
            }
        }
    }

    // 3. Suggest date from filename ONLY when EXIF shooting date is missing
    if meta.date_taken.is_none() {
        meta.suggested_date_from_filename = suggest_date_from_filename(file_name);
    }

    // 4. Generate or reuse 320px thumbnail
    let path_str = path.to_string_lossy();
    let thumb_path = ensure_image_thumbnail(
        path,
        &path_str,
        size_bytes,
        modified_ms,
        meta.orientation.unwrap_or(1),
        cache,
    );

    (thumb_path, meta)
}

fn ensure_image_thumbnail(
    path: &Path,
    path_str: &str,
    size_bytes: u64,
    modified_ms: i64,
    orientation: u16,
    cache: &CacheManager,
) -> Option<String> {
    let dest = cache.thumbnail_path_for(path_str, size_bytes, modified_ms, "jpg");
    if dest.exists() {
        return Some(dest.to_string_lossy().into_owned());
    }

    let img = image::open(path).ok()?;
    let oriented = apply_orientation(img, orientation);
    let thumb = oriented.thumbnail(320, 320);
    thumb.to_rgb8().save(&dest).ok()?;
    Some(dest.to_string_lossy().into_owned())
}

fn apply_orientation(img: DynamicImage, orientation: u16) -> DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

fn get_exif_utf8(exif: &exif::Exif, tag: KamadakTag) -> Option<String> {
    let field = exif.get_field(tag, In::PRIMARY)?;
    match &field.value {
        ExifValue::Ascii(vecs) => {
            for raw in vecs {
                let slice = raw
                    .iter()
                    .copied()
                    .take_while(|&b| b != 0)
                    .collect::<Vec<u8>>();
                if slice.is_empty() {
                    continue;
                }
                if let Ok(s) = std::str::from_utf8(&slice) {
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        if let Some(repaired) = try_repair_cp949_mojibake(trimmed) {
                            return Some(repaired);
                        }
                        return Some(trimmed.to_string());
                    }
                } else {
                    let (cow, _) = encoding_rs::EUC_KR.decode_without_bom_handling(&slice);
                    let trimmed = cow.trim();
                    if !trimmed.is_empty() {
                        return Some(trimmed.to_string());
                    }
                }
            }
            None
        }
        _ => {
            let s = field.display_value().to_string();
            let trimmed = s.trim().trim_matches('"').trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
    }
}

fn get_user_comment(exif: &exif::Exif) -> Option<String> {
    let field = exif.get_field(KamadakTag::UserComment, In::PRIMARY)?;
    if let ExifValue::Undefined(bytes, _) = &field.value {
        let payload = if bytes.len() >= 8
            && (bytes.starts_with(b"ASCII\0\0\0") || bytes.starts_with(b"UNICODE\0") || bytes.starts_with(b"\0\0\0\0\0\0\0\0"))
        {
            &bytes[8..]
        } else {
            bytes.as_slice()
        };
        let clean: Vec<u8> = payload.iter().copied().filter(|&b| b != 0).collect();
        if let Ok(s) = std::str::from_utf8(&clean) {
            let t = s.trim();
            if !t.is_empty() {
                return Some(t.to_string());
            }
        }
    }
    None
}

fn first_rational_f64(val: &ExifValue) -> Option<f64> {
    match val {
        ExifValue::Rational(v) if !v.is_empty() && v[0].denom != 0 => {
            Some(v[0].num as f64 / v[0].denom as f64)
        }
        ExifValue::SRational(v) if !v.is_empty() && v[0].denom != 0 => {
            Some(v[0].num as f64 / v[0].denom as f64)
        }
        _ => None,
    }
}

fn parse_gps_coord(
    exif: &exif::Exif,
    coord_tag: KamadakTag,
    ref_tag: KamadakTag,
    neg_ref: &str,
) -> Option<f64> {
    let field = exif.get_field(coord_tag, In::PRIMARY)?;
    let ExifValue::Rational(rats) = &field.value else {
        return None;
    };
    if rats.len() < 3 || rats[0].denom == 0 || rats[1].denom == 0 || rats[2].denom == 0 {
        return None;
    }

    let deg = rats[0].num as f64 / rats[0].denom as f64;
    let min = rats[1].num as f64 / rats[1].denom as f64;
    let sec = rats[2].num as f64 / rats[2].denom as f64;
    let mut decimal = deg + (min / 60.0) + (sec / 3600.0);

    if !decimal.is_finite() || (deg == 0.0 && min == 0.0 && sec == 0.0) {
        // Note: check if ref exists before rejecting 0,0
        if get_exif_utf8(exif, ref_tag).is_none() {
            return None;
        }
    }

    if let Some(r) = get_exif_utf8(exif, ref_tag) {
        if r.eq_ignore_ascii_case(neg_ref) {
            decimal = -decimal;
        }
    }

    Some((decimal * 1_000_000.0).round() / 1_000_000.0)
}

fn decimal_to_dms_rationals(coord: f64) -> Vec<uR64> {
    let abs = coord.abs();
    let deg = abs.floor() as u32;
    let min_full = (abs - deg as f64) * 60.0;
    let min = min_full.floor() as u32;
    let sec = (min_full - min as f64) * 60.0;
    let sec_num = (sec * 10_000.0).round() as u32;

    vec![
        uR64 {
            nominator: deg,
            denominator: 1,
        },
        uR64 {
            nominator: min,
            denominator: 1,
        },
        uR64 {
            nominator: sec_num,
            denominator: 10_000,
        },
    ]
}

pub fn write_image_metadata(
    path: &Path,
    patch: &MetadataPatch,
    preserve_mtime: bool,
) -> Result<(), String> {
    // Read existing GPS in case only one of lat/lng was modified
    let existing_gps = {
        if let Ok(file) = File::open(path) {
            let mut buf = BufReader::new(file);
            if let Ok(exif) = ExifReader::new().read_from_container(&mut buf) {
                let lat = parse_gps_coord(
                    &exif,
                    KamadakTag::GPSLatitude,
                    KamadakTag::GPSLatitudeRef,
                    "S",
                );
                let lng = parse_gps_coord(
                    &exif,
                    KamadakTag::GPSLongitude,
                    KamadakTag::GPSLongitudeRef,
                    "W",
                );
                (lat, lng)
            } else {
                (None, None)
            }
        } else {
            (None, None)
        }
    };

    atomic_modify_file(path, preserve_mtime, true, |temp_path| {
        if patch.strip_all_metadata {
            LittleMetadata::file_clear_metadata(temp_path)
                .map_err(|e| format!("전체 EXIF 삭제 실패: {}", e))?;
            let _ = LittleMetadata::file_clear_app12_segment(temp_path);
            let _ = LittleMetadata::file_clear_app13_segment(temp_path);
            return Ok(());
        }

        let mut meta = LittleMetadata::new_from_path(temp_path).unwrap_or_else(|_| LittleMetadata::new());

        // Date Taken
        match &patch.date_taken {
            FieldPatch::Set(val) => {
                let exif_dt = to_exif_date_str(val)
                    .ok_or_else(|| format!("잘못된 날짜 형식입니다 (YYYY-MM-DD HH:MM:SS 필요): {}", val))?;
                meta.set_tag(ExifTag::DateTimeOriginal(exif_dt.clone()));
                meta.set_tag(ExifTag::CreateDate(exif_dt));
            }
            FieldPatch::Clear => {
                meta.remove_tag_by_hex_group(0x9003, ExifTagGroup::EXIF);
                meta.remove_tag_by_hex_group(0x9004, ExifTagGroup::EXIF);
                meta.remove_tag_by_hex_group(0x0132, ExifTagGroup::GENERIC);
            }
            FieldPatch::Keep => {}
        }

        // Device Make & Model & Lens
        apply_string_tag(&mut meta, &patch.make, ExifTag::Make, 0x010f, ExifTagGroup::GENERIC);
        apply_string_tag(&mut meta, &patch.model, ExifTag::Model, 0x0110, ExifTagGroup::GENERIC);
        apply_string_tag(&mut meta, &patch.lens_model, ExifTag::LensModel, 0xa434, ExifTagGroup::EXIF);
        apply_string_tag(&mut meta, &patch.visual_artist, ExifTag::Artist, 0x013b, ExifTagGroup::GENERIC);
        apply_string_tag(&mut meta, &patch.copyright, ExifTag::Copyright, 0x8298, ExifTagGroup::GENERIC);
        apply_string_tag(
            &mut meta,
            &patch.description,
            ExifTag::ImageDescription,
            0x010e,
            ExifTagGroup::GENERIC,
        );

        // GPS Handling
        if patch.strip_gps
            || matches!(patch.gps_lat, FieldPatch::Clear)
            || matches!(patch.gps_lng, FieldPatch::Clear)
        {
            clear_all_gps_tags(&mut meta);
        } else {
            let next_lat = match patch.gps_lat {
                FieldPatch::Set(v) => Some(v),
                FieldPatch::Keep => existing_gps.0,
                FieldPatch::Clear => None,
            };
            let next_lng = match patch.gps_lng {
                FieldPatch::Set(v) => Some(v),
                FieldPatch::Keep => existing_gps.1,
                FieldPatch::Clear => None,
            };

            if matches!(patch.gps_lat, FieldPatch::Set(_))
                || matches!(patch.gps_lng, FieldPatch::Set(_))
            {
                if let (Some(lat), Some(lng)) = (next_lat, next_lng) {
                    meta.set_tag(ExifTag::GPSVersionID(vec![2, 3, 0, 0]));
                    meta.set_tag(ExifTag::GPSLatitudeRef(
                        if lat >= 0.0 { "N" } else { "S" }.to_string(),
                    ));
                    meta.set_tag(ExifTag::GPSLatitude(decimal_to_dms_rationals(lat)));
                    meta.set_tag(ExifTag::GPSLongitudeRef(
                        if lng >= 0.0 { "E" } else { "W" }.to_string(),
                    ));
                    meta.set_tag(ExifTag::GPSLongitude(decimal_to_dms_rationals(lng)));
                }
            }

            match patch.gps_alt {
                FieldPatch::Set(alt) => {
                    let abs_alt = (alt.abs() * 100.0).round() as u32;
                    meta.set_tag(ExifTag::GPSAltitudeRef(vec![if alt < 0.0 { 1 } else { 0 }]));
                    meta.set_tag(ExifTag::GPSAltitude(vec![uR64 {
                        nominator: abs_alt,
                        denominator: 100,
                    }]));
                }
                FieldPatch::Clear => {
                    meta.remove_tag_by_hex_group(0x0005, ExifTagGroup::GPS);
                    meta.remove_tag_by_hex_group(0x0006, ExifTagGroup::GPS);
                }
                FieldPatch::Keep => {}
            }
        }

        meta.write_to_file(temp_path)
            .map_err(|e| format!("EXIF 기록 실패: {}", e))?;
        Ok(())
    })
}

fn apply_string_tag<F>(
    meta: &mut LittleMetadata,
    patch: &FieldPatch<String>,
    builder: F,
    hex: u16,
    group: ExifTagGroup,
) where
    F: FnOnce(String) -> ExifTag,
{
    match patch {
        FieldPatch::Set(v) => {
            if v.trim().is_empty() {
                meta.remove_tag_by_hex_group(hex, group);
            } else {
                meta.set_tag(builder(v.clone()));
            }
        }
        FieldPatch::Clear => {
            meta.remove_tag_by_hex_group(hex, group);
        }
        FieldPatch::Keep => {}
    }
}

fn clear_all_gps_tags(meta: &mut LittleMetadata) {
    for hex in 0x0000u16..=0x001fu16 {
        meta.remove_tag_by_hex_group(hex, ExifTagGroup::GPS);
    }
    meta.remove_tag_by_hex_group(0x8825, ExifTagGroup::GENERIC);
}
