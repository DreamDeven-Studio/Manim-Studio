//! Opaque media handles. Neither filesystem paths nor base64 images cross IPC.
use crate::Res;
use std::{
    collections::VecDeque,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
    sync::{Arc, Mutex},
    time::SystemTime,
};
use tauri::http::{Request, Response};
use uuid::Uuid;

enum Origin {
    Bytes(Arc<Vec<u8>>),
    File(std::path::PathBuf, SystemTime),
}
struct Item {
    key: String,
    id: Uuid,
    mime: &'static str,
    size: u64,
    data: Origin,
}
impl Item {
    fn url(&self) -> String {
        if cfg!(windows) {
            format!("http://studio-preview.localhost/{}", self.id)
        } else {
            format!("studio-preview://localhost/{}", self.id)
        }
    }
    fn cost(&self) -> u64 {
        if matches!(self.data, Origin::Bytes(_)) {
            self.size
        } else {
            0
        }
    }
}
#[derive(Default, Clone)]
pub struct Media(Arc<Mutex<VecDeque<Arc<Item>>>>);
impl Media {
    fn insert(&self, item: Item) -> String {
        let url = item.url();
        let mut items = self.0.lock().unwrap();
        if !item.key.is_empty() {
            items.retain(|i| i.key != item.key);
        }
        items.push_front(Arc::new(item));
        let mut bytes = items.iter().map(|i| i.cost()).sum::<u64>();
        while items.len() > 512 || (bytes > 96 * 1024 * 1024 && items.len() > 1) {
            if let Some(index) = items
                .iter()
                .rposition(|i| i.cost() > 0 && bytes > 96 * 1024 * 1024)
            {
                bytes -= items.remove(index).unwrap().cost();
            } else {
                bytes -= items.pop_back().unwrap().cost();
            }
        }
        url
    }
    pub fn bytes(&self, key: String, mime: &'static str, data: Vec<u8>) -> String {
        self.shared(key, mime, Arc::new(data))
    }
    pub fn shared(&self, key: String, mime: &'static str, data: Arc<Vec<u8>>) -> String {
        self.insert(Item {
            key,
            id: Uuid::new_v4(),
            mime,
            size: data.len() as u64,
            data: Origin::Bytes(data),
        })
    }
    pub fn cached(&self, key: &str) -> Option<String> {
        let mut items = self.0.lock().unwrap();
        let n = items.iter().position(|i| i.key == key && !key.is_empty())?;
        let item = items.remove(n)?;
        let url = item.url();
        items.push_front(item);
        Some(url)
    }
    pub fn file(&self, path: &Path, mime: &'static str) -> Res<String> {
        let meta = path.symlink_metadata()?;
        if !meta.is_file() || meta.len() == 0 {
            return Err("媒体文件不可用".into());
        }
        let time = meta.modified()?;
        let key = format!("file:{}:{:?}:{}", path.display(), time, meta.len());
        if let Some(url) = self.cached(&key) {
            return Ok(url);
        }
        Ok(self.insert(Item {
            key,
            id: Uuid::new_v4(),
            mime,
            size: meta.len(),
            data: Origin::File(path.into(), time),
        }))
    }
    pub fn serve(&self, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
        let mut builder = Response::builder()
            .header("Access-Control-Allow-Origin", "*")
            .header("Cache-Control", "no-store")
            .header("Accept-Ranges", "bytes")
            .header("X-Content-Type-Options", "nosniff");
        macro_rules! fail {
            ($code:expr) => {
                return builder.status($code).body(vec![]).unwrap()
            };
        }
        let head = request.method() == "HEAD";
        if !head && request.method() != "GET" {
            fail!(405)
        }
        let Ok(id) = Uuid::parse_str(request.uri().path().trim_start_matches('/')) else {
            fail!(404)
        };
        let Some(item) = self.0.lock().unwrap().iter().find(|i| i.id == id).cloned() else {
            fail!(404)
        };
        let len = item.size;
        let mut range = None;
        if let Some(s) = request.headers().get("range") {
            range = s.to_str().ok().and_then(|s| parse_range(s, len));
            if range.is_none() {
                builder = builder.header("Content-Range", format!("bytes */{len}"));
                fail!(416)
            }
        }
        let (start, mut end) = range.unwrap_or((0, len));
        if range.is_some() {
            end = end.min(start.saturating_add(8 << 20));
            builder = builder
                .status(206)
                .header("Content-Range", format!("bytes {start}-{}/{len}", end - 1));
        }
        let mut body = Vec::new();
        if !head {
            match &item.data {
                Origin::Bytes(data) => body.extend_from_slice(&data[start as usize..end as usize]),
                Origin::File(path, mtime) => {
                    let Ok(mut file) = File::open(path) else {
                        fail!(404)
                    };
                    let Ok(meta) = file.metadata() else {
                        fail!(410)
                    };
                    if meta.len() != len || meta.modified().ok() != Some(*mtime) {
                        fail!(410)
                    }
                    if end - start > 256 << 20 {
                        fail!(413)
                    }
                    if file
                        .seek(SeekFrom::Start(start))
                        .and_then(|_| file.take(end - start).read_to_end(&mut body))
                        .is_err()
                        || body.len() as u64 != end - start
                    {
                        fail!(500)
                    }
                }
            }
        }
        builder
            .header("Content-Type", item.mime)
            .header("Content-Length", end - start)
            .body(body)
            .unwrap()
    }
}
fn parse_range(header: &str, n: u64) -> Option<(u64, u64)> {
    let (a, b) = header.strip_prefix("bytes=")?.split_once('-')?;
    let (start, end) = if a.is_empty() {
        (n.saturating_sub(b.parse().ok()?), n)
    } else {
        (
            a.parse().ok()?,
            if b.is_empty() {
                n
            } else {
                b.parse::<u64>().ok()?.saturating_add(1).min(n)
            },
        )
    };
    (start < end).then_some((start, end))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ranges() {
        let m = Media::default();
        let url = m.bytes("image".into(), "image/png", vec![1, 2, 3, 4]);
        assert_eq!(m.cached("image").unwrap(), url);
        let get = |range: &str| {
            m.serve(
                Request::get(&url)
                    .header("range", range)
                    .body(vec![])
                    .unwrap(),
            )
        };
        assert_eq!(get("bytes=1-2").body(), &[2, 3]);
        assert_eq!(get("bytes=-2").body(), &[3, 4]);
        assert_eq!(get("bytes=3-").body(), &[4]);
        assert_eq!(get("bytes=4-").status(), 416);
        assert_eq!(get("bytes=0-1,3-").status(), 416);
        assert_eq!(
            m.serve(
                Request::get("studio-preview://localhost/etc/passwd")
                    .body(vec![])
                    .unwrap()
            )
            .status(),
            404
        );
    }
}
