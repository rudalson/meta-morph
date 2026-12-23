use crate::audio_meta::{decode_data_image_url, stage_cover_bytes, stage_cover_from_url};
use crate::batch::{
    apply_filename_to_meta, apply_meta_to_filename, apply_metadata_patch,
    batch_auto_track_numbers, batch_shift_dates,
};
use crate::cache::CacheManager;
use crate::models::{CoverArtPatch, FieldPatch, MetadataPatch};
use crate::scanner::scan_directory;
use crate::undo::UndoManager;
use crate::utils::{hidden_command, is_ffmpeg_available, suggest_date_from_filename, try_repair_cp949_mojibake};
use base64::Engine;
use encoding_rs::EUC_KR;
use image::{ImageBuffer, ImageFormat, Rgb};
use std::fs;
use std::io::Cursor;
use std::sync::Arc;
use std::time::{Duration, SystemTime};
use tempfile::tempdir;

#[test]
fn test_cp949_mojibake_repair_and_filename_date_suggestion() {
    // Encode "이수영 - 라라라" as EUC-KR bytes, then misinterpret each byte as Latin-1 char
    let (cp949_bytes, _, _) = EUC_KR.encode("이수영 - 라라라");
    let mojibake: String = cp949_bytes.iter().map(|&b| b as char).collect();

    let repaired = try_repair_cp949_mojibake(&mojibake);
    assert_eq!(repaired.as_deref(), Some("이수영 - 라라라"));

    // Valid UTF-8 Korean must NOT be falsely flagged
    assert_eq!(try_repair_cp949_mojibake("아이유 - 밤편지"), None);

    // Filename date suggestion checks (KakaoTalk, Screenshot, Camera)
    assert_eq!(
        suggest_date_from_filename("KakaoTalk_20250815_142210123.jpg").as_deref(),
        Some("2025-08-15 14:22:10")
    );
    assert_eq!(
        suggest_date_from_filename("Screenshot_2024-12-31-23-59-05.png").as_deref(),
        Some("2024-12-31 23:59:05")
    );
}

#[test]
fn test_jpeg_exif_gps_timeshift_mtime_and_undo() {
    let dir = tempdir().expect("tempdir");
    let cache = CacheManager::new().expect("cache");
    let undo = UndoManager::new();

    let img_path = dir.path().join("KakaoTalk_20250815_142210.jpg");
    let img: ImageBuffer<Rgb<u8>, Vec<u8>> =
        ImageBuffer::from_fn(64, 48, |x, y| Rgb([(x * 3) as u8, (y * 4) as u8, 180]));
    img.save(&img_path).expect("save sample jpg");

    // Set a historical mtime in the past to verify mtime preservation
    let past_time = SystemTime::now() - Duration::from_secs(86_400 * 30);
    {
        let f = fs::File::options().write(true).open(&img_path).unwrap();
        f.set_times(fs::FileTimes::new().set_modified(past_time)).unwrap();
    }
    let orig_mtime = fs::metadata(&img_path).unwrap().modified().unwrap();

    // 1. Scan directory -> EXIF date is empty, filename suggestion must be populated
    let scan = scan_directory(&dir.path().to_string_lossy(), false, &cache).expect("scan");
    assert_eq!(scan.items.len(), 1);
    let item = &scan.items[0];
    assert_eq!(item.visual.as_ref().unwrap().date_taken, None);
    assert_eq!(
        item.visual
            .as_ref()
            .unwrap()
            .suggested_date_from_filename
            .as_deref(),
        Some("2025-08-15 14:22:10")
    );

    // 2. Write EXIF (Date, Make, Model, Korean Description, GPS Namsan Tower) with preserve_mtime = true
    let mut patch = MetadataPatch::default();
    patch.date_taken = FieldPatch::Set("2025-08-15 14:22:10".to_string());
    patch.make = FieldPatch::Set("Canon".to_string());
    patch.model = FieldPatch::Set("EOS R5".to_string());
    patch.description = FieldPatch::Set("서울 남산타워 야경".to_string());
    patch.gps_lat = FieldPatch::Set(37.551169);
    patch.gps_lng = FieldPatch::Set(126.988227);

    let path_str = img_path.to_string_lossy().into_owned();
    let res = apply_metadata_patch(std::slice::from_ref(&path_str), &patch, true, &cache, &undo);
    assert_eq!(res.success_count, 1, "errors: {:?}", res.errors);

    let updated = &res.updated_items[0];
    let v = updated.visual.as_ref().unwrap();
    assert_eq!(v.date_taken.as_deref(), Some("2025-08-15 14:22:10"));
    assert_eq!(v.make.as_deref(), Some("Canon"));
    assert_eq!(v.model.as_deref(), Some("EOS R5"));
    assert_eq!(v.description.as_deref(), Some("서울 남산타워 야경"));
    assert!((v.gps_lat.unwrap() - 37.551169).abs() < 0.001);
    assert!((v.gps_lng.unwrap() - 126.988227).abs() < 0.001);

    // Verify mtime was preserved!
    let after_mtime = fs::metadata(&img_path).unwrap().modified().unwrap();
    let diff = after_mtime
        .duration_since(orig_mtime)
        .or_else(|e| Ok::<Duration, ()>(e.duration()))
        .unwrap();
    assert!(diff.as_secs() < 2, "mtime was not preserved!");

    // 3. Test Batch Time Shift (+9 hours = +540 minutes -> 2025-08-15 23:22:10)
    let shift_res = batch_shift_dates(std::slice::from_ref(&path_str), 540, true, &cache, &undo);
    assert_eq!(shift_res.success_count, 1);
    assert_eq!(
        shift_res.updated_items[0]
            .visual
            .as_ref()
            .unwrap()
            .date_taken
            .as_deref(),
        Some("2025-08-15 23:22:10")
    );

    // 4. Test Undo (reverts +9h shift back to 14:22:10)
    let undo_res = undo.undo_last(&cache).expect("undo shift");
    assert_eq!(
        undo_res.updated_items[0]
            .visual
            .as_ref()
            .unwrap()
            .date_taken
            .as_deref(),
        Some("2025-08-15 14:22:10")
    );

    // 5. Test Privacy Strip GPS
    let mut strip_patch = MetadataPatch::default();
    strip_patch.strip_gps = true;
    let strip_res = apply_metadata_patch(std::slice::from_ref(&path_str), &strip_patch, true, &cache, &undo);
    assert_eq!(strip_res.updated_items[0].visual.as_ref().unwrap().gps_lat, None);
    assert_eq!(
        strip_res.updated_items[0].visual.as_ref().unwrap().make.as_deref(),
        Some("Canon")
    );
}

#[test]
fn test_mp3_and_mp4_end_to_end_when_ffmpeg_present() {
    if !is_ffmpeg_available() {
        return;
    }

    let dir = tempdir().expect("tempdir");
    let cache = CacheManager::new().expect("cache");
    let undo = UndoManager::new();

    // Generate real MP3 & MP4 via ffmpeg + cover image
    let mp3_path = dir.path().join("IU - 밤편지.mp3");
    let mp4_path = dir.path().join("clip_20250505_120000.mp4");
    let cover_path = dir.path().join("cover.png");

    let cover_img: ImageBuffer<Rgb<u8>, Vec<u8>> =
        ImageBuffer::from_fn(100, 100, |_, _| Rgb([99, 102, 241]));
    cover_img.save(&cover_path).unwrap();

    assert!(hidden_command("ffmpeg")
        .args([
            "-y",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1",
            "-c:a",
            "libmp3lame",
            "-q:a",
            "4",
        ])
        .arg(&mp3_path)
        .output()
        .unwrap()
        .status
        .success());

    assert!(hidden_command("ffmpeg")
        .args([
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=navy:s=160x120:d=1",
            "-pix_fmt",
            "yuv420p",
        ])
        .arg(&mp4_path)
        .output()
        .unwrap()
        .status
        .success());

    // Remove cover.png from media scan dir by moving it to parent temp file
    let external_cover = std::env::temp_dir().join("metamorph_test_cover.png");
    fs::rename(&cover_path, &external_cover).unwrap();

    // 1. Scan MP3 + MP4
    let scan = scan_directory(&dir.path().to_string_lossy(), false, &cache).unwrap();
    assert_eq!(scan.items.len(), 2);

    // 2. Extract Filename -> Metadata on MP3 ("{artist} - {title}")
    let mp3_items: Vec<_> = scan.items.iter().filter(|i| i.extension == "mp3").cloned().collect();
    let ext_res = apply_filename_to_meta(&mp3_items, "{artist} - {title}", true, &cache, &undo).unwrap();
    assert_eq!(ext_res.success_count, 1);
    assert_eq!(ext_res.updated_items[0].audio.as_ref().unwrap().artist.as_deref(), Some("IU"));
    assert_eq!(ext_res.updated_items[0].audio.as_ref().unwrap().title.as_deref(), Some("밤편지"));

    // 3. Edit MP3 Album, Composer, Lyrics & Cover Art + Auto Track Number
    let mp3_str = mp3_path.to_string_lossy().into_owned();
    let mut a_patch = MetadataPatch::default();
    a_patch.album = FieldPatch::Set("Palette".to_string());
    a_patch.composer = FieldPatch::Set("제휘, 김희원".to_string());
    a_patch.lyrics = FieldPatch::Set("이 밤 그날의 반딧불을 당신의 창 가까이 보낼게요".to_string());
    a_patch.cover_art = CoverArtPatch::SetFromPath(external_cover.to_string_lossy().into_owned());

    let save_mp3 = apply_metadata_patch(std::slice::from_ref(&mp3_str), &a_patch, true, &cache, &undo);
    assert_eq!(save_mp3.success_count, 1, "mp3 errors: {:?}", save_mp3.errors);
    let au = save_mp3.updated_items[0].audio.as_ref().unwrap();
    assert!(au.has_cover_art);
    assert_eq!(au.album.as_deref(), Some("Palette"));
    assert_eq!(au.composer.as_deref(), Some("제휘, 김희원"));

    let trk_res = batch_auto_track_numbers(std::slice::from_ref(&mp3_str), 1, true, Some(1), true, &cache, &undo);
    assert_eq!(trk_res.updated_items[0].audio.as_ref().unwrap().track_number, Some(1));

    // 4. Pattern Rename Metadata -> Filename ("{track} - {artist} - {title}") + Undo Rename!
    let ren_res = apply_meta_to_filename(&trk_res.updated_items, "{track} - {artist} - {title}", &cache, &undo);
    assert_eq!(ren_res.success_count, 1);
    assert_eq!(ren_res.updated_items[0].file_name, "01 - IU - 밤편지.mp3");

    let undo_ren = undo.undo_last(&cache).unwrap();
    assert_eq!(undo_ren.updated_items[0].file_name, "IU - 밤편지.mp3");

    // 5. Edit MP4 Video Metadata (Date, Device, GPS) losslessly
    let mp4_str = mp4_path.to_string_lossy().into_owned();
    let mut v_patch = MetadataPatch::default();
    v_patch.date_taken = FieldPatch::Set("2025-05-05 12:00:00".to_string());
    v_patch.make = FieldPatch::Set("Apple".to_string());
    v_patch.model = FieldPatch::Set("iPhone 16 Pro".to_string());
    v_patch.gps_lat = FieldPatch::Set(35.158698);
    v_patch.gps_lng = FieldPatch::Set(129.160384);

    let save_mp4 = apply_metadata_patch(std::slice::from_ref(&mp4_str), &v_patch, true, &cache, &undo);
    assert_eq!(save_mp4.success_count, 1, "mp4 errors: {:?}", save_mp4.errors);
    let vm = save_mp4.updated_items[0].visual.as_ref().unwrap();
    assert_eq!(vm.make.as_deref(), Some("Apple"));
    assert_eq!(vm.model.as_deref(), Some("iPhone 16 Pro"));
    assert!((vm.gps_lat.unwrap() - 35.158698).abs() < 0.001);

    let _ = fs::remove_file(external_cover);
}

#[test]
fn test_stage_cover_bytes_and_data_url_import() {
    let cache = Arc::new(CacheManager::new().expect("cache"));

    // 1. Create PNG in memory and stage via raw bytes
    let img: ImageBuffer<Rgb<u8>, Vec<u8>> =
        ImageBuffer::from_fn(32, 32, |x, y| Rgb([(x * 7) as u8, (y * 7) as u8, 200]));
    let mut png_bytes = Cursor::new(Vec::new());
    img.write_to(&mut png_bytes, ImageFormat::Png).unwrap();
    let png_vec = png_bytes.into_inner();

    let staged_png = stage_cover_bytes(&cache, &png_vec).expect("stage png");
    assert!(staged_png.ends_with(".png"));
    assert!(std::path::Path::new(&staged_png).exists());

    // 2. Stage BMP -> should auto-convert to JPEG for universal audio player support
    let mut bmp_bytes = Cursor::new(Vec::new());
    img.write_to(&mut bmp_bytes, ImageFormat::Bmp).unwrap();
    let staged_bmp = stage_cover_bytes(&cache, &bmp_bytes.into_inner()).expect("stage bmp");
    assert!(staged_bmp.ends_with(".jpg"));
    assert!(std::path::Path::new(&staged_bmp).exists());

    // 3. Reject non-image / empty payloads
    assert!(stage_cover_bytes(&cache, &[]).is_err());
    assert!(stage_cover_bytes(&cache, b"<html><body>Not an image</body></html>").is_err());

    // 4. Decode and stage data:image/png;base64,... URL
    let b64 = base64::engine::general_purpose::STANDARD.encode(&png_vec);
    let data_url = format!("data:image/png;base64,{}", b64);
    let decoded = decode_data_image_url(&data_url).expect("decode data url");
    assert_eq!(decoded, png_vec);

    let staged_from_data = tauri::async_runtime::block_on(stage_cover_from_url(
        Arc::clone(&cache),
        &data_url,
    ))
    .expect("stage data url");
    assert_eq!(staged_from_data, staged_png);

    // 5. Reject unsupported URL schemes & empty URLs
    assert!(tauri::async_runtime::block_on(stage_cover_from_url(
        Arc::clone(&cache),
        "ftp://example.com/cover.jpg"
    ))
    .is_err());
    assert!(tauri::async_runtime::block_on(stage_cover_from_url(
        Arc::clone(&cache),
        "   "
    ))
    .is_err());
}

#[test]
fn test_youtube_title_parser_normalize_and_google_cover_steps() {
    use crate::youtube_pipeline::{
        batch_auto_fetch_google_covers, batch_auto_populate_artist_title,
        batch_normalize_audio_files, parse_music_artist_and_title,
    };

    // 1. Exact user sample YouTube title
    let (a1, t1) = parse_music_artist_and_title(
        "김광석 - 사랑했지만 | 이 명곡을 스페인어로 들으면 어떨까요? | COVER by 라라 베니또",
        None,
        None,
        Some("나야 라라 LaraLand"),
    );
    assert_eq!(a1, "김광석");
    assert_eq!(t1, "사랑했지만");

    // 2. MV prefix + underscore separator + Official Video noise suffix
    let (a2, t2) = parse_music_artist_and_title(
        "[MV] 에피톤 프로젝트 _ 믿을게 (Official Video)",
        None,
        None,
        None,
    );
    assert_eq!(a2, "에피톤 프로젝트");
    assert_eq!(t2, "믿을게");

    // 3. Track-numbered filename stem
    let (a3, t3) = parse_music_artist_and_title(
        "03. 아이유 - 밤편지 (Official Audio)",
        None,
        None,
        None,
    );
    assert_eq!(a3, "아이유");
    assert_eq!(t3, "밤편지");

    // 4. Quoted song title on the left
    let (a4, t4) = parse_music_artist_and_title("'사랑했지만' - 김광석", None, None, None);
    assert_eq!(a4, "김광석");
    assert_eq!(t4, "사랑했지만");

    if !is_ffmpeg_available() {
        return;
    }

    // 5. Individual steps on a real generated MP3: Auto Artist/Title -> Google Cover -> Normalize (preserving tags & cover!)
    let dir = tempdir().expect("tempdir");
    let cache = Arc::new(CacheManager::new().expect("cache"));
    let undo = Arc::new(UndoManager::new());

    let mp3_path = dir.path().join("김광석 - 사랑했지만 (Official Audio).mp3");
    assert!(hidden_command("ffmpeg")
        .args([
            "-y",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1",
            "-c:a",
            "libmp3lame",
            "-q:a",
            "4",
        ])
        .arg(&mp3_path)
        .output()
        .unwrap()
        .status
        .success());

    let mp3_str = mp3_path.to_string_lossy().into_owned();

    // Step 3 standalone: Auto-populate Artist & Title
    let tag_res =
        batch_auto_populate_artist_title(std::slice::from_ref(&mp3_str), true, &cache, &undo)
            .expect("auto artist/title");
    assert_eq!(tag_res.success_count, 1);
    assert_eq!(
        tag_res.updated_items[0].audio.as_ref().unwrap().artist.as_deref(),
        Some("김광석")
    );
    assert_eq!(
        tag_res.updated_items[0].audio.as_ref().unwrap().title.as_deref(),
        Some("사랑했지만")
    );

    // Step 4 standalone: Auto-fetch Google Album Cover
    let cover_res = tauri::async_runtime::block_on(batch_auto_fetch_google_covers(
        None,
        vec![mp3_str.clone()],
        true,
        Arc::clone(&cache),
        Arc::clone(&undo),
    ))
    .expect("google cover fetch");
    assert_eq!(cover_res.success_count, 1, "cover errors: {:?}", cover_res.errors);
    assert!(cover_res.updated_items[0].audio.as_ref().unwrap().has_cover_art);

    // Step 2 standalone: Loudness Normalize (-14 LUFS) must preserve both tags AND embedded Google cover!
    let norm_res =
        batch_normalize_audio_files(None, std::slice::from_ref(&mp3_str), true, &cache)
            .expect("normalize audio");
    assert_eq!(norm_res.success_count, 1, "norm errors: {:?}", norm_res.errors);
    let final_audio = norm_res.updated_items[0].audio.as_ref().unwrap();
    assert_eq!(final_audio.artist.as_deref(), Some("김광석"));
    assert_eq!(final_audio.title.as_deref(), Some("사랑했지만"));
    assert!(final_audio.has_cover_art);
}

#[test]
#[ignore]
fn test_real_youtube_url_download_403_regression() {
    use crate::youtube_pipeline::{download_youtube_mp3_only, resolve_yt_dlp_binary};

    let picked = resolve_yt_dlp_binary().expect("yt-dlp resolved");
    println!("Resolved newest yt-dlp binary: {}", picked.display());

    let dir = tempdir().expect("tempdir");
    let cache = CacheManager::new().expect("cache");
    let item = download_youtube_mp3_only(
        None,
        "https://youtu.be/XyLJ5I6Y6-A?si=NVp8mouGoCSj2RP3",
        &dir.path().to_string_lossy(),
        &cache,
    )
    .expect("real youtube mp3 download must succeed without HTTP 403");

    println!(
        "Downloaded MP3: {} ({} bytes, {:?}s)",
        item.file_name,
        item.size_bytes,
        item.audio.as_ref().and_then(|a| a.duration_secs)
    );
    assert!(item.size_bytes > 100_000);
}

#[test]
fn test_move_files_to_directory_and_undo() {
    use crate::batch::move_files_to_directory;

    let src_dir = tempdir().expect("src tempdir");
    let dst_dir = tempdir().expect("dst tempdir");
    let cache = CacheManager::new().expect("cache");
    let undo = UndoManager::new();

    let img_path = src_dir.path().join("move_sample.jpg");
    let img: ImageBuffer<Rgb<u8>, Vec<u8>> =
        ImageBuffer::from_fn(24, 24, |x, y| Rgb([(x * 8) as u8, (y * 8) as u8, 120]));
    img.save(&img_path).expect("save sample jpg");

    let src_str = img_path.to_string_lossy().into_owned();
    let dst_dir_str = dst_dir.path().to_string_lossy().into_owned();
    let expected_dst = dst_dir.path().join("move_sample.jpg");

    let move_res =
        move_files_to_directory(std::slice::from_ref(&src_str), &dst_dir_str, &cache, &undo)
            .expect("move files");
    assert_eq!(move_res.success_count, 1, "errors: {:?}", move_res.errors);
    assert!(move_res.can_undo);
    assert!(!img_path.exists());
    assert!(expected_dst.exists());
    assert_eq!(move_res.updated_items[0].file_name, "move_sample.jpg");

    let undo_res = undo.undo_last(&cache).expect("undo move");
    assert_eq!(undo_res.success_count, 1, "undo errors: {:?}", undo_res.errors);
    assert!(img_path.exists());
    assert!(!expected_dst.exists());
}
