//! Upload parsing and asset serving.
//!
//! The frontend sends images and voice clips as base64 data URLs inside JSON,
//! exactly like the Node server expected. Only real image/audio payloads are
//! accepted: the magic bytes are checked, not the declared MIME type.

use std::path::Path;

use axum::{
    body::Body,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::Response,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};

/// Content-addressed-ish upload name: `new_id() + ".jpg"` (always `.jpg`, even
/// for PNG/WebP — historical files already work that way and the reader sniffs).
pub fn image_name() -> String {
    format!("{}.jpg", crate::auth::new_id())
}

pub fn voice_name(ext: &str) -> String {
    format!("{}.{}", crate::auth::new_id(), ext)
}

/// Decode a `data:image/(jpeg|png|webp);base64,...` payload.
pub fn parse_image_data_url(input: &str) -> Option<Vec<u8>> {
    let rest = input.strip_prefix("data:image/")?;
    let (meta, payload) = rest.split_once(',')?;
    if !meta.to_ascii_lowercase().starts_with("jpeg;base64")
        && !meta.to_ascii_lowercase().starts_with("jpg;base64")
        && !meta.to_ascii_lowercase().starts_with("png;base64")
        && !meta.to_ascii_lowercase().starts_with("webp;base64")
    {
        return None;
    }
    let cleaned: String = payload.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = STANDARD.decode(cleaned).ok()?;
    if bytes.len() < 64 {
        return None;
    }
    sniff_image(&bytes)?;
    Some(bytes)
}

/// Supported voice container formats and their served MIME types.
pub fn voice_mime(ext: &str) -> Option<&'static str> {
    match ext {
        "webm" => Some("audio/webm"),
        "mp4" | "m4a" => Some("audio/mp4"),
        "ogg" | "oga" => Some("audio/ogg"),
        "mpeg" | "mp3" => Some("audio/mpeg"),
        "wav" => Some("audio/wav"),
        _ => None,
    }
}

/// Decode a `data:audio/...;base64,...` payload into `(bytes, extension)`.
pub fn parse_audio_data_url(input: &str) -> Option<(Vec<u8>, String)> {
    let rest = input.strip_prefix("data:audio/")?;
    let (meta, payload) = rest.split_once(',')?;
    if !meta.to_ascii_lowercase().ends_with(";base64") {
        return None;
    }
    let mut subtype = meta
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    if subtype == "x-m4a" {
        subtype = "m4a".to_owned();
    }
    voice_mime(&subtype)?;
    let cleaned: String = payload.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = STANDARD.decode(cleaned).ok()?;
    if bytes.len() < 64 {
        return None;
    }
    Some((bytes, subtype))
}

/// Detect the true image type from magic bytes.
pub fn sniff_image(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < 12 {
        return None;
    }
    if bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff {
        return Some("image/jpeg");
    }
    if bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4e && bytes[3] == 0x47 {
        return Some("image/png");
    }
    if &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    None
}

pub fn sniff_image_file(path: &Path) -> Option<&'static str> {
    use std::io::Read;
    let mut head = [0u8; 12];
    let mut file = std::fs::File::open(path).ok()?;
    file.read_exact(&mut head).ok()?;
    sniff_image(&head)
}

/// Write several files, rolling back every written file if one fails.
pub fn write_uploads(items: &[(std::path::PathBuf, Vec<u8>)]) -> bool {
    let mut written: Vec<&std::path::PathBuf> = Vec::new();
    for (path, bytes) in items {
        match std::fs::write(path, bytes) {
            Ok(()) => written.push(path),
            Err(err) => {
                tracing::error!(path = %path.display(), error = %err, "upload write failed");
                for done in written {
                    let _ = std::fs::remove_file(done);
                }
                return false;
            }
        }
    }
    true
}

const IMMUTABLE: &str = "public, max-age=31536000, immutable";

/// `GET /api/img/{kind}/{file}` — long-cached, ETag/304 aware.
pub async fn serve_image(dir: &Path, file: &str, headers: &HeaderMap) -> Response {
    if !valid_image_name(file) {
        return crate::http::plain_404();
    }
    let path = dir.join(file);
    let Ok(meta) = tokio::fs::metadata(&path).await else {
        return crate::http::plain_404();
    };
    let mtime = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let etag = format!("\"{:x}-{:x}\"", meta.len(), mtime);

    let mut response = Response::new(Body::empty());
    let out = response.headers_mut();
    out.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(sniff_image_file(&path).unwrap_or("image/jpeg")),
    );
    out.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    out.insert(header::CACHE_CONTROL, HeaderValue::from_static(IMMUTABLE));
    out.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    if let Ok(value) = HeaderValue::from_str(&etag) {
        out.insert(header::ETAG, value);
    }
    if let Ok(value) = HeaderValue::from_str(&httpdate(mtime)) {
        out.insert(header::LAST_MODIFIED, value);
    }

    let if_none_match = headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    if if_none_match == etag {
        *response.status_mut() = StatusCode::NOT_MODIFIED;
        return response;
    }
    match tokio::fs::read(&path).await {
        Ok(bytes) => {
            if let Ok(value) = HeaderValue::from_str(&bytes.len().to_string()) {
                response.headers_mut().insert(header::CONTENT_LENGTH, value);
            }
            *response.status_mut() = StatusCode::OK;
            *response.body_mut() = Body::from(bytes);
            response
        }
        Err(_) => crate::http::plain_404(),
    }
}

/// `GET /api/voice/{file}` — supports single `Range` requests for audio seeking.
pub async fn serve_voice(dir: &Path, file: &str, headers: &HeaderMap) -> Response {
    let Some((stem, ext)) = file.rsplit_once('.') else {
        return crate::http::plain_404();
    };
    if !valid_stem(stem) || voice_mime(ext).is_none() {
        return crate::http::plain_404();
    }
    let path = dir.join(file);
    let Ok(bytes) = tokio::fs::read(&path).await else {
        return crate::http::plain_404();
    };
    let size = bytes.len();
    let mime = voice_mime(ext).unwrap_or("application/octet-stream");

    let mut response = Response::new(Body::empty());
    {
        let out = response.headers_mut();
        out.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
        out.insert(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        );
        out.insert(header::CACHE_CONTROL, HeaderValue::from_static(IMMUTABLE));
        out.insert(
            header::ACCESS_CONTROL_ALLOW_ORIGIN,
            HeaderValue::from_static("*"),
        );
        out.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    }

    if let Some(range) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        if let Some((left, right)) = range_parts(range) {
            if !(left.is_empty() && right.is_empty()) {
                if let Some((start, end)) = parse_range(range, size) {
                    response.headers_mut().insert(
                        header::CONTENT_RANGE,
                        HeaderValue::from_str(&format!("bytes {start}-{end}/{size}"))
                            .unwrap_or_else(|_| HeaderValue::from_static("bytes 0-0/1")),
                    );
                    if let Ok(value) = HeaderValue::from_str(&(end - start + 1).to_string()) {
                        response.headers_mut().insert(header::CONTENT_LENGTH, value);
                    }
                    *response.status_mut() = StatusCode::PARTIAL_CONTENT;
                    *response.body_mut() = Body::from(bytes[start..=end].to_vec());
                    return response;
                }
                response.headers_mut().insert(
                    header::CONTENT_RANGE,
                    HeaderValue::from_str(&format!("bytes */{size}"))
                        .unwrap_or_else(|_| HeaderValue::from_static("bytes */1")),
                );
                *response.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
                return response;
            }
        }
    }

    response.headers_mut().insert(
        header::CONTENT_LENGTH,
        HeaderValue::from_str(&size.to_string()).unwrap_or_else(|_| HeaderValue::from_static("0")),
    );
    *response.status_mut() = StatusCode::OK;
    *response.body_mut() = Body::from(bytes);
    response
}

/// Strict `^bytes=(\d*)-(\d*)$`, mirroring the Node regex. Multi-range requests
/// deliberately do not match, so they are answered with the full body (200).
fn range_parts(raw: &str) -> Option<(&str, &str)> {
    let spec = raw.trim().strip_prefix("bytes=")?;
    let (left, right) = spec.split_once('-')?;
    if !left.bytes().all(|b| b.is_ascii_digit()) || !right.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some((left, right))
}

fn parse_range(raw: &str, size: usize) -> Option<(usize, usize)> {
    let (left, right) = range_parts(raw)?;
    if size == 0 {
        return None;
    }
    if left.is_empty() {
        let n: usize = right.parse().ok()?;
        let start = size.saturating_sub(n);
        return Some((start, size - 1));
    }
    let start: usize = left.parse().ok()?;
    let end = if right.is_empty() {
        size - 1
    } else {
        right.parse::<usize>().ok()?.min(size - 1)
    };
    if start >= size || end < start {
        return None;
    }
    Some((start, end))
}

fn valid_stem(stem: &str) -> bool {
    !stem.is_empty()
        && stem.len() <= 96
        && stem
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn valid_image_name(name: &str) -> bool {
    name.strip_suffix(".jpg").is_some_and(valid_stem)
}

/// Minimal RFC 1123 formatter (avoids pulling a date-format crate).
fn httpdate(epoch_ms: u128) -> String {
    const DAYS: [&str; 7] = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
    const MONTHS: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let secs = (epoch_ms / 1000) as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{}, {:02} {} {} {:02}:{:02}:{:02} GMT",
        DAYS[days.rem_euclid(7) as usize],
        day,
        MONTHS[(month - 1) as usize],
        year,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// Howard Hinnant's `civil_from_days`, valid for the whole proleptic Gregorian range.
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn jpeg() -> Vec<u8> {
        let mut bytes = vec![0xff, 0xd8, 0xff, 0xe0];
        bytes.extend(std::iter::repeat_n(0u8, 80));
        bytes
    }

    #[test]
    fn accepts_real_jpeg_data_url() {
        let url = format!("data:image/jpeg;base64,{}", STANDARD.encode(jpeg()));
        assert!(parse_image_data_url(&url).is_some());
    }

    #[test]
    fn rejects_disguised_payloads() {
        let url = format!(
            "data:image/jpeg;base64,{}",
            STANDARD.encode(b"not an image at all")
        );
        assert!(parse_image_data_url(&url).is_none());
    }

    #[test]
    fn parses_byte_ranges() {
        assert_eq!(parse_range("bytes=0-9", 100), Some((0, 9)));
        assert_eq!(parse_range("bytes=90-", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
        assert_eq!(parse_range("bytes=100-", 100), None);
        assert_eq!(parse_range("bytes=5-1", 100), None);
    }

    #[test]
    fn formats_http_dates_like_node() {
        // 2026-11-14T08:35:51Z — the mtime of `avatars/cici.jpg` in the
        // production snapshot; Node's `Date#toUTCString()` is the reference.
        assert_eq!(httpdate(1_794_645_351_000), "Sat, 14 Nov 2026 08:35:51 GMT");
        // Epoch itself is a Thursday.
        assert_eq!(httpdate(0), "Thu, 01 Jan 1970 00:00:00 GMT");
    }
}
