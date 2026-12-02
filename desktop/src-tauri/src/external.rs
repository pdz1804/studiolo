//! Links that leave the app. The window only ever shows the splash page and the sidecar origin;
//! any other http(s) link the page asks for is handed to the system browser, from Rust, so the
//! webview needs no opener capability. Everything else (javascript:, file:, data:, ...) is dropped.

use std::net::IpAddr;

use tauri::Url;

/// True for a plain web link that belongs in the user's browser: http(s), a real host that is not
/// this machine (the sidecar origin must never be opened outside the app: its index page hands
/// out the session cookie), and no embedded credentials.
pub fn browsable(url: &Url) -> bool {
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match url.host() {
        Some(url::Host::Domain(name)) => {
            let name = name.trim_end_matches('.').to_ascii_lowercase();
            !(name == "localhost" || name.ends_with(".localhost") || name.is_empty())
        }
        Some(url::Host::Ipv4(ip)) => !is_local(IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => !is_local(IpAddr::V6(ip)),
        None => false,
    }
}

fn is_local(ip: IpAddr) -> bool {
    ip.is_loopback() || ip.is_unspecified()
}

/// Open `url` in the default browser. Only call with a URL that passed [`browsable`].
pub fn open_in_browser(url: &Url) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::core::{w, HSTRING};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        // SAFETY: all string arguments outlive the call; the verb is the constant "open".
        let result = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                &HSTRING::from(url.as_str()),
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
        // ShellExecute reports success with a value greater than 32.
        if result.0 as usize > 32 {
            Ok(())
        } else {
            Err(format!(
                "the browser did not open (code {})",
                result.0 as usize
            ))
        }
    }
    #[cfg(not(windows))]
    {
        let opener = if cfg!(target_os = "macos") {
            "open"
        } else {
            "xdg-open"
        };
        std::process::Command::new(opener)
            .arg(url.as_str())
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(s: &str) -> bool {
        browsable(&Url::parse(s).unwrap())
    }

    #[test]
    fn web_links_go_to_the_browser() {
        assert!(ok("https://example.com/a?b=1#c"));
        assert!(ok("http://example.com"));
        assert!(ok("https://93.184.216.34/"));
    }

    #[test]
    fn other_schemes_are_dropped() {
        for url in [
            "javascript:alert(1)",
            "file:///C:/Windows/System32/calc.exe",
            "data:text/html,<script>1</script>",
            "ftp://example.com/x",
            "mailto:a@b.c",
            "ms-msdt:/id",
            "tauri://localhost/",
            "about:blank",
        ] {
            assert!(!ok(url), "{url} must be refused");
        }
    }

    #[test]
    fn this_machine_and_credentials_are_refused() {
        for url in [
            "http://127.0.0.1:8000/",
            "http://localhost:8000/",
            "http://app.localhost/",
            "http://[::1]:8000/",
            "http://0.0.0.0/",
            "https://user:pw@example.com/",
            "https://user@example.com/",
        ] {
            assert!(!ok(url), "{url} must be refused");
        }
    }
}
