//! Append-only, hash-chained audit log (JSON lines).
//!
//! Each line: {"seq":N,"ts":ms,"prev":<hash of line N-1>,"hash":<sha256>,"event":{...}}
//! hash = sha256(prev | seq | ts | canonical JSON of event). Editing, deleting or reordering any
//! line breaks the chain from that point on, which `verify` reports.
//!
//! Events carry metadata only (tool names, paths, hosts, hashes of prompts), never prompt or
//! model output text.

use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{File, OpenOptions};
use std::io::{self, BufRead, BufReader, Write};
use std::path::{Path, PathBuf};

pub const GENESIS: &str = "0000000000000000000000000000000000000000000000000000000000000000";

pub struct AuditLog {
    path: PathBuf,
    file: File,
    seq: u64,
    head: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct VerifyReport {
    pub ok: bool,
    pub entries: u64,
    pub head: String,
    /// Line number (1-based) of the first entry that does not match the chain.
    pub broken_at_line: Option<u64>,
    pub problem: Option<String>,
}

fn entry_hash(prev: &str, seq: u64, ts: u64, event: &Value) -> String {
    text_hash(prev, seq, ts, &serde_json::to_vec(event).unwrap_or_default())
}

/// The hash over the event's text: the text `append` hashes is the text the line holds, byte for byte.
fn text_hash(prev: &str, seq: u64, ts: u64, event: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(prev.as_bytes());
    h.update(format!("|{seq}|{ts}|").as_bytes());
    h.update(event);
    crate::hex(&h.finalize())
}

/// The event's text in a line as `append` writes it (`{"event":…,"hash":…,"prev":…,"seq":…,"ts":…}`, serde_json's order),
/// or None when the line is not laid out that way.
fn event_text<'a>(line: &'a str, prev: &str, hash: &str, seq: u64, ts: u64) -> Option<&'a str> {
    let tail = format!(",\"hash\":\"{hash}\",\"prev\":\"{prev}\",\"seq\":{seq},\"ts\":{ts}}}");
    line.strip_prefix("{\"event\":")?.strip_suffix(tail.as_str())
}

impl AuditLog {
    pub fn open(path: &Path) -> io::Result<Self> {
        let (mut seq, mut head) = (0u64, GENESIS.to_string());
        if path.exists() {
            for line in BufReader::new(File::open(path)?).lines() {
                let Ok(v) = serde_json::from_str::<Value>(&line?) else { continue };
                if let (Some(s), Some(h)) = (v["seq"].as_u64(), v["hash"].as_str()) {
                    seq = s;
                    head = h.to_string();
                }
            }
        }
        let file = OpenOptions::new().create(true).append(true).open(path)?;
        Ok(Self { path: path.to_path_buf(), file, seq, head })
    }

    pub fn append(&mut self, event: Value) -> io::Result<String> {
        let seq = self.seq + 1;
        let ts = crate::now_ms();
        let hash = entry_hash(&self.head, seq, ts, &event);
        let line = json!({ "seq": seq, "ts": ts, "prev": self.head, "hash": hash, "event": event });
        writeln!(self.file, "{line}")?;
        self.file.flush()?;
        self.seq = seq;
        self.head = hash.clone();
        Ok(hash)
    }

    pub fn head(&self) -> (u64, String) {
        (self.seq, self.head.clone())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

pub fn verify(path: &Path) -> io::Result<VerifyReport> {
    let mut prev = GENESIS.to_string();
    let mut expect_seq = 1u64;
    let mut n = 0u64;
    let fail = |line: u64, entries: u64, head: &str, why: String| VerifyReport {
        ok: false, entries, head: head.to_string(), broken_at_line: Some(line), problem: Some(why),
    };
    if !path.exists() {
        return Ok(VerifyReport { ok: true, entries: 0, head: prev, broken_at_line: None, problem: None });
    }
    for (i, line) in BufReader::new(File::open(path)?).lines().enumerate() {
        let line_no = i as u64 + 1;
        let line = line?;
        let v: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => return Ok(fail(line_no, n, &prev, format!("not valid JSON: {e}"))),
        };
        let (Some(seq), Some(ts), Some(p), Some(h)) = (v["seq"].as_u64(), v["ts"].as_u64(), v["prev"].as_str(), v["hash"].as_str()) else {
            return Ok(fail(line_no, n, &prev, "missing seq/ts/prev/hash".into()));
        };
        if seq != expect_seq {
            return Ok(fail(line_no, n, &prev, format!("sequence {seq}, expected {expect_seq} (entry removed or reordered)")));
        }
        if p != prev {
            return Ok(fail(line_no, n, &prev, "prev hash does not match the previous entry".into()));
        }
        // The hash is checked over the event's text as written, never over the event read back and written again: a
        // number read back can come out as its neighbour, and a later serde_json may write the same number differently.
        if event_text(&line, p, h, seq, ts).is_none_or(|e| text_hash(p, seq, ts, e.as_bytes()) != h) {
            return Ok(fail(line_no, n, &prev, "entry content was modified".into()));
        }
        prev = h.to_string();
        expect_seq += 1;
        n += 1;
    }
    Ok(VerifyReport { ok: true, entries: n, head: prev, broken_at_line: None, problem: None })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chain_detects_tampering() {
        let dir = std::env::temp_dir().join(format!("ade-audit-test-{}", crate::random_hex(6)));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("audit.jsonl");
        {
            let mut log = AuditLog::open(&p).unwrap();
            for i in 0..5 {
                log.append(json!({"type": "test", "i": i, "cost": 0.25})).unwrap();
            }
        }
        // Reopening continues the chain.
        AuditLog::open(&p).unwrap().append(json!({"type": "reopened"})).unwrap();
        let r = verify(&p).unwrap();
        assert!(r.ok, "{r:?}");
        assert_eq!(r.entries, 6);

        // Modify one event in place.
        let text = std::fs::read_to_string(&p).unwrap();
        std::fs::write(&p, text.replacen("\"i\":2", "\"i\":7", 1)).unwrap();
        let r = verify(&p).unwrap();
        assert!(!r.ok);
        assert_eq!(r.broken_at_line, Some(3));

        // Delete a line.
        let lines: Vec<&str> = text.lines().collect();
        let without: String = lines.iter().enumerate().filter(|(i, _)| *i != 1).map(|(_, l)| format!("{l}\n")).collect();
        std::fs::write(&p, without).unwrap();
        let r = verify(&p).unwrap();
        assert!(!r.ok);
        assert_eq!(r.broken_at_line, Some(2));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// An untouched entry verifies whatever numbers its event holds: a runtime's own cost, the meter's sums, a share.
    /// Such figures are written with up to 17 digits, and serde_json (without `float_roundtrip`) reads about one in
    /// five of these back as a neighbouring number; a chain that hashed the event read back and written again reported
    /// them as modified (MR.6 deviation 12).
    #[test]
    fn every_number_an_event_holds_reads_back_and_the_chain_verifies() {
        let dir = std::env::temp_dir().join(format!("ade-audit-float-{}", crate::random_hex(6)));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("audit.jsonl");
        {
            let mut log = AuditLog::open(&p).unwrap();
            let mut x = 0.0f64;
            for i in 0..2000u32 {
                x += 0.0007 * (i % 7) as f64 + 0.117 / (1 + i % 13) as f64;
                log.append(json!({"type": "test", "usd": x, "share": x / 3.0, "small": x * 1e-9})).unwrap();
            }
        }
        let r = verify(&p).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(r.ok, "{r:?}");
        assert_eq!(r.entries, 2000);
    }
}
