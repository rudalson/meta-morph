use crate::models::MediaItem;
use parking_lot::Mutex;
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

pub struct CacheManager {
    conn: Mutex<Connection>,
    pub thumbnails_dir: PathBuf,
    pub covers_dir: PathBuf,
}

impl CacheManager {
    pub fn new() -> Result<Self, String> {
        let base_dir = dirs::data_local_dir()
            .unwrap_or_else(std::env::temp_dir)
            .join("com.metaeditor.desktop")
            .join("cache");

        let thumbnails_dir = base_dir.join("thumbnails");
        let covers_dir = base_dir.join("covers");

        fs::create_dir_all(&thumbnails_dir).map_err(|e| e.to_string())?;
        fs::create_dir_all(&covers_dir).map_err(|e| e.to_string())?;

        let db_path = base_dir.join("meta_index_v1.sqlite");
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;

        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS media_cache (
                 path TEXT PRIMARY KEY,
                 size_bytes INTEGER NOT NULL,
                 modified_ms INTEGER NOT NULL,
                 payload TEXT NOT NULL
             );",
        )
        .map_err(|e| e.to_string())?;

        Ok(Self {
            conn: Mutex::new(conn),
            thumbnails_dir,
            covers_dir,
        })
    }

    pub fn cache_key_hash(path: &str, size_bytes: u64, modified_ms: i64) -> String {
        let mut hasher = Sha256::new();
        hasher.update(path.as_bytes());
        hasher.update(size_bytes.to_le_bytes());
        hasher.update(modified_ms.to_le_bytes());
        let digest = hasher.finalize();
        hex::encode(&digest[..16])
    }

    pub fn thumbnail_path_for(&self, path: &str, size_bytes: u64, modified_ms: i64, ext: &str) -> PathBuf {
        let key = Self::cache_key_hash(path, size_bytes, modified_ms);
        self.thumbnails_dir.join(format!("{}.{}", key, ext))
    }

    pub fn cover_path_for(&self, path: &str, size_bytes: u64, modified_ms: i64, ext: &str) -> PathBuf {
        let key = Self::cache_key_hash(path, size_bytes, modified_ms);
        self.covers_dir.join(format!("{}.{}", key, ext))
    }

    pub fn load_directory_map(&self, dir_prefix: &str) -> HashMap<String, (u64, i64, MediaItem)> {
        let mut map = HashMap::new();
        let conn = self.conn.lock();
        let pattern = format!("{}%", dir_prefix);
        let Ok(mut stmt) = conn.prepare(
            "SELECT path, size_bytes, modified_ms, payload FROM media_cache WHERE path LIKE ?1",
        ) else {
            return map;
        };

        let Ok(rows) = stmt.query_map(params![pattern], |row| {
            let path: String = row.get(0)?;
            let size_bytes: i64 = row.get(1)?;
            let modified_ms: i64 = row.get(2)?;
            let payload: String = row.get(3)?;
            Ok((path, size_bytes as u64, modified_ms, payload))
        }) else {
            return map;
        };

        for row in rows.flatten() {
            if let Ok(item) = serde_json::from_str::<MediaItem>(&row.3) {
                // Verify cached thumbnail still exists if set
                let thumb_valid = item
                    .thumbnail_path
                    .as_ref()
                    .map(|p| Path::new(p).exists())
                    .unwrap_or(true);
                if thumb_valid {
                    map.insert(row.0, (row.1, row.2, item));
                }
            }
        }
        map
    }

    pub fn upsert_many(&self, items: &[MediaItem]) {
        if items.is_empty() {
            return;
        }
        let mut conn = self.conn.lock();
        let Ok(tx) = conn.transaction() else {
            return;
        };
        {
            let Ok(mut stmt) = tx.prepare(
                "INSERT INTO media_cache (path, size_bytes, modified_ms, payload)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(path) DO UPDATE SET
                   size_bytes = excluded.size_bytes,
                   modified_ms = excluded.modified_ms,
                   payload = excluded.payload",
            ) else {
                return;
            };

            for item in items {
                if let Ok(json) = serde_json::to_string(item) {
                    let _ = stmt.execute(params![
                        item.path,
                        item.size_bytes as i64,
                        item.modified_ms,
                        json
                    ]);
                }
            }
        }
        let _ = tx.commit();
    }

    pub fn remove_path(&self, path: &str) {
        let conn = self.conn.lock();
        let _ = conn.execute("DELETE FROM media_cache WHERE path = ?1", params![path]);
    }

    pub fn clear_all(&self) -> Result<(), String> {
        let conn = self.conn.lock();
        conn.execute("DELETE FROM media_cache", [])
            .map_err(|e| e.to_string())?;
        let _ = fs::remove_dir_all(&self.thumbnails_dir);
        let _ = fs::remove_dir_all(&self.covers_dir);
        fs::create_dir_all(&self.thumbnails_dir).map_err(|e| e.to_string())?;
        fs::create_dir_all(&self.covers_dir).map_err(|e| e.to_string())?;
        Ok(())
    }
}
