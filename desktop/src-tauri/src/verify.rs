//! Refuse to start a sidecar that is not exactly the build this shell was released with.
//!
//! build.ps1 writes `sidecar-manifest.json` next to the sidecar: release version, source
//! revision, protocol version and the SHA-256 of every file. Before launch the shell checks the
//! identity fields against its own and re-hashes the whole tree, so a stale, patched, partially
//! updated or foreign folder never gets executed.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::release;

pub const MANIFEST_NAME: &str = "sidecar-manifest.json";

const REINSTALL: &str = "Reinstall Studiolo to repair it.";

fn sha256_hex(path: &Path) -> io::Result<String> {
    let mut hasher = Sha256::new();
    io::copy(&mut fs::File::open(path)?, &mut hasher)?;
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() {
            collect_files(root, &path, out)?;
        } else {
            let rel = path.strip_prefix(root).map_err(io::Error::other)?;
            let key = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy())
                .collect::<Vec<_>>();
            out.push((key.join("/"), path));
        }
    }
    Ok(())
}

/// Check the manifest identity against this build and every file against its recorded hash.
pub fn verify_tree(dir: &Path) -> Result<(), String> {
    let text = fs::read_to_string(dir.join(MANIFEST_NAME))
        .map_err(|_| format!("The bundled server has no build manifest. {REINSTALL}"))?;
    let manifest: serde_json::Value = serde_json::from_str(&text)
        .map_err(|_| format!("The bundled server's build manifest is unreadable. {REINSTALL}"))?;

    let identity = (
        manifest["version"].as_str().unwrap_or_default(),
        manifest["revision"].as_str().unwrap_or_default(),
        manifest["protocol"].as_u64().unwrap_or_default(),
    );
    if identity
        != (
            release::VERSION,
            release::REVISION,
            u64::from(release::PROTOCOL),
        )
    {
        return Err(format!(
            "The bundled server is version {} (revision {}, protocol {}) but this app is \
             version {} (revision {}, protocol {}). {REINSTALL}",
            identity.0,
            identity.1,
            identity.2,
            release::VERSION,
            release::REVISION,
            release::PROTOCOL
        ));
    }

    let expected: BTreeMap<String, String> = manifest["files"]
        .as_object()
        .ok_or_else(|| format!("The bundled server's build manifest lists no files. {REINSTALL}"))?
        .iter()
        .map(|(name, hash)| (name.clone(), hash.as_str().unwrap_or_default().to_owned()))
        .collect();

    let mut found = Vec::new();
    collect_files(dir, dir, &mut found)
        .map_err(|e| format!("Cannot read the server folder: {e}"))?;
    for (name, path) in &found {
        if name == MANIFEST_NAME {
            continue;
        }
        let Some(hash) = expected.get(name) else {
            return Err(format!(
                "The server folder has an unexpected file ({name}). {REINSTALL}"
            ));
        };
        let actual = sha256_hex(path).map_err(|e| format!("Cannot read {name}: {e}"))?;
        if &actual != hash {
            return Err(format!(
                "The bundled server file {name} was changed. {REINSTALL}"
            ));
        }
    }
    if let Some(missing) = expected
        .keys()
        .find(|n| !found.iter().any(|(f, _)| f == *n))
    {
        return Err(format!(
            "The bundled server is missing {missing}. {REINSTALL}"
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_tree(name: &str, manifest_version: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("studiolo-verify-{name}"));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("_internal")).unwrap();
        fs::write(dir.join("studiolo.exe"), b"exe").unwrap();
        fs::write(dir.join("_internal/lib.dll"), b"lib").unwrap();
        let hash = |p: &str| sha256_hex(&dir.join(p)).unwrap();
        let manifest = serde_json::json!({
            "version": manifest_version,
            "revision": release::REVISION,
            "protocol": release::PROTOCOL,
            "files": { "studiolo.exe": hash("studiolo.exe"), "_internal/lib.dll": hash("_internal/lib.dll") },
        });
        fs::write(dir.join(MANIFEST_NAME), manifest.to_string()).unwrap();
        dir
    }

    #[test]
    fn intact_tree_passes() {
        assert!(verify_tree(&make_tree("ok", release::VERSION)).is_ok());
    }

    #[test]
    fn wrong_version_is_refused() {
        let err = verify_tree(&make_tree("ver", "0.0.1")).unwrap_err();
        assert!(err.contains("0.0.1") && err.contains("Reinstall"));
    }

    #[test]
    fn changed_missing_and_extra_files_are_refused() {
        let dir = make_tree("tamper", release::VERSION);
        fs::write(dir.join("_internal/lib.dll"), b"patched").unwrap();
        assert!(verify_tree(&dir).unwrap_err().contains("changed"));
        fs::write(dir.join("_internal/lib.dll"), b"lib").unwrap();
        fs::write(dir.join("extra.dll"), b"x").unwrap();
        assert!(verify_tree(&dir).unwrap_err().contains("unexpected"));
        fs::remove_file(dir.join("extra.dll")).unwrap();
        fs::remove_file(dir.join("studiolo.exe")).unwrap();
        assert!(verify_tree(&dir).unwrap_err().contains("missing"));
    }

    #[test]
    fn absent_manifest_is_refused() {
        let dir = make_tree("nomanifest", release::VERSION);
        fs::remove_file(dir.join(MANIFEST_NAME)).unwrap();
        assert!(verify_tree(&dir).unwrap_err().contains("manifest"));
    }
}
