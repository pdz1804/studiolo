//! Studiolo desktop shell. It starts the bundled backend on a free loopback port, waits for it to
//! be healthy, then points its single window at the served origin, so the existing cookie auth
//! works unchanged and no IPC bridge is exposed to the page.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod job;
mod release;
mod sidecar;
mod verify;

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager, RunEvent, Url};

use sidecar::Sidecar;

const READY_TIMEOUT: Duration = Duration::from_secs(60);
const SHUTDOWN_GRACE: Duration = Duration::from_secs(5);
/// Overrides the bundled sidecar location (development and the smoke test).
const SIDECAR_EXE_ENV: &str = "STUDIOLO_SIDECAR_EXE";

/// The one port the window may navigate to; 0 until the sidecar is up.
static SERVER_PORT: AtomicU16 = AtomicU16::new(0);

struct Running(Mutex<Option<Sidecar>>);

/// Only the app's own splash page and the sidecar origin may be shown in the window.
fn navigation_allowed(url: &Url) -> bool {
    let own_assets =
        matches!(url.scheme(), "tauri" | "about") || url.host_str() == Some("tauri.localhost");
    let port = SERVER_PORT.load(Ordering::SeqCst);
    let sidecar = url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && port != 0
        && url.port() == Some(port);
    own_assets || sidecar
}

fn data_dir() -> PathBuf {
    if let Some(home) = std::env::var_os("STUDIOLO_HOME") {
        return PathBuf::from(home);
    }
    match std::env::var_os("LOCALAPPDATA") {
        Some(base) => PathBuf::from(base).join("studiolo"),
        None => std::env::temp_dir().join("studiolo"),
    }
}

fn sidecar_exe(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os(SIDECAR_EXE_ENV) {
        return Ok(PathBuf::from(path));
    }
    let name = if cfg!(windows) {
        "studiolo.exe"
    } else {
        "studiolo"
    };
    let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
    Ok(resources.join("sidecar").join(name))
}

fn log_dir() -> PathBuf {
    data_dir().join("logs")
}

/// Startup failures are shown in the window and also kept in a log the user can attach.
fn log_shell_error(message: &str) {
    let _ = fs::create_dir_all(log_dir());
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_dir().join("desktop-shell.log"))
    {
        let _ = writeln!(file, "{message}");
    }
}

fn launch(app: &AppHandle) -> Result<Url, String> {
    let exe = sidecar_exe(app)?;
    let tree = exe
        .parent()
        .ok_or("the bundled server path has no folder")?;
    verify::verify_tree(tree)?;
    let port = sidecar::free_port().map_err(|e| format!("No free port: {e}"))?;
    fs::create_dir_all(log_dir()).map_err(|e| e.to_string())?;
    let log = File::create(log_dir().join("desktop-sidecar.log")).map_err(|e| e.to_string())?;
    let mut server = Sidecar::spawn(&exe, port, log, data_dir().join("session.token"))?;
    if let Err(message) = server.wait_ready(release::VERSION, READY_TIMEOUT) {
        server.shutdown(Duration::from_millis(0));
        return Err(message);
    }
    SERVER_PORT.store(port, Ordering::SeqCst);
    *app.state::<Running>().0.lock().map_err(|e| e.to_string())? = Some(server);
    Url::parse(&format!("http://127.0.0.1:{port}/")).map_err(|e| e.to_string())
}

fn show_error(app: &AppHandle, message: &str) {
    log_shell_error(message);
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let text = serde_json::to_string(message).unwrap_or_else(|_| "\"startup failed\"".into());
    let _ = window.eval(format!(
        "{{const m=document.getElementById('msg');m.dataset.error='1';m.textContent={text};}}"
    ));
}

/// The shell and the server live and die together: if the server dies, so does the shell.
fn watch_server(app: AppHandle) {
    loop {
        std::thread::sleep(Duration::from_millis(500));
        let state = app.state::<Running>();
        let Ok(mut guard) = state.0.lock() else {
            return;
        };
        let alive = match guard.as_mut() {
            None => return, // shutting down on purpose
            Some(server) => server.is_running(),
        };
        drop(guard);
        if !alive {
            log_shell_error("the server process exited unexpectedly; closing Studiolo");
            app.exit(1);
            return;
        }
    }
}

fn start(app: AppHandle) {
    match launch(&app) {
        Ok(url) => {
            let watcher = app.clone();
            std::thread::spawn(move || watch_server(watcher));
            if let Some(window) = app.get_webview_window("main") {
                if let Err(e) = window.navigate(url) {
                    show_error(&app, &format!("Could not open the app window: {e}"));
                }
            }
        }
        Err(message) => show_error(&app, &message),
    }
}

/// Check for a signed update and install it. The shell is outside the job object, so the
/// installer it starts survives the shell exiting.
#[cfg(feature = "updater")]
fn check_for_update(app: AppHandle) {
    use tauri_plugin_updater::UpdaterExt;
    tauri::async_runtime::spawn(async move {
        let outcome: Result<(), tauri_plugin_updater::Error> = async {
            if let Some(update) = app.updater()?.check().await? {
                update.download_and_install(|_, _| {}, || {}).await?;
            }
            Ok(())
        }
        .await;
        if let Err(error) = outcome {
            log_shell_error(&format!("update check failed: {error}"));
        }
    });
}

fn nav_guard() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::<tauri::Wry>::new("nav-guard")
        .on_navigation(|_webview, url| navigation_allowed(url))
        .build()
}

fn main() {
    let mut builder =
        tauri::Builder::default().plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
    #[cfg(feature = "updater")]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder = builder.plugin(nav_guard());

    let app = builder
        .manage(Running(Mutex::new(None)))
        .setup(|app| {
            // Join the kill-on-close job before any child exists.
            job::init().map_err(|e| format!("job object: {e}"))?;
            let handle = app.handle().clone();
            std::thread::spawn(move || start(handle));
            #[cfg(feature = "updater")]
            check_for_update(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the Studiolo desktop shell");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            let taken = handle
                .state::<Running>()
                .0
                .lock()
                .ok()
                .and_then(|mut s| s.take());
            if let Some(mut server) = taken {
                server.shutdown(SHUTDOWN_GRACE);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_is_limited_to_splash_and_sidecar() {
        SERVER_PORT.store(48123, Ordering::SeqCst);
        let allow = |s: &str| navigation_allowed(&Url::parse(s).unwrap());
        assert!(allow("http://tauri.localhost/"));
        assert!(allow("http://127.0.0.1:48123/library"));
        assert!(!allow("http://127.0.0.1:9999/"));
        assert!(!allow("http://localhost:48123/"));
        assert!(!allow("https://example.com/"));
    }
}
