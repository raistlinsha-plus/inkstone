//! Current-user DPAPI ciphertext, outside the portable library and backup allowlist.
use super::{account, LocalKey, ACCESS, FORMAT, UNSAFE};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use std::{
    io,
    os::windows::fs::MetadataExt,
    path::{Component, Path, PathBuf},
    ptr,
    time::Duration,
};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    },
};

const NAME: &str = "private-model-keys.sqlite3";

fn location(data: &Path) -> Result<PathBuf, String> {
    if !data.is_absolute() || data.components().any(|c| c == Component::ParentDir) {
        return Err(UNSAFE.into());
    }
    let dir = data.symlink_metadata().map_err(|_| ACCESS)?;
    if !dir.is_dir() || dir.file_attributes() & 0x400 != 0 {
        return Err(UNSAFE.into());
    }
    let path = data.join(NAME);
    match path.symlink_metadata() {
        Ok(m) if !m.is_file() || m.file_attributes() & 0x400 != 0 => Err(UNSAFE.into()),
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(ACCESS.into()),
        _ => Ok(path),
    }
}

pub(crate) fn is_private_document_path(path: &Path) -> bool {
    // SQLite can create sibling rollback journals. Protect both the real path and
    // aliases resolved by the caller, including case variants on NTFS.
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    let name = name.to_ascii_lowercase();
    if name != NAME && !name.starts_with(&format!("{NAME}-")) {
        return false;
    }
    path.parent()
        .and_then(Path::file_name)
        .and_then(|n| n.to_str())
        .is_some_and(|n| {
            n.eq_ignore_ascii_case("local.inkstone.desktop")
                || n.eq_ignore_ascii_case("local.inkstone.desktop.e2e")
        })
}

fn protect(bytes: &[u8], purpose: &str, encrypt: bool) -> Result<Vec<u8>, String> {
    fn blob(bytes: &[u8]) -> Result<CRYPT_INTEGER_BLOB, String> {
        Ok(CRYPT_INTEGER_BLOB {
            cbData: bytes.len().try_into().map_err(|_| FORMAT)?,
            pbData: bytes.as_ptr().cast_mut(),
        })
    }
    let input = blob(bytes)?;
    let entropy = blob(purpose.as_bytes())?;
    let mut output = CRYPT_INTEGER_BLOB::default();
    // DPAPI's DATA_BLOB input members are borrowed; it allocates the output.
    // LOCAL_MACHINE is deliberately absent so another Windows user cannot decrypt it.
    let ok = unsafe {
        if encrypt {
            CryptProtectData(
                &input,
                ptr::null(),
                &entropy,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                &entropy,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
    };
    if ok == 0 {
        return Err("当前 Windows 用户无法保护或读取这项凭据，请重新配置模型密钥。".into());
    }
    let result = unsafe {
        let size = output.cbData as usize;
        if size == 0 || output.pbData.is_null() {
            LocalFree(output.pbData.cast());
            return Err(FORMAT.into());
        }
        let value = std::slice::from_raw_parts(output.pbData, size).to_vec();
        if !encrypt {
            for i in 0..size {
                output.pbData.add(i).write_volatile(0);
            }
        }
        LocalFree(output.pbData.cast());
        value
    };
    Ok(result)
}

fn read(db: &Connection, key: &str) -> Result<LocalKey, String> {
    let cipher: Option<Option<Vec<u8>>> = db
        .query_row(
            "SELECT protected FROM model_keys WHERE account=?1",
            [key],
            |r| r.get(0),
        )
        .optional()
        .map_err(|_| FORMAT)?;
    match cipher {
        None => Ok(LocalKey::Missing),
        Some(None) => Ok(LocalKey::Cleared),
        Some(Some(cipher)) => {
            let plain = String::from_utf8(protect(&cipher, key, false)?).map_err(|_| FORMAT)?;
            if plain.trim().is_empty() {
                return Err(FORMAT.into());
            }
            Ok(LocalKey::Saved(plain))
        }
    }
}

pub fn lookup(data: &Path, kind: &str, address: &str) -> Result<LocalKey, String> {
    let path = location(data)?;
    if !path.try_exists().map_err(|_| ACCESS)? {
        return Ok(LocalKey::Missing);
    }
    let db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .map_err(|_| ACCESS)?;
    // The very first writer may have created the file but not committed its schema yet.
    let has_table: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='model_keys')",
            [],
            |r| r.get(0),
        )
        .map_err(|_| FORMAT)?;
    if !has_table {
        return Ok(LocalKey::Missing);
    }
    read(&db, &account(kind, address))
}

pub(super) fn update(
    data: &Path,
    kind: &str,
    address: &str,
    value: Option<&str>,
    only_missing: bool,
) -> Result<LocalKey, String> {
    let path = location(data)?;
    let mut db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE
            | OpenFlags::SQLITE_OPEN_CREATE
            | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .map_err(|_| ACCESS)?;
    db.busy_timeout(Duration::from_secs(5))
        .map_err(|_| ACCESS)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| ACCESS)?;
    tx.execute_batch("PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS model_keys(account TEXT PRIMARY KEY, protected BLOB) STRICT;").map_err(|_| FORMAT)?;
    let key = account(kind, address);
    if only_missing {
        let existing = read(&tx, &key)?;
        if existing != LocalKey::Missing {
            return Ok(existing);
        }
    }
    let protected = value
        .map(|v| protect(v.as_bytes(), &key, true))
        .transpose()?;
    tx.execute("INSERT INTO model_keys(account,protected) VALUES(?1,?2) ON CONFLICT(account) DO UPDATE SET protected=excluded.protected",params![key,protected]).map_err(|_| ACCESS)?;
    tx.commit().map_err(|_| ACCESS)?;
    Ok(value
        .map(|v| LocalKey::Saved(v.to_owned()))
        .unwrap_or(LocalKey::Cleared))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn current_user_ciphertext_roundtrip_and_cleared_import() {
        let data = tempfile::tempdir().unwrap();
        let root = data.path();
        assert_eq!(
            lookup(root, "chat", "synthetic").unwrap(),
            LocalKey::Missing
        );
        assert!(!root.join(NAME).exists());
        let example = "key-for-local-roundtrip-only";
        super::super::save(root, "chat", "synthetic", Some(example), false).unwrap();
        assert_eq!(
            lookup(root, "chat", "synthetic").unwrap(),
            LocalKey::Saved(example.into())
        );
        assert_eq!(
            lookup(root, "embed", "synthetic").unwrap(),
            LocalKey::Missing
        );
        assert!(!std::fs::read(root.join(NAME))
            .unwrap()
            .windows(example.len())
            .any(|s| s == example.as_bytes()));
        super::super::save(root, "chat", "synthetic", None, true).unwrap();
        assert_eq!(
            super::super::import_if_missing(root, "chat", "synthetic", "older").unwrap(),
            LocalKey::Cleared
        );
    }
}
