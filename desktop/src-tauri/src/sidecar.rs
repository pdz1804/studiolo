//! The backend sidecar: spawn it on a free loopback port, prove it is ours and current, stop it.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::time::{Duration, Instant};

pub struct Sidecar {
    child: Child,
    /// Held open on purpose: the sidecar shuts itself down gracefully when this pipe closes.
    stdin: Option<ChildStdin>,
    pub port: u16,
    /// Where the backend writes its per-launch token; only that backend can have written it.
    token_path: PathBuf,
}

/// Ask the OS for an unused loopback port.
pub fn free_port() -> std::io::Result<u16> {
    Ok(TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?
        .local_addr()?
        .port())
}

/// Pull `version` out of a raw HTTP response to `GET /api/health`.
pub fn parse_health_version(response: &str) -> Result<String, String> {
    let status = response.lines().next().unwrap_or_default();
    if !status.contains(" 200") {
        return Err(format!("health answered `{status}`"));
    }
    let body = response
        .split_once("\r\n\r\n")
        .map(|(_, b)| b)
        .ok_or("health has no body")?;
    let json: serde_json::Value = serde_json::from_str(body).map_err(|e| e.to_string())?;
    if json["status"] != "ok" {
        return Err("health status is not ok".into());
    }
    json["version"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "health has no version".into())
}

/// A server whose version differs from the app is refused: it is a stale or foreign build.
pub fn check_version(server: &str, app: &str) -> Result<(), String> {
    if server == app {
        Ok(())
    } else {
        Err(format!(
            "The server answering is version {server} but this app is {app}. Reinstall Studiolo."
        ))
    }
}

fn http(port: u16, request: &str) -> Result<String, String> {
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream =
        TcpStream::connect_timeout(&addr, Duration::from_millis(500)).map_err(|e| e.to_string())?;
    stream
        .set_read_timeout(Some(Duration::from_secs(2)))
        .map_err(|e| e.to_string())?;
    stream
        .write_all(request.as_bytes())
        .map_err(|e| e.to_string())?;
    let mut response = String::new();
    stream
        .read_to_string(&mut response)
        .map_err(|e| e.to_string())?;
    Ok(response)
}

fn fetch_health(port: u16) -> Result<String, String> {
    let request =
        format!("GET /api/health HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    parse_health_version(&http(port, &request)?)
}

/// Why the authenticated probe did not succeed.
enum Probe {
    /// The server is not ready yet (no token file, no connection, odd answer): keep trying.
    NotYet(String),
    /// The server answered 401/403: it is up but does not know our token.
    Rejected(String),
}

/// Consecutive rejections after which the server on this port is declared not ours.
const MAX_REJECTIONS: u32 = 3;

/// Prove the server on `port` is the backend we started: it must accept the token that only it
/// could have written to our data directory, on a route that requires authentication.
fn authenticated_probe(port: u16, token_path: &Path) -> Result<(), Probe> {
    let token = fs::read_to_string(token_path)
        .map_err(|e| Probe::NotYet(format!("no session token yet: {e}")))?;
    let request = format!(
        "POST /api/actions/library.tags.list HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\n\
         Authorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\
         Connection: close\r\n\r\n{{}}",
        token.trim()
    );
    let response = http(port, &request).map_err(Probe::NotYet)?;
    let status = response.lines().next().unwrap_or_default();
    if status.contains(" 200") {
        Ok(())
    } else if status.contains(" 401") || status.contains(" 403") {
        Err(Probe::Rejected(status.to_owned()))
    } else {
        Err(Probe::NotYet(format!("unexpected answer ({status})")))
    }
}

impl Sidecar {
    /// Start `exe serve --desktop --port <port>` inside the job, output going to `log`.
    pub fn spawn(exe: &Path, port: u16, log: File, token_path: PathBuf) -> Result<Self, String> {
        if !exe.is_file() {
            return Err(format!("The bundled server is missing: {}", exe.display()));
        }
        // A token left by a killed run must not be mistaken for this launch's token.
        let _ = fs::remove_file(&token_path);
        let stderr = log.try_clone().map_err(|e| e.to_string())?;
        let mut command = Command::new(exe);
        command
            .args(["serve", "--desktop", "--port", &port.to_string()])
            .current_dir(exe.parent().unwrap_or(Path::new(".")))
            .stdin(Stdio::piped())
            .stdout(log)
            .stderr(stderr);
        let mut child = crate::job::spawn(&mut command)?;
        let stdin = child.stdin.take();
        Ok(Sidecar {
            child,
            stdin,
            port,
            token_path,
        })
    }

    /// False once the process has exited, for any reason.
    pub fn is_running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    /// Wait until the backend answers `/api/health` with the expected version and accepts its own
    /// session token; fail if it dies, answers wrongly or time runs out.
    pub fn wait_ready(&mut self, app_version: &str, timeout: Duration) -> Result<(), String> {
        let deadline = Instant::now() + timeout;
        let mut rejections = 0;
        loop {
            if let Some(status) = self.child.try_wait().map_err(|e| e.to_string())? {
                return Err(format!(
                    "The server exited early ({status}); see the sidecar log."
                ));
            }
            if let Ok(version) = fetch_health(self.port) {
                check_version(&version, app_version)?;
                // The token appears just after startup; keep trying until the deadline, but give
                // up early if the server keeps refusing it: that is not our backend.
                match authenticated_probe(self.port, &self.token_path) {
                    Ok(()) => return Ok(()),
                    Err(Probe::Rejected(status)) => {
                        rejections += 1;
                        if rejections >= MAX_REJECTIONS {
                            return Err(format!(
                                "The server on this port did not accept the session token ({status})."
                            ));
                        }
                    }
                    Err(Probe::NotYet(reason)) => {
                        rejections = 0;
                        if Instant::now() >= deadline {
                            return Err(reason);
                        }
                    }
                }
            }
            if Instant::now() >= deadline {
                return Err("The server did not become ready in time.".into());
            }
            std::thread::sleep(Duration::from_millis(150));
        }
    }

    /// Close stdin so the server exits cleanly, then kill it if it lingers past `grace`.
    pub fn shutdown(&mut self, grace: Duration) {
        drop(self.stdin.take());
        let deadline = Instant::now() + grace;
        while Instant::now() < deadline {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OK: &str = "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n{\"status\":\"ok\",\"version\":\"0.1.0\"}";

    #[test]
    fn parses_version_from_health() {
        assert_eq!(parse_health_version(OK).unwrap(), "0.1.0");
    }

    #[test]
    fn rejects_non_200_and_malformed_health() {
        assert!(parse_health_version("HTTP/1.1 401 Unauthorized\r\n\r\n{}").is_err());
        assert!(parse_health_version("HTTP/1.1 200 OK\r\n\r\nnot json").is_err());
        assert!(parse_health_version("HTTP/1.1 200 OK\r\n\r\n{\"status\":\"ok\"}").is_err());
    }

    #[test]
    fn stale_server_is_refused() {
        assert!(check_version("0.1.0", "0.1.0").is_ok());
        let err = check_version("0.0.9", "0.1.0").unwrap_err();
        assert!(err.contains("0.0.9") && err.contains("0.1.0"));
    }

    #[test]
    fn free_port_is_bindable_loopback() {
        let port = free_port().unwrap();
        assert!(port > 0);
        TcpListener::bind((Ipv4Addr::LOCALHOST, port)).unwrap();
    }

    #[test]
    fn missing_exe_is_an_error_not_a_panic() {
        let log = File::create(std::env::temp_dir().join("studiolo-desktop-test.log")).unwrap();
        let token = std::env::temp_dir().join("studiolo-desktop-test.token");
        let result = Sidecar::spawn(Path::new("Z:/definitely/not/here.exe"), 1, log, token);
        assert!(result.is_err());
    }
}
