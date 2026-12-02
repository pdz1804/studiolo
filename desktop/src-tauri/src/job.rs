//! Windows Job Object that ties the backend (and everything it starts) to the shell's lifetime.
//!
//! The job is flagged KILL_ON_JOB_CLOSE and the shell holds its only handle, which is not
//! inheritable and is never closed explicitly: when the shell exits, crashes or is killed,
//! Windows closes it and terminates every process in the job. The backend is created suspended,
//! assigned to the job and only then resumed, so it can never run, or spawn children, outside
//! the job. If assignment fails the backend is terminated, not run unguarded. Breakaway is not
//! enabled, so children cannot leave the job. The shell itself stays outside the job on purpose:
//! an updater/installer it launches must survive the shell exiting.

use std::process::{Child, Command};

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::os::windows::process::CommandExt;
    use std::process::{Child, Command};
    use std::sync::OnceLock;

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32,
    };
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows::Win32::System::Threading::{OpenThread, ResumeThread, THREAD_SUSPEND_RESUME};

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const CREATE_SUSPENDED: u32 = 0x0000_0004;

    /// The job handle, kept for the life of the process.
    static JOB: OnceLock<isize> = OnceLock::new();

    pub fn init() -> Result<(), String> {
        // SAFETY: plain Win32 calls with valid, fully initialised arguments.
        unsafe {
            let job = CreateJobObjectW(None, PCWSTR::null()).map_err(|e| e.to_string())?;
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
            .map_err(|e| e.to_string())?;
            JOB.set(job.0 as isize)
                .map_err(|_| "job object already created".to_string())
        }
    }

    /// Resume the only thread of a process that was created suspended.
    fn resume(pid: u32) -> Result<(), String> {
        // SAFETY: the snapshot handle is closed on every path; entries are initialised by the OS.
        unsafe {
            let snapshot =
                CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0).map_err(|e| e.to_string())?;
            let mut entry = THREADENTRY32 {
                dwSize: std::mem::size_of::<THREADENTRY32>() as u32,
                ..Default::default()
            };
            let mut resumed = false;
            let mut more = Thread32First(snapshot, &mut entry).is_ok();
            while more {
                if entry.th32OwnerProcessID == pid {
                    // Close the snapshot on this error path too.
                    if let Ok(thread) = OpenThread(THREAD_SUSPEND_RESUME, false, entry.th32ThreadID)
                    {
                        resumed = ResumeThread(thread) != u32::MAX;
                        let _ = CloseHandle(thread);
                    }
                    break;
                }
                more = Thread32Next(snapshot, &mut entry).is_ok();
            }
            let _ = CloseHandle(snapshot);
            if resumed {
                Ok(())
            } else {
                Err("could not resume the server process".into())
            }
        }
    }

    pub fn spawn(command: &mut Command) -> Result<Child, String> {
        let job = *JOB.get().ok_or("job object was never created")?;
        command.creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED);
        let mut child = command
            .spawn()
            .map_err(|e| format!("could not start the server: {e}"))?;
        // SAFETY: the job handle lives for the whole process; the child handle is valid while
        // `child` is alive.
        let assigned = unsafe {
            AssignProcessToJobObject(HANDLE(job as *mut c_void), HANDLE(child.as_raw_handle()))
        };
        if let Err(error) = assigned {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("could not contain the server process: {error}"));
        }
        if let Err(error) = resume(child.id()) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
        Ok(child)
    }
}

/// Create the job. Call once, before spawning anything.
pub fn init() -> Result<(), String> {
    #[cfg(windows)]
    return imp::init();
    #[cfg(not(windows))]
    Ok(())
}

/// Spawn `command` inside the job (suspended, assigned, then resumed). On other platforms the
/// child is a plain process that exits when its stdin pipe closes.
pub fn spawn(command: &mut Command) -> Result<Child, String> {
    #[cfg(windows)]
    return imp::spawn(command);
    #[cfg(not(windows))]
    command
        .spawn()
        .map_err(|e| format!("could not start the server: {e}"))
}
