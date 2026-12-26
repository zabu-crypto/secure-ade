//! Job Object holding an agent's whole process tree: when the core drops it (task stopped,
//! app closed or crashed), Windows terminates every process in it.

use std::io;
use std::os::windows::io::AsRawHandle;
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::JobObjects::*;

pub struct Job(HANDLE);
unsafe impl Send for Job {}
unsafe impl Sync for Job {}

impl Job {
    pub fn new() -> io::Result<Self> {
        unsafe {
            let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if h.is_null() {
                return Err(io::Error::last_os_error());
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
            if SetInformationJobObject(h, JobObjectExtendedLimitInformation, &info as *const _ as _, std::mem::size_of_val(&info) as u32) == 0 {
                let e = io::Error::last_os_error();
                CloseHandle(h);
                return Err(e);
            }
            Ok(Self(h))
        }
    }

    pub fn assign(&self, child: &std::process::Child) -> io::Result<()> {
        if unsafe { AssignProcessToJobObject(self.0, child.as_raw_handle() as HANDLE) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    /// A new Job holding `child`, which `spawn_suspended` started and which has not run yet: it
    /// is put in the Job, then let run, so nothing it starts can be outside the Job (T4). When
    /// either step fails, `child` is ended before it ran, and the error says which step failed.
    pub fn adopt(child: &mut std::process::Child) -> io::Result<Self> {
        let made = Job::new()
            .map_err(|e| io::Error::new(e.kind(), format!("could not create the job object: {e}")))
            .and_then(|j| j.assign(child).map(|_| j).map_err(|e| io::Error::new(e.kind(), format!("could not put the process in its job object: {e}"))))
            .and_then(|j| resume(child.id()).map(|_| j).map_err(|e| io::Error::new(e.kind(), format!("could not let the process run in its job object: {e}"))));
        if made.is_err() {
            let _ = child.kill();
            let _ = child.wait();
        }
        made
    }

    pub fn terminate(&self) {
        unsafe { TerminateJobObject(self.0, 1) };
    }

    /// Processes still in the job (none once every one of them has ended).
    pub fn active(&self) -> u32 {
        let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { std::mem::zeroed() };
        let ok = unsafe { QueryInformationJobObject(self.0, JobObjectBasicAccountingInformation, &mut info as *mut _ as _, std::mem::size_of_val(&info) as u32, std::ptr::null_mut()) };
        if ok == 0 { u32::MAX } else { info.ActiveProcesses }
    }

    /// Waits until no process is left in the job, polling every `poll`, for at most `limit`
    /// (CONF-07): TerminateJobObject only starts the end of each process, and a stage's scan must
    /// not run while one of them still holds a file in its tree. False when the time ran out.
    pub fn wait_empty(&self, limit: std::time::Duration, poll: std::time::Duration) -> bool {
        let deadline = std::time::Instant::now() + limit;
        loop {
            if self.active() == 0 {
                return true;
            }
            if std::time::Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(poll);
        }
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

/// CREATE_SUSPENDED (processthreadsapi.h): the process is made, its first thread does not run.
const CREATE_SUSPENDED: u32 = 0x0000_0004;

/// Starts `cmd` with its first thread held, with the creation `flags` the caller wants besides
/// (CREATE_NO_WINDOW): `Job::adopt` then puts it in its Job before it runs.
pub fn spawn_suspended(cmd: &mut std::process::Command, flags: u32) -> io::Result<std::process::Child> {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(flags | CREATE_SUSPENDED);
    cmd.spawn()
}

/// THREADENTRY32 (tlhelp32.h).
#[repr(C)]
#[allow(non_snake_case)]
struct ThreadEntry32 {
    dwSize: u32,
    cntUsage: u32,
    th32ThreadID: u32,
    th32OwnerProcessID: u32,
    tpBasePri: i32,
    tpDeltaPri: i32,
    dwFlags: u32,
}

#[link(name = "kernel32")]
extern "system" {
    fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> HANDLE;
    fn Thread32First(snapshot: HANDLE, entry: *mut ThreadEntry32) -> i32;
    fn Thread32Next(snapshot: HANDLE, entry: *mut ThreadEntry32) -> i32;
}

/// Lets every thread of process `pid` run (a process `spawn_suspended` made has one).
fn resume(pid: u32) -> io::Result<()> {
    use windows_sys::Win32::System::Threading::{OpenThread, ResumeThread, THREAD_SUSPEND_RESUME};
    const TH32CS_SNAPTHREAD: u32 = 0x0000_0004;
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
        if snap.is_null() || snap as isize == -1 {
            return Err(io::Error::last_os_error());
        }
        let mut entry: ThreadEntry32 = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<ThreadEntry32>() as u32;
        let mut resumed = 0;
        let mut failed = None;
        let mut more = Thread32First(snap, &mut entry) != 0;
        while more {
            if entry.th32OwnerProcessID == pid {
                let t = OpenThread(THREAD_SUSPEND_RESUME, 0, entry.th32ThreadID);
                if t.is_null() || ResumeThread(t) == u32::MAX {
                    failed = Some(io::Error::last_os_error());
                } else {
                    resumed += 1;
                }
                if !t.is_null() {
                    CloseHandle(t);
                }
            }
            more = Thread32Next(snap, &mut entry) != 0;
        }
        CloseHandle(snap);
        match (failed, resumed) {
            (Some(e), _) => Err(e),
            (None, 0) => Err(io::Error::other("the process has no thread to run")),
            (None, _) => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    /// T4: a process made held runs nothing until it is in its Job, and what it starts is in the
    /// Job with it. One that cannot be put in a Job (here: it has already ended) is an error that
    /// says which step failed.
    #[test]
    fn a_held_process_runs_only_inside_its_job() {
        let dir = std::env::temp_dir().join(format!("ade-job-held-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // Removed when the test ends, also when it fails.
        struct Gone(std::path::PathBuf);
        impl Drop for Gone {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let _gone = Gone(dir.clone());
        let mark = dir.join("ran.txt");
        let mut cmd = std::process::Command::new("cmd");
        {
            use std::os::windows::process::CommandExt;
            cmd.raw_arg(format!("/d /c echo ran> {} & ping -n 30 127.0.0.1 >NUL", mark.display())).stdout(std::process::Stdio::null());
        }
        let mut child = spawn_suspended(&mut cmd, 0x0800_0000).unwrap();
        std::thread::sleep(Duration::from_millis(400));
        assert!(!mark.exists() && child.try_wait().unwrap().is_none(), "held: it has run nothing yet");
        let job = Job::adopt(&mut child).unwrap();
        let end = Instant::now() + Duration::from_secs(20);
        while !(mark.exists() && job.active() >= 2) {
            assert!(Instant::now() < end, "it ran, and started its ping inside the job");
            std::thread::sleep(Duration::from_millis(50));
        }
        job.terminate();
        assert!(job.wait_empty(Duration::from_secs(10), Duration::from_millis(20)));
        let _ = child.wait();
        let mut ended = std::process::Command::new("cmd").args(["/c", "exit 0"]).stdout(std::process::Stdio::null()).spawn().unwrap();
        ended.wait().unwrap();
        let e = Job::adopt(&mut ended).err().expect("an ended process cannot run in a job");
        assert!(e.to_string().contains("job object"), "{e}");
    }

    /// CONF-07: a job with a live process is not empty; once it is terminated the wait ends as soon
    /// as the process is gone, well before its limit.
    #[test]
    fn the_wait_ends_when_the_last_process_of_the_job_is_gone() {
        let job = Job::new().unwrap();
        let mut child = std::process::Command::new("ping").args(["-n", "30", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
        job.assign(&child).unwrap();
        assert_eq!(job.active(), 1);
        assert!(!job.wait_empty(Duration::from_millis(300), Duration::from_millis(50)), "a live process: the job is not empty");
        let t = Instant::now();
        job.terminate();
        assert!(job.wait_empty(Duration::from_secs(10), Duration::from_millis(20)), "terminated: the job empties");
        assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
        assert_eq!(job.active(), 0);
        let _ = child.wait();
    }
}
