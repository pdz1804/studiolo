//! Studiolo desktop shell. It starts the bundled backend on a free loopback port, waits for it to
//! be healthy, then points its single window at the served origin, so the existing cookie auth
//! works unchanged and no IPC bridge is exposed to the page.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod deep_link;
mod external;
mod job;
mod release;
mod sidecar;
mod verify;

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::webview::NewWindowResponse;
#[cfg(feature = "updater")]
use tauri::window::{ProgressBarState, ProgressBarStatus};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;

use sidecar::Sidecar;

const READY_TIMEOUT: Duration = Duration::from_secs(60);
const SHUTDOWN_GRACE: Duration = Duration::from_secs(5);
/// Overrides the bundled sidecar location (development and the smoke test).
const SIDECAR_EXE_ENV: &str = "STUDIOLO_SIDECAR_EXE";
const WINDOW_TITLE: &str = "Studiolo";

/// The one port the window may navigate to; 0 until the sidecar is up.
static SERVER_PORT: AtomicU16 = AtomicU16::new(0);

/// A capture link that arrived before the app was ready, held until the first page opens.
struct CaptureNav {
    started: bool,
    pending: Option<String>,
}

static CAPTURE_NAV: Mutex<CaptureNav> = Mutex::new(CaptureNav {
    started: false,
    pending: None,
});

/// Set once the owner agreed to close with messages still queued, so the close goes through.
static ALLOW_CLOSE: AtomicBool = AtomicBool::new(false);
/// True while the page is being asked whether closing should go ahead.
static CLOSE_ASKED: AtomicBool = AtomicBool::new(false);

/// Asked on a native close request, which on Windows skips the page's `beforeunload` warning. The
/// chat page publishes how many messages wait in a queue on `window.__studioloQueuedMessages`; if
/// any do, ask before closing. On the splash page (or any error) the window closes as usual.
const CLOSE_GUARD_SCRIPT: &str = r#"(() => {
  try {
    if (!(window.__studioloQueuedMessages > 0)) return "close";
    return window.confirm("Messages are still queued in this chat. Close and lose them?") ? "close" : "stay";
  } catch (error) {
    return "close";
  }
})()"#;

/// True unless the page answered that the window should stay open.
fn close_answer_allows(raw: &str) -> bool {
    let answer: String = serde_json::from_str(raw).unwrap_or_default();
    answer != "stay"
}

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

/// Log the failure and show it on the splash page. The message travels in the page URL and the
/// splash script reads it on load, so it cannot be lost to a page that has not finished loading
/// (an `eval` into a half-loaded page would be).
fn show_error(app: &AppHandle, message: &str) {
    log_shell_error(message);
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(mut url) = window.url() else {
        return;
    };
    url.query_pairs_mut().clear().append_pair("error", message);
    let _ = window.navigate(url);
}

fn capture_link_urls(app: &AppHandle, urls: Vec<Url>) {
    let mut accepted = None;
    for url in urls {
        match deep_link::capture_path(url.as_str()) {
            Some(path) => accepted = Some(path),
            None => log_shell_error("dropped a capture link that was not an http or https page"),
        }
    }
    if let Some(path) = accepted {
        open_capture(app, path);
    }
}

/// Open the capture page with the validated address prefilled. The page never captures by itself.
fn open_capture(app: &AppHandle, path: String) {
    let Some(window) = app.get_webview_window("main") else {
        CAPTURE_NAV
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .pending = Some(path);
        return;
    };
    let target = {
        let mut nav = CAPTURE_NAV.lock().unwrap_or_else(|e| e.into_inner());
        let port = SERVER_PORT.load(Ordering::SeqCst);
        if !nav.started || port == 0 {
            nav.pending = Some(path);
            return;
        }
        Url::parse(&format!("http://127.0.0.1:{port}{path}"))
    };
    match target {
        Ok(url) => {
            if let Err(error) = window.navigate(url) {
                log_shell_error(&format!("could not open a capture link: {error}"));
            }
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        Err(error) => log_shell_error(&format!("could not open a capture link: {error}")),
    }
}

/// Top-level navigation guard: the window stays on the splash and the sidecar origin. A link to
/// the wider web opens in the system browser instead; anything else is dropped.
fn navigation_guard(url: &Url) -> bool {
    if navigation_allowed(url) {
        return true;
    }
    open_external(url);
    false
}

fn open_external(url: &Url) {
    if !external::browsable(url) {
        log_shell_error(&format!("blocked a link: {}", url.scheme()));
        return;
    }
    if let Err(error) = external::open_in_browser(url) {
        log_shell_error(&format!("could not open a link: {error}"));
    }
}

/// WebView2 can refuse to start for a moment while the previous instance's browser processes are
/// still shutting down (a relaunch right after a crash or kill), so creation is retried before the
/// shell gives up. Every failure is logged.
fn create_window_with_retry(app: &tauri::App) -> tauri::Result<()> {
    const ATTEMPTS: u32 = 8;
    let mut attempt = 1;
    loop {
        match create_window(app) {
            Ok(()) => return Ok(()),
            Err(error) if attempt < ATTEMPTS => {
                log_shell_error(&format!(
                    "window creation failed (attempt {attempt}): {error}"
                ));
                attempt += 1;
                std::thread::sleep(Duration::from_secs(1));
            }
            Err(error) => {
                log_shell_error(&format!("window creation failed, giving up: {error}"));
                return Err(error);
            }
        }
    }
}

fn create_window(app: &tauri::App) -> tauri::Result<()> {
    WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title(WINDOW_TITLE)
        .inner_size(1280.0, 840.0)
        .min_inner_size(900.0, 600.0)
        // The page takes dropped files itself; the native handler would swallow the drop.
        .disable_drag_drop_handler()
        .on_navigation(navigation_guard)
        // target=_blank and window.open never create a webview window.
        .on_new_window(|url, _features| {
            open_external(&url);
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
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
            let mut nav = CAPTURE_NAV.lock().unwrap_or_else(|e| e.into_inner());
            let port = SERVER_PORT.load(Ordering::SeqCst);
            let target = match nav.pending.take() {
                Some(path) => Url::parse(&format!("http://127.0.0.1:{port}{path}")).unwrap_or(url),
                None => url,
            };
            if let Some(window) = app.get_webview_window("main") {
                if let Err(e) = window.navigate(target) {
                    show_error(&app, &format!("Could not open the app window: {e}"));
                }
            }
            nav.started = true;
        }
        Err(message) => show_error(&app, &message),
    }
}

/// How much of the update has arrived, as a whole percent; None when the server gave no size.
#[cfg(any(feature = "updater", test))]
fn percent_done(received: u64, total: Option<u64>) -> Option<u64> {
    let total = total.filter(|size| *size > 0)?;
    Some((received.saturating_mul(100) / total).min(100))
}

#[cfg(any(feature = "updater", test))]
fn downloading_title(percent: Option<u64>) -> String {
    match percent {
        Some(done) => format!("{WINDOW_TITLE} - Downloading update, {done}%"),
        None => format!("{WINDOW_TITLE} - Downloading update..."),
    }
}

/// Show the state of an update in the title bar and on the taskbar button. The page has no bridge
/// to the shell, so the shell uses the two places it owns. Failing to draw never stops an update.
#[cfg(feature = "updater")]
fn show_update_state(app: &AppHandle, title: &str, status: ProgressBarStatus, percent: u64) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let _ = window.set_title(title);
    let _ = window.set_progress_bar(ProgressBarState {
        status: Some(status),
        progress: Some(percent),
    });
}

/// Download with visible progress, then hand over to the installer, which restarts the app.
#[cfg(feature = "updater")]
async fn download_and_install(
    app: &AppHandle,
    update: tauri_plugin_updater::Update,
) -> Result<(), tauri_plugin_updater::Error> {
    let show = |percent: Option<u64>| {
        let status = match percent {
            Some(_) => ProgressBarStatus::Normal,
            None => ProgressBarStatus::Indeterminate,
        };
        show_update_state(
            app,
            &downloading_title(percent),
            status,
            percent.unwrap_or(0),
        );
    };
    show(None);
    let mut received = 0;
    let mut shown = None;
    let installer = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                let percent = percent_done(received, total);
                if percent != shown {
                    shown = percent;
                    show(percent);
                }
            },
            || {},
        )
        .await?;
    let title = format!("{WINDOW_TITLE} - Installing update, the app will reopen");
    show_update_state(app, &title, ProgressBarStatus::Indeterminate, 0);
    update.install(installer)
}

/// Check for a signed update and install it. The shell is outside the job object, so the
/// installer it starts survives the shell exiting.
#[cfg(feature = "updater")]
fn check_for_update(app: AppHandle) {
    use tauri_plugin_updater::UpdaterExt;
    tauri::async_runtime::spawn(async move {
        let outcome: Result<(), tauri_plugin_updater::Error> = async {
            if let Some(update) = app.updater()?.check().await? {
                download_and_install(&app, update).await?;
            }
            Ok(())
        }
        .await;
        if let Err(error) = outcome {
            show_update_state(&app, WINDOW_TITLE, ProgressBarStatus::None, 0);
            log_shell_error(&format!("update check failed: {error}"));
        }
    });
}

fn main() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init());
    #[cfg(feature = "updater")]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    let app = builder
        .manage(Running(Mutex::new(None)))
        .on_window_event(|window, event| {
            let WindowEvent::CloseRequested { api, .. } = event else {
                return;
            };
            if window.label() != "main" || ALLOW_CLOSE.load(Ordering::SeqCst) {
                return;
            }
            api.prevent_close();
            if CLOSE_ASKED.swap(true, Ordering::SeqCst) {
                return;
            }
            let Some(webview) = window.app_handle().get_webview_window("main") else {
                CLOSE_ASKED.store(false, Ordering::SeqCst);
                ALLOW_CLOSE.store(true, Ordering::SeqCst);
                return;
            };
            let closer = webview.clone();
            let asked = webview.eval_with_callback(CLOSE_GUARD_SCRIPT, move |raw| {
                CLOSE_ASKED.store(false, Ordering::SeqCst);
                if close_answer_allows(&raw) {
                    ALLOW_CLOSE.store(true, Ordering::SeqCst);
                    let _ = closer.close();
                }
            });
            if asked.is_err() {
                CLOSE_ASKED.store(false, Ordering::SeqCst);
                ALLOW_CLOSE.store(true, Ordering::SeqCst);
                let _ = webview.close();
            }
        })
        .setup(|app| {
            // Join the kill-on-close job before any child exists.
            job::init().map_err(|e| format!("job object: {e}"))?;
            create_window_with_retry(app)?;
            let handle = app.handle().clone();
            app.deep_link().on_open_url({
                let handle = handle.clone();
                move |event: tauri_plugin_deep_link::OpenUrlEvent| {
                    capture_link_urls(&handle, event.urls());
                }
            });
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                capture_link_urls(&handle, urls);
            }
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
    fn update_progress_is_a_percent_or_unknown() {
        assert_eq!(percent_done(12, Some(48)), Some(25));
        assert_eq!(percent_done(50, Some(48)), Some(100));
        assert_eq!(percent_done(12, None), None);
        assert_eq!(percent_done(12, Some(0)), None);
        assert_eq!(
            downloading_title(Some(25)),
            "Studiolo - Downloading update, 25%"
        );
        assert_eq!(downloading_title(None), "Studiolo - Downloading update...");
    }

    #[test]
    fn only_a_stay_answer_keeps_the_window_open() {
        assert!(close_answer_allows("\"close\""));
        assert!(!close_answer_allows("\"stay\""));
        // A page that could not answer (still loading, or gone) must never trap the window.
        assert!(close_answer_allows(""));
        assert!(close_answer_allows("null"));
    }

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
