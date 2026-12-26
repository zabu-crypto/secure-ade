//! Secret storage. On Windows: DPAPI (CryptProtectData, current-user scope) with an
//! app-specific entropy, one file per secret. Values are only ever handed to the gateway,
//! never to the agent process, the UI or the audit log.

use std::io;
use std::path::PathBuf;

pub struct SecretStore {
    dir: PathBuf,
}

const ENTROPY: &[u8] = b"SecureADE.secret.v1";

impl SecretStore {
    pub fn new(dir: PathBuf) -> io::Result<Self> {
        std::fs::create_dir_all(&dir)?;
        Ok(Self { dir })
    }

    fn file(&self, name: &str) -> PathBuf {
        let safe: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
        self.dir.join(format!("{safe}.dpapi"))
    }

    pub fn set(&self, name: &str, value: &str) -> io::Result<()> {
        let blob = protect(value.as_bytes())?;
        std::fs::write(self.file(name), blob)
    }

    pub fn get(&self, name: &str) -> Option<String> {
        let blob = std::fs::read(self.file(name)).ok()?;
        let mut plain = unprotect(&blob).ok()?;
        let s = String::from_utf8(plain.clone()).ok();
        plain.iter_mut().for_each(|b| *b = 0);
        s
    }

    pub fn delete(&self, name: &str) -> io::Result<()> {
        match std::fs::remove_file(self.file(name)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }
}

#[cfg(windows)]
fn dpapi(data: &[u8], encrypt: bool) -> io::Result<Vec<u8>> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::*;
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let entropy = CRYPT_INTEGER_BLOB { cbData: ENTROPY.len() as u32, pbData: ENTROPY.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let ok = unsafe {
        if encrypt {
            CryptProtectData(&input, std::ptr::null(), &entropy, std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        } else {
            CryptUnprotectData(&input, std::ptr::null_mut(), &entropy, std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        }
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    let v = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
    unsafe {
        std::ptr::write_bytes(out.pbData, 0, out.cbData as usize);
        LocalFree(out.pbData as _);
    }
    Ok(v)
}

#[cfg(windows)]
fn protect(data: &[u8]) -> io::Result<Vec<u8>> { dpapi(data, true) }
#[cfg(windows)]
fn unprotect(data: &[u8]) -> io::Result<Vec<u8>> { dpapi(data, false) }

#[cfg(not(windows))]
fn protect(_: &[u8]) -> io::Result<Vec<u8>> { Err(io::Error::other("secret storage is only implemented on Windows")) }
#[cfg(not(windows))]
fn unprotect(_: &[u8]) -> io::Result<Vec<u8>> { Err(io::Error::other("secret storage is only implemented on Windows")) }

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn roundtrip_and_ciphertext_does_not_contain_plaintext() {
        let dir = std::env::temp_dir().join(format!("ade-secret-test-{}", crate::random_hex(6)));
        let s = SecretStore::new(dir.clone()).unwrap();
        s.set("anthropic", "sk-ant-test-value").unwrap();
        let raw = std::fs::read(dir.join("anthropic.dpapi")).unwrap();
        assert!(!raw.windows(8).any(|w| w == b"sk-ant-t"));
        assert_eq!(s.get("anthropic").as_deref(), Some("sk-ant-test-value"));
        s.delete("anthropic").unwrap();
        assert!(s.get("anthropic").is_none());
        let _ = std::fs::remove_dir_all(dir);
    }
}
