use notify::{Config, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub struct DirectoryWatcherState {
    watcher: Mutex<Option<RecommendedWatcher>>,
    last_emit_ms: Arc<AtomicU64>,
}

impl DirectoryWatcherState {
    pub fn new() -> Self {
        Self {
            watcher: Mutex::new(None),
            last_emit_ms: Arc::new(AtomicU64::new(0)),
        }
    }

    pub fn watch(&self, app: AppHandle, path: &str, recursive: bool) -> Result<(), String> {
        let mut guard = self.watcher.lock();
        *guard = None;

        let target = Path::new(path);
        if !target.exists() || !target.is_dir() {
            return Ok(());
        }

        let watched_dir = path.to_string();
        let last_emit = Arc::clone(&self.last_emit_ms);

        let mut watcher = RecommendedWatcher::new(
            move |res: Result<notify::Event, notify::Error>| {
                if let Ok(event) = res {
                    // Ignore our own atomic temporary files (.metaeditor_tmp_*)
                    let is_temp = event.paths.iter().any(|p| {
                        p.file_name()
                            .and_then(|n| n.to_str())
                            .map(|n| n.starts_with(".metaeditor_tmp_"))
                            .unwrap_or(false)
                    });
                    if is_temp {
                        return;
                    }

                    let relevant = matches!(
                        event.kind,
                        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
                    );
                    if !relevant {
                        return;
                    }

                    let now_ms = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis() as u64)
                        .unwrap_or(0);
                    let prev = last_emit.load(Ordering::Relaxed);
                    if now_ms.saturating_sub(prev) >= 500 {
                        last_emit.store(now_ms, Ordering::Relaxed);
                        let _ = app.emit("directory-changed", &watched_dir);
                    }
                }
            },
            Config::default().with_poll_interval(Duration::from_secs(2)),
        )
        .map_err(|e| e.to_string())?;

        let mode = if recursive {
            RecursiveMode::Recursive
        } else {
            RecursiveMode::NonRecursive
        };

        watcher.watch(target, mode).map_err(|e| e.to_string())?;
        *guard = Some(watcher);
        Ok(())
    }
}
