//! What this shell was built as. The sidecar must carry exactly the same identity.

/// Release version, shared with the backend (`studiolo.__version__`); build.ps1 enforces equality.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Bumped when the shell/sidecar contract changes (flags, handshake, shutdown behaviour).
pub const PROTOCOL: u32 = 1;

/// Source revision the build scripts pass in; both halves of a release are built from one commit.
pub const REVISION: &str = match option_env!("STUDIOLO_REVISION") {
    Some(revision) => revision,
    None => "unknown",
};
