//! Streaming downloader for Hunspell `.aff` + `.dic` pairs with pinned
//! byte-size and SHA-256 verification.

use super::catalog::DictionaryEntry;
use super::discovery::downloaded_dir;
use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;

const CANCEL_POLL: Duration = Duration::from_millis(250);
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Debug, PartialEq, Eq)]
pub enum VerifyError {
    TooLarge,
    IntegrityFailed,
}

pub struct Verifier {
    expected_bytes: u64,
    expected_sha256: &'static str,
    received: u64,
    hasher: Sha256,
}

impl Verifier {
    pub fn new(expected_bytes: u64, expected_sha256: &'static str) -> Self {
        Self {
            expected_bytes,
            expected_sha256,
            received: 0,
            hasher: Sha256::new(),
        }
    }

    pub fn push(&mut self, chunk: &[u8]) -> Result<u64, VerifyError> {
        self.received += chunk.len() as u64;
        if self.received > self.expected_bytes {
            return Err(VerifyError::TooLarge);
        }
        self.hasher.update(chunk);
        Ok(self.received)
    }

    pub fn finish(self) -> Result<(), VerifyError> {
        let digest: String = self
            .hasher
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        if self.received == self.expected_bytes && digest == self.expected_sha256 {
            Ok(())
        } else {
            Err(VerifyError::IntegrityFailed)
        }
    }
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .use_rustls_tls()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "download_failed".to_string())
}

pub async fn download(
    entry: &DictionaryEntry,
    base_dir: &Path,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(u64, u64),
) -> Result<(), String> {
    let dir = downloaded_dir(base_dir, entry.id);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|_| "download_failed".to_string())?;

    let aff_dest = dir.join(format!("{}.aff", entry.id));
    let dic_dest = dir.join(format!("{}.dic", entry.id));
    let aff_part = dir.join(format!("{}.aff.part", entry.id));
    let dic_part = dir.join(format!("{}.dic.part", entry.id));

    let total = entry.total_bytes();
    let http = client()?;

    let res_aff = stream_file(
        &http,
        entry.aff_url,
        &aff_part,
        entry.aff_bytes,
        entry.aff_sha256,
        cancel,
        |received| on_progress(received, total),
    )
    .await;

    if let Err(err) = res_aff {
        let _ = tokio::fs::remove_file(&aff_part).await;
        return Err(err);
    }

    let res_dic = stream_file(
        &http,
        entry.dic_url,
        &dic_part,
        entry.dic_bytes,
        entry.dic_sha256,
        cancel,
        |received| on_progress(entry.aff_bytes + received, total),
    )
    .await;

    if let Err(err) = res_dic {
        let _ = tokio::fs::remove_file(&aff_part).await;
        let _ = tokio::fs::remove_file(&dic_part).await;
        return Err(err);
    }

    if tokio::fs::rename(&aff_part, &aff_dest).await.is_err()
        || tokio::fs::rename(&dic_part, &dic_dest).await.is_err()
    {
        let _ = tokio::fs::remove_file(&aff_part).await;
        let _ = tokio::fs::remove_file(&dic_part).await;
        return Err("download_failed".to_string());
    }

    on_progress(total, total);
    Ok(())
}

async fn stream_file(
    http: &reqwest::Client,
    url: &str,
    part: &Path,
    expected_bytes: u64,
    expected_sha256: &'static str,
    cancel: &AtomicBool,
    mut on_received: impl FnMut(u64),
) -> Result<(), String> {
    let request = http.get(url).send();
    tokio::pin!(request);
    let response = loop {
        if cancel.load(Ordering::Acquire) {
            return Err("download_cancelled".to_string());
        }
        if let Ok(result) = tokio::time::timeout(CANCEL_POLL, &mut request).await {
            break result
                .and_then(reqwest::Response::error_for_status)
                .map_err(|_| "download_failed".to_string())?;
        }
    };

    let mut file = tokio::fs::File::create(part)
        .await
        .map_err(|_| "download_failed".to_string())?;
    let mut verifier = Verifier::new(expected_bytes, expected_sha256);
    let mut stream = response.bytes_stream();
    let mut last_report = Instant::now();

    loop {
        if cancel.load(Ordering::Acquire) {
            return Err("download_cancelled".to_string());
        }
        let Ok(next) = tokio::time::timeout(CANCEL_POLL, stream.next()).await else {
            continue;
        };
        let Some(chunk) = next else { break };
        let chunk = chunk.map_err(|_| "download_failed".to_string())?;
        let received = verifier
            .push(&chunk)
            .map_err(|_| "integrity_failed".to_string())?;
        file.write_all(&chunk)
            .await
            .map_err(|_| "download_failed".to_string())?;
        if last_report.elapsed() >= PROGRESS_INTERVAL {
            on_received(received);
            last_report = Instant::now();
        }
    }

    if cancel.load(Ordering::Acquire) {
        return Err("download_cancelled".to_string());
    }
    file.flush()
        .await
        .map_err(|_| "download_failed".to_string())?;
    drop(file);
    verifier
        .finish()
        .map_err(|_| "integrity_failed".to_string())?;
    on_received(expected_bytes);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const DATA: &[u8] = b"hello";
    const HELLO: &str = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";

    #[test]
    fn verifier_accepts_matching_content_and_rejects_mismatch() {
        let mut v = Verifier::new(5, HELLO);
        assert_eq!(v.push(&DATA[..2]), Ok(2));
        assert_eq!(v.push(&DATA[2..]), Ok(5));
        assert_eq!(v.finish(), Ok(()));

        let mut oversize = Verifier::new(3, HELLO);
        assert_eq!(oversize.push(DATA), Err(VerifyError::TooLarge));

        let mut wrong = Verifier::new(5, HELLO);
        wrong.push(b"hellp").unwrap();
        assert_eq!(wrong.finish(), Err(VerifyError::IntegrityFailed));
    }
}
