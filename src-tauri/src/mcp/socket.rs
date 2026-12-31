//! The local socket of the live collaboration link (issue #976).
//!
//! The running app listens on a Unix domain socket (macOS, Linux) limited to
//! the current user. `DeckMark --mcp` connects to it when the app is open.
//! No network port exists at any time; there is no listener on any interface.
//! Windows uses a named pipe limited to the current user SID; the random
//! pipe name of the run is published in the secret file, and the peer check
//! compares the token of the client process with the current user. The pipe
//! refuses remote clients, so only a local process of the user can connect.
//!
//! The protocol is newline-delimited JSON over the socket: the client writes
//! one request `{"id":1,"method":...,"params":...}`, the app answers one line
//! `{"id":1,"result":...}` or `{"id":1,"error":"..."}`.

use serde_json::{json, Value};
#[cfg(unix)]
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::time::Duration;

#[cfg(unix)]
use std::os::unix::net::{UnixListener, UnixStream};

/// The environment override of the socket path. The tests use it.
pub const SOCKET_ENV: &str = "MDSH_AGENT_SOCKET";

/// The file that holds the per-run secret of the running app.
/// The app writes it when the live link binds and removes it when the
/// listener stops; the client reads it and presents the secret in every
/// request, and the app refuses a request without the current secret.
pub const SECRET_FILE: &str = "agent-app.secret";

/// The bound of the doctor probe on the published pipe name, in
/// milliseconds. The probe waits for a free instance without opening one,
/// so it never consumes an instance of the listener; a pipe whose instances
/// are all busy still answers within this bound.
#[cfg(windows)]
pub(crate) const PIPE_PROBE_TIMEOUT_MS: u32 = 250;

/// The most pipe instances the listener keeps for one name.
#[cfg(windows)]
const PIPE_INSTANCE_CAP: u32 = 16;

/// The pause between two instance creations when every instance is busy.
/// The listener waits and tries again instead of stopping; the pause keeps
/// the retry from becoming a busy loop.
#[cfg(windows)]
const INSTANCE_RETRY_DELAY: Duration = Duration::from_millis(50);

/// The bound on the wait for the first complete request of a connection. A
/// client that connects and stays silent holds one of the PIPE_INSTANCE_CAP
/// instances only until this elapses; the listener then drops the connection
/// and takes the instance back, so held connections cannot stop the listener
/// for the life of the app. The client of the live link sends its request
/// immediately after the connect, so the bound cuts no real call.
#[cfg(windows)]
const FIRST_REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

/// The bound on the idle wait between two requests of one connection. After
/// an answered request the connection holds its instance only until this
/// elapses without a new complete request; the listener then drops the
/// connection and takes the instance back, so connections that stay open
/// after their first answered request cannot stop the listener. The time
/// the app takes to answer a request is not idle time: the bound runs only
/// while a read waits, so a long confirmation dialog is not cut. The client
/// of the live link closes the connection after each answer, so the bound
/// cuts no real call.
#[cfg(windows)]
const IDLE_REQUEST_TIMEOUT: Duration = Duration::from_secs(60);

/// The bound on the wait for the first complete request. The environment
/// override serves the tests and is compiled out of release builds.
#[cfg(windows)]
fn first_request_bound() -> Duration {
    #[cfg(debug_assertions)]
    if let Some(millis) = std::env::var_os("MDSH_PIPE_FIRST_REQUEST_MS")
        .and_then(|value| value.to_string_lossy().parse::<u64>().ok())
    {
        return Duration::from_millis(millis);
    }
    FIRST_REQUEST_TIMEOUT
}

/// The bound on the idle wait between two requests. The environment
/// override serves the tests and is compiled out of release builds.
#[cfg(windows)]
fn idle_request_bound() -> Duration {
    #[cfg(debug_assertions)]
    if let Some(millis) = std::env::var_os("MDSH_PIPE_IDLE_REQUEST_MS")
        .and_then(|value| value.to_string_lossy().parse::<u64>().ok())
    {
        return Duration::from_millis(millis);
    }
    IDLE_REQUEST_TIMEOUT
}

/// The bound on the wait after a refusal, before the server disconnects. The
/// refusal line is in the pipe buffer once the write completes; the wait
/// gives the client time to read it and close, and a client that never reads
/// holds its thread and instance only until this elapses.
#[cfg(windows)]
const REFUSAL_LINGER: Duration = Duration::from_secs(5);

/// The bound on one pipe write. A client that does not read cannot hold the
/// connection thread in a write beyond this.
#[cfg(windows)]
const PIPE_WRITE_TIMEOUT: Duration = Duration::from_secs(10);

/// Generates and writes the per-run secret of the running app, with
/// owner-only permissions on Unix. The secret changes on every run, so a
/// client of a previous run cannot talk to a new one.
/// Writes the per-run secret of this app run. On Windows the file also
/// carries the pipe name on a second line, so the client finds the random
/// pipe of this run; the file mode limits it to the current user.
#[cfg(unix)]
fn write_app_secret() -> Result<(), String> {
    let secret = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    write_secret_file(&secret)
}

/// The Windows writer: the secret on the first line, the pipe name of this
/// run on the second line. Returns the secret it wrote, so the listener
/// knows which secret is its own.
#[cfg(windows)]
fn write_app_secret(pipe_name: &str) -> Result<String, String> {
    let secret = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    write_secret_file(&format!("{secret}\n{pipe_name}"))?;
    Ok(secret)
}

fn write_secret_file(contents: &str) -> Result<(), String> {
    let path = crate::mcp::consent::data_dir().join(SECRET_FILE);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    use std::io::Write;
    let mut handle = options.open(&path).map_err(|error| error.to_string())?;
    handle
        .write_all(contents.as_bytes())
        .map_err(|error| error.to_string())
}

/// Reads the per-run secret of the running app, the first line of the
/// secret file. A missing file means no app is listening.
pub fn app_secret() -> Option<String> {
    std::fs::read_to_string(crate::mcp::consent::data_dir().join(SECRET_FILE))
        .ok()
        .and_then(|text| text.lines().next().map(|line| line.trim().to_string()))
        .filter(|text| !text.is_empty())
}

/// Reads the pipe name of the running app, the second line of the secret
/// file. Only Windows publishes a pipe name; a missing line means the file
/// was written before the name was published.
#[cfg(windows)]
pub fn app_pipe_name() -> Option<String> {
    std::fs::read_to_string(crate::mcp::consent::data_dir().join(SECRET_FILE))
        .ok()
        .and_then(|text| text.lines().nth(1).map(|line| line.trim().to_string()))
        .filter(|text| !text.is_empty())
}

/// Removes the secret file when the listener stops.
fn remove_app_secret() {
    let _ = std::fs::remove_file(crate::mcp::consent::data_dir().join(SECRET_FILE));
}

/// Removes the secret file only while it still carries this secret, so a
/// listener never removes the secret that another run wrote after it.
#[cfg(windows)]
fn remove_own_app_secret(secret: &str) {
    if app_secret().as_deref() == Some(secret) {
        remove_app_secret();
    }
}

/// Returns true when a secret file exists but no listener answers on the
/// live link: the app that wrote the secret is gone, and a signal did not
/// run the cleanup of the listener thread. The next start removes both
/// files. A missing secret means no app has listened yet, which is not a
/// stale link.
#[cfg(unix)]
pub fn stale_live_link() -> bool {
    if app_secret().is_none() {
        return false;
    }
    UnixStream::connect(socket_path()).is_err()
}

/// The Windows counterpart of stale_live_link: the published pipe name is
/// gone. The probe waits for a free instance without opening one, so the
/// doctor probe never consumes an instance of the listener. A secret file
/// without a published name predates the publication and counts as stale.
#[cfg(windows)]
pub fn stale_live_link() -> bool {
    if app_secret().is_none() {
        return false;
    }
    let Some(name) = app_pipe_name() else {
        return true;
    };
    !matches!(
        probe_pipe_name(&name),
        PipeProbe::Listening | PipeProbe::Busy
    )
}

/// The answer of a probe on a published pipe name. The probe waits for a
/// free instance without opening one, so it never consumes an instance of
/// the listener.
#[cfg(windows)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PipeProbe {
    /// An instance is free: the app listens.
    Listening,
    /// The name exists but every instance is busy: the app runs.
    Busy,
    /// No pipe of that name exists.
    Gone,
    /// The probe failed for another reason.
    Failed,
}

/// Probes a pipe name without consuming an instance of the listener.
/// WaitNamedPipe waits for a free instance and takes none: a listening pipe
/// answers at once, a busy pipe answers when the bound elapses, and a gone
/// name answers immediately.
#[cfg(windows)]
pub(crate) fn probe_pipe_name(name: &str) -> PipeProbe {
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_FILE_NOT_FOUND, ERROR_SEM_TIMEOUT};
    use windows_sys::Win32::System::Pipes::WaitNamedPipeW;
    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        if WaitNamedPipeW(wide.as_ptr(), PIPE_PROBE_TIMEOUT_MS) != 0 {
            return PipeProbe::Listening;
        }
        match GetLastError() {
            ERROR_SEM_TIMEOUT => PipeProbe::Busy,
            ERROR_FILE_NOT_FOUND => PipeProbe::Gone,
            _ => PipeProbe::Failed,
        }
    }
}

/// Returns the socket path of the live link. The path is stable for one
/// user across GUI and SSH sessions: it never depends on
/// TMPDIR, which a GUI app has and an SSH session usually does not. The
/// environment override serves the tests and is compiled out of release
/// builds.
#[cfg(unix)]
pub fn socket_path() -> PathBuf {
    #[cfg(debug_assertions)]
    if let Some(override_path) = std::env::var_os(SOCKET_ENV) {
        return PathBuf::from(override_path);
    }
    // One stable per-user path: the directory of the user runtime, with the
    // user id in the name. The file mode limits the socket to the user.
    let uid = unsafe { libc::getuid() };
    #[cfg(target_os = "macos")]
    {
        // confstr(_CS_DARWIN_USER_TEMP_DIR) is the per-user temporary
        // directory. Unlike std::env::temp_dir() it does not read TMPDIR, so
        // a GUI app and an SSH session compute the same path.
        let mut buffer = vec![0u8; 1024];
        let length = unsafe {
            libc::confstr(
                libc::_CS_DARWIN_USER_TEMP_DIR,
                buffer.as_mut_ptr() as *mut libc::c_char,
                buffer.len(),
            )
        };
        if length > 0 && length <= buffer.len() {
            let end = buffer
                .iter()
                .position(|byte| *byte == 0)
                .unwrap_or(buffer.len());
            let dir = String::from_utf8_lossy(&buffer[..end]).into_owned();
            PathBuf::from(dir).join(format!("deckmark-agent-{uid}.sock"))
        } else {
            std::env::temp_dir().join(format!("deckmark-agent-{uid}.sock"))
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(runtime) = std::env::var_os("XDG_RUNTIME_DIR") {
            PathBuf::from(runtime).join(format!("deckmark-agent-{uid}.sock"))
        } else {
            std::env::temp_dir().join(format!("deckmark-agent-{uid}.sock"))
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        std::env::temp_dir().join(format!("deckmark-agent-{uid}.sock"))
    }
}

#[cfg(windows)]
pub fn socket_path() -> PathBuf {
    PathBuf::from(pipe_name())
}

/// The named pipe name of the Windows live link. The name is random for
/// each app start (one process), so a process cannot guess it or squat it
/// first, and stable across the calls of one run, so the bind, the doctor
/// probe and the client all use the name the secret file publishes. The
/// first-instance flag refuses a second creator of the same name. The
/// environment override serves the tests and is compiled out of release
/// builds; it is read on every call so each test gets its own name.
#[cfg(windows)]
pub fn pipe_name() -> String {
    #[cfg(debug_assertions)]
    if let Some(override_path) = std::env::var_os(SOCKET_ENV) {
        return override_path.to_string_lossy().to_string();
    }
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    NAME.get_or_init(|| {
        format!(
            r#"\\.\pipe\deckmark-agent-{}"#,
            uuid::Uuid::new_v4().simple()
        )
    })
    .clone()
}

/// Returns the SID string of the current user, for the pipe name and the
/// security descriptor.
#[cfg(windows)]
fn current_user_sid() -> Option<String> {
    use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, HANDLE};
    use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidA;
    use windows_sys::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    unsafe {
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return None;
        }
        let result = (|| {
            let mut size: u32 = 0;
            GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut size);
            if size == 0 {
                return None;
            }
            let mut buffer = vec![0u8; size as usize];
            if GetTokenInformation(
                token,
                TokenUser,
                buffer.as_mut_ptr() as *mut core::ffi::c_void,
                size,
                &mut size,
            ) == 0
            {
                return None;
            }
            let user = &*(buffer.as_ptr() as *const TOKEN_USER);
            let mut sid_string: windows_sys::core::PSTR = std::ptr::null_mut();
            if ConvertSidToStringSidA(user.User.Sid, &mut sid_string) == 0 {
                return None;
            }
            let c_str = std::ffi::CStr::from_ptr(sid_string as *const i8);
            let result = c_str.to_string_lossy().to_string();
            LocalFree(sid_string as windows_sys::Win32::Foundation::HLOCAL);
            Some(result)
        })();
        CloseHandle(token);
        result
    }
}

/// The security attributes of the pipe and the descriptor they point to.
/// CreateNamedPipeW copies the descriptor during the call, so the guard
/// frees it when it drops.
#[cfg(windows)]
struct PipeSecurity {
    attributes: windows_sys::Win32::Security::SECURITY_ATTRIBUTES,
    descriptor: windows_sys::Win32::Security::PSECURITY_DESCRIPTOR,
}

#[cfg(windows)]
impl Drop for PipeSecurity {
    fn drop(&mut self) {
        use windows_sys::Win32::Foundation::LocalFree;
        unsafe {
            LocalFree(self.descriptor as windows_sys::Win32::Foundation::HLOCAL);
        }
    }
}

/// Builds the security attributes of the pipe: the DACL grants access to the
/// current user only. Another user on the same machine cannot connect. The
/// callers refuse the pipe when this build fails, so the pipe never runs on
/// the default security of the process, which can name more principals.
#[cfg(windows)]
fn pipe_security_attributes() -> Option<PipeSecurity> {
    use windows_sys::Win32::Security::Authorization::{
        ConvertStringSecurityDescriptorToSecurityDescriptorA, SDDL_REVISION_1,
    };
    let sid = current_user_sid()?;
    // SDDL: protected DACL, grant full access to the current user SID only.
    let sddl = format!("D:P(A;OICI;GA;;;{sid})\0");
    unsafe {
        let mut descriptor: windows_sys::Win32::Security::PSECURITY_DESCRIPTOR =
            std::ptr::null_mut();
        if ConvertStringSecurityDescriptorToSecurityDescriptorA(
            sddl.as_ptr() as windows_sys::core::PCSTR,
            SDDL_REVISION_1,
            &mut descriptor,
            std::ptr::null_mut(),
        ) == 0
        {
            return None;
        }
        Some(PipeSecurity {
            attributes: windows_sys::Win32::Security::SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<windows_sys::Win32::Security::SECURITY_ATTRIBUTES>()
                    as u32,
                lpSecurityDescriptor: descriptor,
                bInheritHandle: 0,
            },
            descriptor,
        })
    }
}

/// The responder of the app side: one method call, one answer. The app
/// passes the webview round trip; the tests pass a mock.
pub trait Responder: Send + Sync {
    fn respond(&self, method: &str, params: &Value) -> Result<Value, String>;
}

/// Returns true when the peer of the socket is the same user as the app
///. macOS uses getpeereid, Linux uses SO_PEERCRED.
#[cfg(target_os = "macos")]
fn same_user_peer(stream: &UnixStream) -> bool {
    use std::os::unix::io::AsRawFd;
    let mut uid: libc::uid_t = 0;
    let mut gid: libc::gid_t = 0;
    let result = unsafe { libc::getpeereid(stream.as_raw_fd(), &mut uid, &mut gid) };
    result == 0 && uid == unsafe { libc::getuid() }
}

/// Returns true when the peer of the socket is the same user as the app
///. Linux reads the peer credentials with SO_PEERCRED.
#[cfg(target_os = "linux")]
fn same_user_peer(stream: &UnixStream) -> bool {
    use std::os::unix::io::AsRawFd;
    let mut cred: libc::ucred = unsafe { std::mem::zeroed() };
    let mut length = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
    let result = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            &mut cred as *mut libc::ucred as *mut core::ffi::c_void,
            &mut length,
        )
    };
    result == 0 && cred.uid == unsafe { libc::getuid() }
}

/// On other Unix targets there is no peer credential API; the owner-only
/// socket file in the per-user directory remains the boundary. The threat
/// model states this limit.
#[cfg(all(unix, not(any(target_os = "macos", target_os = "linux"))))]
fn same_user_peer(_stream: &UnixStream) -> bool {
    true
}

/// Discards the rest of one oversized line up to and including its newline.
/// The read stays bounded (a fixed window of the buffer, never a growing
/// allocation), and the bytes after the newline stay in the buffer, so the
/// next request of a correct peer still works on the connection.
#[cfg(unix)]
fn discard_line(reader: &mut impl BufRead) {
    loop {
        let (found, length) = {
            let buffer = match reader.fill_buf() {
                Ok(buffer) => buffer,
                Err(_) => return,
            };
            if buffer.is_empty() {
                return;
            }
            match buffer.iter().position(|byte| *byte == b'\n') {
                Some(newline) => (true, newline + 1),
                None => (false, buffer.len()),
            }
        };
        reader.consume(length);
        if found {
            return;
        }
    }
}

/// Serves one accepted connection until the peer closes it. Each request line
/// gets one response line, in order.
#[cfg(unix)]
fn serve_connection<R: Responder>(stream: UnixStream, responder: &R) {
    // The peer user check: a different user never reaches
    // the responder.
    if !same_user_peer(&stream) {
        return;
    }
    let expected_secret = app_secret();
    let mut writer = match stream.try_clone() {
        Ok(writer) => writer,
        Err(_) => return,
    };
    let mut reader = BufReader::new(stream);
    let mut line: Vec<u8> = Vec::new();
    loop {
        line.clear();
        // The read is bounded, like the stdio protocol: a peer that writes
        // past the cap without a newline gets the too-large answer inside
        // the bound, and the app never allocates the whole line.
        let read = match reader
            .by_ref()
            .take(crate::mcp::paths::MAX_REQUEST_BYTES as u64 + 1)
            .read_until(b'\n', &mut line)
        {
            Ok(read) => read,
            Err(_) => return,
        };
        if read == 0 {
            return;
        }
        // The socket line has a cap, like the stdio protocol. The bound is
        // reached exactly when the line grew past the cap, with or without
        // its newline; a shorter line without a newline is the final line
        // of a peer that closed, and it is parsed like before.
        if line.len() > crate::mcp::paths::MAX_REQUEST_BYTES {
            let _ = writer.write_all(b"{\"id\":null,\"error\":\"too-large\"}\n");
            let _ = writer.flush();
            // Discard the rest of the oversized line up to its newline,
            // so the next request of a correct peer still works on this
            // connection.
            if !line.ends_with(b"\n") {
                discard_line(&mut reader);
            }
            line.clear();
            continue;
        }
        let request: Value = match serde_json::from_slice(&line) {
            Ok(request) => request,
            Err(_) => {
                let _ = writer.write_all(b"{\"id\":null,\"error\":\"parse\"}\n");
                continue;
            }
        };
        let id = request.get("id").and_then(Value::as_u64).unwrap_or(0);
        // The per-run secret: a request without the
        // current secret of the running app is refused and the connection
        // closes.
        let presented = request
            .get("secret")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let authorized = match &expected_secret {
            Some(secret) => presented == secret,
            None => false,
        };
        if !authorized {
            let _ = writer
                .write_all(format!("{{\"id\":{id},\"error\":\"unauthorized\"}}\n").as_bytes());
            let _ = writer.flush();
            return;
        }
        let method = request
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let params = request.get("params").cloned().unwrap_or(Value::Null);
        let response = match responder.respond(&method, &params) {
            Ok(result) => json!({ "id": id, "result": result }),
            Err(error) => json!({ "id": id, "error": error }),
        };
        if writer
            .write_all(format!("{response}\n").as_bytes())
            .is_err()
        {
            return;
        }
        let _ = writer.flush();
    }
}

/// The app-side listener. Binds the socket with owner-only permissions and
/// serves each connection on its own thread.
#[cfg(unix)]
pub struct AppListener {
    listener: UnixListener,
    path: PathBuf,
}

#[cfg(unix)]
impl AppListener {
    /// Binds the socket. A stale socket file of a previous run is removed
    /// first, but a live socket is never taken over: a
    /// connect probe decides. The file mode limits the socket to the current
    /// user, and the bind writes the per-run secret of this app run.
    pub fn bind() -> Result<Self, String> {
        let path = socket_path();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        if path.exists() {
            match UnixStream::connect(&path) {
                Ok(_) => {
                    return Err("the live link socket is already in use".to_string());
                }
                Err(_) => {
                    // Nothing answers: the file is stale and may be removed.
                    std::fs::remove_file(&path).map_err(|error| error.to_string())?;
                }
            }
        }
        let listener = UnixListener::bind(&path).map_err(|error| error.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))
                .map_err(|error| error.to_string())?;
        }
        // A secret file of a previous run is stale once this instance binds:
        // remove it before the new secret is written, so no reader picks up
        // the old secret of a gone app.
        remove_app_secret();
        write_app_secret()?;
        Ok(Self { listener, path })
    }

    /// Serves the connections until the listener is dropped. Each connection
    /// runs on its own thread with the shared responder.
    pub fn run<R: Responder + 'static>(
        self,
        responder: std::sync::Arc<R>,
    ) -> std::thread::JoinHandle<()> {
        std::thread::spawn(move || {
            for stream in self.listener.incoming() {
                match stream {
                    Ok(stream) => {
                        let responder = std::sync::Arc::clone(&responder);
                        std::thread::spawn(move || serve_connection(stream, responder.as_ref()));
                    }
                    Err(_) => break,
                }
            }
            let _ = std::fs::remove_file(&self.path);
            remove_app_secret();
        })
    }
}

/// Asks the running app one question over the socket. Returns the result
/// value, or the error when the app is closed or the call fails. The client
/// presents the per-run secret of the running app; without
/// the secret file there is no running app to ask.
#[cfg(unix)]
pub fn query_app(method: &str, params: &Value, timeout: Duration) -> Result<Value, String> {
    let Some(secret) = app_secret() else {
        return Err("app-closed".to_string());
    };
    let path = socket_path();
    let stream = UnixStream::connect(&path).map_err(|_| "app-closed".to_string())?;
    stream
        .set_read_timeout(Some(timeout))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(timeout))
        .map_err(|error| error.to_string())?;
    let mut writer = stream.try_clone().map_err(|error| error.to_string())?;
    let request = json!({ "id": 1, "method": method, "params": params, "secret": secret });
    writer
        .write_all(format!("{request}\n").as_bytes())
        .map_err(client_io_error)?;
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    let read = reader.read_line(&mut line).map_err(client_io_error)?;
    if read == 0 {
        return Err("app-closed".to_string());
    }
    if line.len() > crate::mcp::paths::MAX_REQUEST_BYTES {
        return Err("app-error".to_string());
    }
    let response: Value = serde_json::from_str(line.trim()).map_err(|error| error.to_string())?;
    if let Some(error) = response.get("error").and_then(Value::as_str) {
        return Err(error.to_string());
    }
    Ok(response.get("result").cloned().unwrap_or(Value::Null))
}

/// The public error of a failed client socket operation: a write or a read
/// whose wait elapsed answers `app-timeout`.
#[cfg(unix)]
fn client_io_error(error: std::io::Error) -> String {
    if matches!(
        error.kind(),
        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
    ) {
        "app-timeout".to_string()
    } else {
        error.to_string()
    }
}

/// A pipe handle that moves to the connection thread. The handle stays valid
/// until that thread closes it.
#[cfg(windows)]
struct SendHandle(windows_sys::Win32::Foundation::HANDLE);

#[cfg(windows)]
unsafe impl Send for SendHandle {}

/// Serves one pipe connection on its own thread, then closes the handle. The
/// wrapper crosses the thread boundary as a whole value: a field access inside
/// the closure would capture only the raw pointer, without the Send impl.
#[cfg(windows)]
fn serve_pipe_thread<R: Responder + 'static>(handle: SendHandle, responder: std::sync::Arc<R>) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Pipes::DisconnectNamedPipe;
    let SendHandle(raw) = handle;
    serve_pipe_connection(raw, responder.as_ref());
    unsafe {
        DisconnectNamedPipe(raw);
        CloseHandle(raw);
    }
}

/// The cause of a refused pipe peer check. The public answer stays
/// `unauthorized` (or `app-closed` when the pipe is already disconnected);
/// the cause names the failed step for the assert messages of the tests on
/// the Windows runner, with no user data: only the Windows error code of the
/// failed call.
#[cfg(windows)]
#[cfg_attr(not(debug_assertions), allow(dead_code))]
#[derive(Debug)]
pub(crate) enum PipePeerCause {
    /// The process id call on the pipe handle failed.
    ProcessIdCall(u32),
    /// The pipe was already disconnected when the check ran.
    Disconnected(u32),
    /// OpenProcess on the peer process failed.
    ProcessOpen(u32),
    /// OpenProcessToken on the peer process failed.
    TokenOpen(u32),
    /// The token user query failed.
    TokenQuery(u32),
    /// The peer token user SID differs from the current user SID.
    SidDiffers,
    /// The current user SID could not be read.
    NoCurrentSid,
}

#[cfg(windows)]
#[cfg_attr(not(debug_assertions), allow(dead_code))]
impl PipePeerCause {
    /// The cause text for the test assert messages. No user data: only the
    /// error code of the failed call.
    pub(crate) fn detail(&self) -> String {
        match self {
            Self::ProcessIdCall(code) => {
                format!("the process id call failed (GetLastError {code})")
            }
            Self::Disconnected(code) => {
                format!("the pipe was already disconnected (GetLastError {code})")
            }
            Self::ProcessOpen(code) => format!("the process did not open ({code})"),
            Self::TokenOpen(code) => format!("the token did not open ({code})"),
            Self::TokenQuery(code) => {
                format!("the token query failed (GetLastError {code})")
            }
            Self::SidDiffers => "the SID differs".to_string(),
            Self::NoCurrentSid => "no current SID".to_string(),
        }
    }

    /// The public answer of a failed check. A pipe that is already
    /// disconnected answers `app-closed`; every other refusal answers
    /// `unauthorized`.
    pub(crate) fn public_answer(&self) -> &'static str {
        match self {
            Self::Disconnected(_) => "app-closed",
            _ => "unauthorized",
        }
    }
}

/// The public answer of a refused server check. A debug build appends the
/// cause, so the assert messages of the tests on the Windows runner print
/// the failed step; the release answer stays the plain public word.
#[cfg(windows)]
fn server_refusal_answer(cause: &PipePeerCause) -> String {
    #[cfg(debug_assertions)]
    {
        format!("{} ({})", cause.public_answer(), cause.detail())
    }
    #[cfg(not(debug_assertions))]
    {
        cause.public_answer().to_string()
    }
}

/// True when the error of a pipe call means the other end is gone.
#[cfg(windows)]
fn pipe_disconnected_error(code: u32) -> bool {
    use windows_sys::Win32::Foundation::{
        ERROR_BROKEN_PIPE, ERROR_NO_DATA, ERROR_PIPE_NOT_CONNECTED,
    };
    matches!(
        code,
        ERROR_BROKEN_PIPE | ERROR_NO_DATA | ERROR_PIPE_NOT_CONNECTED
    )
}

/// Returns the cause when the process with this id does not run as the
/// current user, and Ok(()) when it does. The check opens the process token
/// and compares the token user SID with the SID of the current user; a
/// failed API call or a missing token refuses. Process id reuse between the
/// read of the id and the open cannot cross the user boundary: a reused id
/// either fails the open (refused) or names a process of the same user,
/// which the same-user limit already accepts, and the pipe instance of a
/// dead client answers reads with a broken pipe, so no request is handled.
#[cfg(windows)]
fn process_runs_as_current_user(process_id: u32) -> Result<(), PipePeerCause> {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, HANDLE, HLOCAL};
    use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidA;
    use windows_sys::Win32::Security::{GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, process_id);
        if process.is_null() {
            return Err(PipePeerCause::ProcessOpen(GetLastError()));
        }
        let result = (|| {
            let mut token: HANDLE = std::ptr::null_mut();
            if OpenProcessToken(process, TOKEN_QUERY, &mut token) == 0 {
                return Err(PipePeerCause::TokenOpen(GetLastError()));
            }
            let checked = (|| {
                let mut size: u32 = 0;
                GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut size);
                if size == 0 {
                    return Err(PipePeerCause::TokenQuery(GetLastError()));
                }
                let mut buffer = vec![0u8; size as usize];
                if GetTokenInformation(
                    token,
                    TokenUser,
                    buffer.as_mut_ptr() as *mut core::ffi::c_void,
                    size,
                    &mut size,
                ) == 0
                {
                    return Err(PipePeerCause::TokenQuery(GetLastError()));
                }
                let user = &*(buffer.as_ptr() as *const TOKEN_USER);
                let mut sid_string: windows_sys::core::PSTR = std::ptr::null_mut();
                if ConvertSidToStringSidA(user.User.Sid, &mut sid_string) == 0 {
                    return Err(PipePeerCause::TokenQuery(GetLastError()));
                }
                let text = std::ffi::CStr::from_ptr(sid_string as *const i8)
                    .to_string_lossy()
                    .to_string();
                LocalFree(sid_string as HLOCAL);
                let Some(current) = current_user_sid() else {
                    return Err(PipePeerCause::NoCurrentSid);
                };
                if text != current {
                    return Err(PipePeerCause::SidDiffers);
                }
                Ok(())
            })();
            CloseHandle(token);
            checked
        })();
        CloseHandle(process);
        result
    }
}

/// The server-side check of the client: the client of a connected pipe
/// instance must run as the same user as the app, before any read. The check
/// reads the client process id from the pipe and compares the token of that
/// process with the current user. It does not impersonate:
/// ImpersonateNamedPipeClient impersonates the security context of the last
/// message READ from the pipe, so a check before the first read fails with
/// ERROR_CANNOT_IMPERSONATE and refuses every client. The process token
/// answers the same question without a read, and no request is handled
/// before this check and the secret. The pipe mode refuses remote clients at
/// connect, so the process id always names a local process; the security
/// descriptor refuses a different user before this check runs.
#[cfg(windows)]
fn pipe_client_check(handle: windows_sys::Win32::Foundation::HANDLE) -> Result<(), PipePeerCause> {
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::System::Pipes::GetNamedPipeClientProcessId;
    unsafe {
        let mut process_id: u32 = 0;
        if GetNamedPipeClientProcessId(handle, &mut process_id) == 0 {
            let code = GetLastError();
            return Err(if pipe_disconnected_error(code) {
                PipePeerCause::Disconnected(code)
            } else {
                PipePeerCause::ProcessIdCall(code)
            });
        }
        if process_id == 0 {
            return Err(PipePeerCause::ProcessIdCall(0));
        }
        process_runs_as_current_user(process_id)
    }
}

/// Returns true when the client of a connected pipe instance is the same
/// user as the app.
#[cfg(windows)]
fn pipe_client_is_same_user(handle: windows_sys::Win32::Foundation::HANDLE) -> bool {
    pipe_client_check(handle).is_ok()
}

/// The client-side check of the app: the process that owns the pipe server
/// must run as the same user as the client, so a pipe of a different user
/// never answers a call. The check keeps GetNamedPipeServerProcessId on the
/// client handle; the cause of a refusal names the failed step, and a pipe
/// that is already disconnected answers `app-closed`, not `unauthorized`.
#[cfg(windows)]
fn pipe_server_check(handle: windows_sys::Win32::Foundation::HANDLE) -> Result<(), PipePeerCause> {
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;
    unsafe {
        let mut process_id: u32 = 0;
        if GetNamedPipeServerProcessId(handle, &mut process_id) == 0 {
            let code = GetLastError();
            return Err(if pipe_disconnected_error(code) {
                PipePeerCause::Disconnected(code)
            } else {
                PipePeerCause::ProcessIdCall(code)
            });
        }
        if process_id == 0 {
            return Err(PipePeerCause::ProcessIdCall(0));
        }
        process_runs_as_current_user(process_id)
    }
}

/// One overlapped I/O operation on a pipe instance, with the event the
/// completion signals. Each guard serves one operation and drops only after
/// that operation completed or was cancelled and drained, so the OVERLAPPED
/// never moves while the system holds a pointer to it.
#[cfg(windows)]
struct PipeIo {
    overlapped: windows_sys::Win32::System::IO::OVERLAPPED,
    event: windows_sys::Win32::Foundation::HANDLE,
}

#[cfg(windows)]
impl PipeIo {
    fn new() -> Option<Self> {
        use windows_sys::Win32::System::Threading::CreateEventW;
        let event = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
        if event.is_null() {
            return None;
        }
        let overlapped = windows_sys::Win32::System::IO::OVERLAPPED {
            hEvent: event,
            ..Default::default()
        };
        Some(Self { overlapped, event })
    }
}

#[cfg(windows)]
impl Drop for PipeIo {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.event);
        }
    }
}

/// Waits for the operation of `io` on `handle`, up to `timeout` (None waits
/// without a bound). On a bound elapse or a wait failure the operation is
/// cancelled and drained before the guard drops. Returns the wait result.
#[cfg(windows)]
unsafe fn wait_pipe_io(
    handle: windows_sys::Win32::Foundation::HANDLE,
    io: &PipeIo,
    timeout: Option<Duration>,
) -> u32 {
    use windows_sys::Win32::Foundation::WAIT_OBJECT_0;
    use windows_sys::Win32::System::Threading::WaitForSingleObject;
    use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult};
    let millis = timeout
        .map(|limit| limit.as_millis() as u32)
        .unwrap_or(u32::MAX);
    let wait = WaitForSingleObject(io.event, millis);
    if wait == WAIT_OBJECT_0 {
        return wait;
    }
    // The bound elapsed or the wait failed: cancel and drain the operation
    // so the OVERLAPPED can drop safely.
    CancelIoEx(handle, &io.overlapped);
    let mut transferred = 0u32;
    GetOverlappedResult(handle, &io.overlapped, &mut transferred, 1);
    wait
}

/// The outcome of one accept on a pipe instance.
#[cfg(windows)]
enum PipeConnect {
    /// A client is connected.
    Connected,
    /// The client connected and closed before the accept completed.
    NoData,
    /// The accept failed.
    Failed,
}

/// Accepts one client on the instance with an overlapped connect. The accept
/// wait is the normal block point of the listener, like the incoming loop of
/// the Unix socket; the per-connection waits are bounded in
/// serve_pipe_connection.
#[cfg(windows)]
fn pipe_connect(handle: windows_sys::Win32::Foundation::HANDLE) -> PipeConnect {
    use windows_sys::Win32::Foundation::{
        GetLastError, ERROR_IO_PENDING, ERROR_NO_DATA, ERROR_PIPE_CONNECTED, WAIT_OBJECT_0,
    };
    use windows_sys::Win32::System::Pipes::ConnectNamedPipe;
    use windows_sys::Win32::System::IO::GetOverlappedResult;
    let Some(mut io) = PipeIo::new() else {
        return PipeConnect::Failed;
    };
    unsafe {
        if ConnectNamedPipe(handle, &mut io.overlapped) != 0 {
            return PipeConnect::Connected;
        }
        let code = GetLastError();
        if code == ERROR_PIPE_CONNECTED {
            return PipeConnect::Connected;
        }
        if code == ERROR_NO_DATA {
            return PipeConnect::NoData;
        }
        if code != ERROR_IO_PENDING {
            return PipeConnect::Failed;
        }
        if wait_pipe_io(handle, &io, None) != WAIT_OBJECT_0 {
            return PipeConnect::Failed;
        }
        let mut transferred = 0u32;
        if GetOverlappedResult(handle, &io.overlapped, &mut transferred, 0) != 0 {
            return PipeConnect::Connected;
        }
        match GetLastError() {
            ERROR_NO_DATA => PipeConnect::NoData,
            ERROR_PIPE_CONNECTED => PipeConnect::Connected,
            _ => PipeConnect::Failed,
        }
    }
}

/// The failure of one pipe I/O operation.
#[cfg(windows)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PipeIoError {
    /// The bounded wait elapsed; the operation was cancelled and drained.
    Timeout,
    /// The peer is gone or the call failed.
    Closed,
}

/// Reads once from the pipe instance with an overlapped operation. A bounded
/// wait returns Err when it elapses, after the operation is cancelled and
/// drained; Err also returns when the peer is gone or the call fails. None
/// waits without a bound, the steady state of a served connection, like the
/// Unix read.
#[cfg(windows)]
fn pipe_read(
    handle: windows_sys::Win32::Foundation::HANDLE,
    buffer: &mut [u8],
    timeout: Option<Duration>,
) -> Result<usize, PipeIoError> {
    use windows_sys::Win32::Foundation::{
        GetLastError, ERROR_IO_PENDING, WAIT_OBJECT_0, WAIT_TIMEOUT,
    };
    use windows_sys::Win32::Storage::FileSystem::ReadFile;
    use windows_sys::Win32::System::IO::GetOverlappedResult;
    let Some(mut io) = PipeIo::new() else {
        return Err(PipeIoError::Closed);
    };
    unsafe {
        let mut bytes = 0u32;
        if ReadFile(
            handle,
            buffer.as_mut_ptr(),
            buffer.len() as u32,
            &mut bytes,
            &mut io.overlapped,
        ) != 0
        {
            let mut transferred = 0u32;
            if GetOverlappedResult(handle, &io.overlapped, &mut transferred, 0) == 0 {
                return Err(PipeIoError::Closed);
            }
            return Ok(transferred as usize);
        }
        if GetLastError() != ERROR_IO_PENDING {
            return Err(PipeIoError::Closed);
        }
        let wait = wait_pipe_io(handle, &io, timeout);
        if wait != WAIT_OBJECT_0 {
            return Err(if wait == WAIT_TIMEOUT {
                PipeIoError::Timeout
            } else {
                PipeIoError::Closed
            });
        }
        let mut transferred = 0u32;
        if GetOverlappedResult(handle, &io.overlapped, &mut transferred, 0) == 0 {
            return Err(PipeIoError::Closed);
        }
        Ok(transferred as usize)
    }
}

/// Writes once to the pipe instance with an overlapped operation, with the
/// same wait rules as pipe_read. The write must transfer every byte.
#[cfg(windows)]
fn pipe_write(
    handle: windows_sys::Win32::Foundation::HANDLE,
    bytes: &[u8],
    timeout: Option<Duration>,
) -> Result<(), PipeIoError> {
    use windows_sys::Win32::Foundation::{
        GetLastError, ERROR_IO_PENDING, WAIT_OBJECT_0, WAIT_TIMEOUT,
    };
    use windows_sys::Win32::Storage::FileSystem::WriteFile;
    use windows_sys::Win32::System::IO::GetOverlappedResult;
    let Some(mut io) = PipeIo::new() else {
        return Err(PipeIoError::Closed);
    };
    unsafe {
        let mut written = 0u32;
        if WriteFile(
            handle,
            bytes.as_ptr(),
            bytes.len() as u32,
            &mut written,
            &mut io.overlapped,
        ) != 0
        {
            let mut transferred = 0u32;
            if GetOverlappedResult(handle, &io.overlapped, &mut transferred, 0) == 0
                || transferred as usize != bytes.len()
            {
                return Err(PipeIoError::Closed);
            }
            return Ok(());
        }
        if GetLastError() != ERROR_IO_PENDING {
            return Err(PipeIoError::Closed);
        }
        let wait = wait_pipe_io(handle, &io, timeout);
        if wait != WAIT_OBJECT_0 {
            return Err(if wait == WAIT_TIMEOUT {
                PipeIoError::Timeout
            } else {
                PipeIoError::Closed
            });
        }
        let mut transferred = 0u32;
        if GetOverlappedResult(handle, &io.overlapped, &mut transferred, 0) == 0
            || transferred as usize != bytes.len()
        {
            return Err(PipeIoError::Closed);
        }
        Ok(())
    }
}

/// The failure of one instance creation.
#[cfg(windows)]
enum InstanceCreateError {
    /// Every instance of the name is busy; the caller waits and tries again.
    Busy,
    /// The security descriptor failed to build; the caller stops (fail
    /// closed), because an instance without it would fall back to the
    /// default security of the process.
    NoDescriptor,
    /// Any other failure, with the GetLastError code.
    Failed(u32),
}

/// Creates one pipe instance of the name. The first instance of the run
/// carries the first-instance flag; every instance is overlapped, so the
/// connection waits can be bounded.
#[cfg(windows)]
fn create_pipe_instance(
    wide_name: &[u16],
    first: bool,
) -> Result<windows_sys::Win32::Foundation::HANDLE, InstanceCreateError> {
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_PIPE_BUSY, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED, PIPE_ACCESS_DUPLEX,
    };
    use windows_sys::Win32::System::Pipes::{
        CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_WAIT,
    };
    let Some(mut security) = pipe_security_attributes() else {
        return Err(InstanceCreateError::NoDescriptor);
    };
    let security_ptr =
        &mut security.attributes as *mut windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
    let mut open_mode = PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED;
    if first {
        open_mode |= FILE_FLAG_FIRST_PIPE_INSTANCE;
    }
    unsafe {
        let handle = CreateNamedPipeW(
            wide_name.as_ptr(),
            open_mode,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            PIPE_INSTANCE_CAP,
            65536,
            65536,
            0,
            security_ptr,
        );
        if handle == INVALID_HANDLE_VALUE {
            let code = GetLastError();
            return Err(if code == ERROR_PIPE_BUSY {
                InstanceCreateError::Busy
            } else {
                InstanceCreateError::Failed(code)
            });
        }
        Ok(handle)
    }
}

/// The app-side listener on Windows: a named pipe limited to the current
/// user. Binds the pipe with a security descriptor that grants access to the
/// current user SID only and a pipe mode that refuses remote clients; no
/// network listener exists at any time.
#[cfg(windows)]
pub struct AppListener {
    pipe_name: String,
    /// The bind instance, kept so the name is never free between the bind
    /// and the first accept: run() serves it as the first instance of the
    /// loop. None once run() took it.
    first_instance: Option<SendHandle>,
    /// The secret this bind wrote, so a drop that never ran removes only
    /// this run's secret, never the secret of another run. None once run()
    /// took the cleanup over.
    bind_secret: Option<String>,
}

#[cfg(windows)]
impl Drop for AppListener {
    /// A listener that never ran still holds the bind instance and the
    /// published secret: close the instance and remove the secret this bind
    /// wrote. The secret file is removed only when its first line still
    /// matches this bind, so the drop never removes the secret of another
    /// run. run() takes the instance and the secret over, so the drop of a
    /// listener that ran does not trigger this path a second time.
    fn drop(&mut self) {
        if let Some(instance) = self.first_instance.take() {
            unsafe {
                windows_sys::Win32::Foundation::CloseHandle(instance.0);
            }
        }
        if let Some(secret) = self.bind_secret.take() {
            remove_own_app_secret(&secret);
        }
    }
}

#[cfg(windows)]
impl AppListener {
    /// Creates the first pipe instance and keeps it. The name is random for
    /// this run and published in the secret file; the security descriptor
    /// limits the pipe to the current user, the pipe mode refuses a client
    /// that connects through the network, and the first-instance flag
    /// refuses a second creator of the same name. The instance stays open
    /// until run() serves it, so the name is never free between the bind and
    /// the first accept. The operating system removes the pipe when the last
    /// handle closes, so a stale pipe of a previous run cannot exist. The
    /// bind writes the per-run secret of this app run. A descriptor that
    /// fails to build refuses the bind: a pipe without it would fall back to
    /// the default security of the process.
    pub fn bind() -> Result<Self, String> {
        let name = pipe_name();
        let wide_name: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        let handle = match create_pipe_instance(&wide_name, true) {
            Ok(handle) => handle,
            Err(InstanceCreateError::NoDescriptor) => {
                return Err("the pipe security descriptor failed to build".to_string());
            }
            Err(InstanceCreateError::Busy) => {
                return Err("the named pipe failed (GetLastError 231)".to_string());
            }
            Err(InstanceCreateError::Failed(code)) => {
                return Err(format!("the named pipe failed (GetLastError {code})"));
            }
        };
        // A secret file of a previous run is stale once this instance binds:
        // remove it before the new secret is written.
        remove_app_secret();
        let secret = match write_app_secret(&name) {
            Ok(secret) => secret,
            Err(error) => {
                unsafe {
                    windows_sys::Win32::Foundation::CloseHandle(handle);
                }
                return Err(error);
            }
        };
        Ok(Self {
            pipe_name: name,
            first_instance: Some(SendHandle(handle)),
            bind_secret: Some(secret),
        })
    }

    /// Serves the connections until the listener is dropped. Each connection
    /// runs on its own thread with the shared responder. The bind instance
    /// is the first instance of the loop, so the name is never free between
    /// the bind and the first accept. A busy instance creation waits and
    /// tries again instead of stopping the listener, and an early client
    /// close recycles its instance: no connection failure stops the listener
    /// for the life of the app.
    pub fn run<R: Responder + 'static>(
        mut self,
        responder: std::sync::Arc<R>,
    ) -> std::thread::JoinHandle<()> {
        std::thread::spawn(move || {
            use windows_sys::Win32::Foundation::CloseHandle;
            use windows_sys::Win32::System::Pipes::DisconnectNamedPipe;
            // run() takes the instance and the secret cleanup over, so the
            // drop of this listener at the end of the loop does not run the
            // never-ran path a second time.
            let pipe_name = std::mem::take(&mut self.pipe_name);
            let mut first = self.first_instance.take();
            let own_secret = self.bind_secret.take();
            let wide_name: Vec<u16> = pipe_name.encode_utf16().chain(std::iter::once(0)).collect();
            loop {
                let handle = match first.take() {
                    Some(instance) => instance.0,
                    None => match create_pipe_instance(&wide_name, false) {
                        Ok(handle) => handle,
                        // Every instance is busy: wait and try again instead
                        // of stopping the listener. The pause keeps the retry
                        // from becoming a busy loop.
                        Err(InstanceCreateError::Busy) => {
                            std::thread::sleep(INSTANCE_RETRY_DELAY);
                            continue;
                        }
                        // A descriptor that fails to build, or any other
                        // creation failure, stops the listener (fail closed).
                        Err(InstanceCreateError::NoDescriptor)
                        | Err(InstanceCreateError::Failed(_)) => break,
                    },
                };
                match pipe_connect(handle) {
                    PipeConnect::Connected => {}
                    // The client connected and closed before the accept
                    // completed: nobody is connected. Recycle the instance
                    // and accept the next client; one early close must not
                    // stop the listener.
                    PipeConnect::NoData => {
                        unsafe {
                            DisconnectNamedPipe(handle);
                            CloseHandle(handle);
                        }
                        continue;
                    }
                    // Any other accept failure stops the listener (fail
                    // closed).
                    PipeConnect::Failed => {
                        unsafe {
                            CloseHandle(handle);
                        }
                        break;
                    }
                }
                // The pipe client token check: a different user never
                // reaches the responder.
                if !pipe_client_is_same_user(handle) {
                    unsafe {
                        DisconnectNamedPipe(handle);
                        CloseHandle(handle);
                    }
                    continue;
                }
                let responder = std::sync::Arc::clone(&responder);
                let handle = SendHandle(handle);
                std::thread::spawn(move || serve_pipe_thread(handle, responder));
            }
            if let Some(secret) = own_secret {
                remove_own_app_secret(&secret);
            }
        })
    }
}

/// Writes one response line to the pipe. Returns false when the write fails
/// or the bounded wait elapses.
#[cfg(windows)]
fn write_pipe_line(handle: windows_sys::Win32::Foundation::HANDLE, bytes: &[u8]) -> bool {
    pipe_write(handle, bytes, Some(PIPE_WRITE_TIMEOUT)).is_ok()
}

/// Serves one Windows pipe connection until the peer closes it. The protocol
/// is the same newline-delimited JSON as the Unix socket, with the same line
/// cap. The wait for the next complete request is bounded: the first request
/// by FIRST_REQUEST_TIMEOUT, every later one by IDLE_REQUEST_TIMEOUT. A
/// client that connects and stays silent, or that stays open after an
/// answered request, holds its thread and instance only until the bound
/// elapses. The bound covers the whole wait for a complete line: the bytes of
/// an unfinished line do not extend it. The time the responder takes to
/// answer is outside the bound, so a long confirmation dialog is not cut.
#[cfg(windows)]
fn serve_pipe_connection<R: Responder>(
    handle: windows_sys::Win32::Foundation::HANDLE,
    responder: &R,
) {
    let expected_secret = app_secret();
    let mut pending: Vec<u8> = Vec::new();
    // True while the rest of a refused oversized line still arrives. That
    // rest gets no second answer, so the next request stays in step.
    let mut discarding = false;
    // The deadline of the wait for the next complete request. An answered
    // request starts a new idle wait with its own bound.
    let mut deadline = std::time::Instant::now() + first_request_bound();
    let idle_bound = idle_request_bound();
    loop {
        let remaining = deadline.saturating_duration_since(std::time::Instant::now());
        if remaining.is_zero() {
            // The bound elapsed before the next complete request: the
            // connection is idle and gives its instance back.
            return;
        }
        let mut buffer = [0u8; 65536];
        let read = match pipe_read(handle, &mut buffer, Some(remaining)) {
            Ok(read) => read,
            Err(_) => return,
        };
        if read == 0 {
            return;
        }
        pending.extend_from_slice(&buffer[..read]);
        // Answer every complete line, in order.
        while let Some(newline) = pending.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = pending.drain(..=newline).collect();
            if std::mem::take(&mut discarding) {
                continue;
            }
            if line.len() > crate::mcp::paths::MAX_REQUEST_BYTES {
                if !write_pipe_line(handle, b"{\"id\":null,\"error\":\"too-large\"}\n") {
                    return;
                }
                continue;
            }
            let text = String::from_utf8_lossy(&line);
            let request: Value = match serde_json::from_str(text.trim()) {
                Ok(request) => request,
                Err(_) => {
                    if !write_pipe_line(handle, b"{\"id\":null,\"error\":\"parse\"}\n") {
                        return;
                    }
                    continue;
                }
            };
            let id = request.get("id").and_then(Value::as_u64).unwrap_or(0);
            // The per-run secret: a request without the
            // current secret of the running app is refused and the connection
            // closes.
            let presented = request
                .get("secret")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let authorized = match &expected_secret {
                Some(secret) => presented == secret,
                None => false,
            };
            if !authorized {
                // The refusal line is in the pipe buffer once the write
                // completes. Wait a bounded time for the client to read it
                // and leave, then disconnect: a client that never reads holds
                // its thread and instance only until REFUSAL_LINGER elapses.
                // The bounded wait replaces the flush of the earlier code,
                // which could block without a limit.
                if write_pipe_line(
                    handle,
                    format!("{{\"id\":{id},\"error\":\"unauthorized\"}}\n").as_bytes(),
                ) {
                    let mut sink = [0u8; 1024];
                    let _ = pipe_read(handle, &mut sink, Some(REFUSAL_LINGER));
                }
                return;
            }
            let method = request
                .get("method")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let params = request.get("params").cloned().unwrap_or(Value::Null);
            let response = match responder.respond(&method, &params) {
                Ok(result) => json!({ "id": id, "result": result }),
                Err(error) => json!({ "id": id, "error": error }),
            };
            if !write_pipe_line(handle, format!("{response}\n").as_bytes()) {
                return;
            }
            // An answered request starts a new idle wait with its own
            // bound. The time the responder took is not idle time: the
            // bound starts only now, when the answer is written.
            deadline = std::time::Instant::now() + idle_bound;
        }
        // A peer that never sends a newline cannot grow the buffer without
        // bound.
        if pending.len() > crate::mcp::paths::MAX_REQUEST_BYTES {
            if !discarding && !write_pipe_line(handle, b"{\"id\":null,\"error\":\"too-large\"}\n") {
                return;
            }
            discarding = true;
            pending.clear();
        }
    }
}

/// Asks the running app one question over the Windows named pipe. Returns the
/// result value, or the error when the app is closed or the call fails. The
/// client presents the per-run secret of the running app. The write and the
/// read are bounded by the timeout of the caller, like the Unix client sets
/// both socket timeouts: a wait that elapses answers `app-timeout`, a peer
/// that is gone answers `app-closed`.
#[cfg(windows)]
pub fn query_app(method: &str, params: &Value, timeout: Duration) -> Result<Value, String> {
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_PIPE_BUSY, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, FILE_FLAG_OVERLAPPED, FILE_GENERIC_READ, FILE_GENERIC_WRITE, OPEN_EXISTING,
    };

    let Some(secret) = app_secret() else {
        return Err("app-closed".to_string());
    };
    // The pipe name of this run is published in the secret file: it is
    // random per app start, so the client cannot compute it.
    let Some(name) = app_pipe_name() else {
        return Err("app-closed".to_string());
    };
    let wide_name: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let request = json!({ "id": 1, "method": method, "params": params, "secret": secret });
    let bytes = format!("{request}\n");

    unsafe {
        // The pipe instance of a just-started app may not exist yet, and a
        // busy pipe refuses a new client; retry the connect until the timeout
        // elapses.
        let start = std::time::Instant::now();
        let handle = loop {
            let handle = CreateFileW(
                wide_name.as_ptr(),
                FILE_GENERIC_READ | FILE_GENERIC_WRITE,
                0,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_OVERLAPPED,
                std::ptr::null_mut(),
            );
            if handle != INVALID_HANDLE_VALUE {
                break handle;
            }
            // Read the cause before any other call can replace it. A busy
            // pipe exists, so the app runs and did not answer in time.
            let busy = GetLastError() == ERROR_PIPE_BUSY;
            if start.elapsed() >= timeout {
                let code = if busy { "app-timeout" } else { "app-closed" };
                return Err(code.to_string());
            }
            std::thread::sleep(Duration::from_millis(10));
        };
        // The client authenticates the app: the process that owns the pipe
        // server must run as the same user. A pipe a same-user process
        // squatted with a guessed name fails here. The public answer stays
        // "unauthorized", or "app-closed" when the pipe is already
        // disconnected; a debug build appends the cause, which the assert
        // messages of the tests on the Windows runner print.
        if let Err(cause) = pipe_server_check(handle) {
            CloseHandle(handle);
            return Err(server_refusal_answer(&cause));
        }
        let result = (|| {
            // The write is bounded by the timeout of the caller.
            if let Err(error) = pipe_write(handle, bytes.as_bytes(), Some(timeout)) {
                return Err(client_io_error(error));
            }
            // Read the answer until the newline, like the Unix client reads
            // a full line. Each read is bounded by the timeout of the caller.
            let mut answer: Vec<u8> = Vec::new();
            loop {
                let mut buffer = [0u8; 65536];
                match pipe_read(handle, &mut buffer, Some(timeout)) {
                    Ok(0) => return Err("app-closed".to_string()),
                    Ok(read) => {
                        answer.extend_from_slice(&buffer[..read]);
                        if answer.contains(&b'\n') {
                            break;
                        }
                    }
                    Err(error) => return Err(client_io_error(error)),
                }
            }
            let line = String::from_utf8_lossy(&answer);
            let response: Value =
                serde_json::from_str(line.trim()).map_err(|error| error.to_string())?;
            if let Some(error) = response.get("error").and_then(Value::as_str) {
                return Err(error.to_string());
            }
            Ok(response.get("result").cloned().unwrap_or(Value::Null))
        })();
        CloseHandle(handle);
        result
    }
}

/// The public error of a failed client pipe operation: a wait that elapsed
/// answers `app-timeout`, like the Unix client, and a peer that is gone
/// answers `app-closed`.
#[cfg(windows)]
fn client_io_error(error: PipeIoError) -> String {
    match error {
        PipeIoError::Timeout => "app-timeout".to_string(),
        PipeIoError::Closed => "app-closed".to_string(),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::Arc;

    struct Mock;
    impl Responder for Mock {
        fn respond(&self, method: &str, params: &Value) -> Result<Value, String> {
            match method {
                "observation" => Ok(json!({
                    "tool": params.get("tool").cloned().unwrap_or(Value::Null),
                    "content": "# Mock document",
                })),
                "action" => Ok(json!({ "applied": true })),
                _ => Err("unknown-method".to_string()),
            }
        }
    }

    fn with_socket(test: impl FnOnce()) {
        let sequence = crate::mcp::consent::tests::unique_temp_dir("socket");
        std::fs::create_dir_all(&sequence).unwrap();
        std::env::set_var(SOCKET_ENV, sequence.join("agent.sock"));
        // The secret file and the store live in the data directory; keep them
        // in the temporary directory, never in the real one.
        std::env::set_var(crate::mcp::consent::DATA_DIR_ENV, &sequence);
        test();
        std::env::remove_var(SOCKET_ENV);
        std::env::remove_var(crate::mcp::consent::DATA_DIR_ENV);
        let _ = std::fs::remove_dir_all(sequence);
    }

    #[test]
    fn the_client_reaches_the_app_over_the_socket() {
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            let listener = AppListener::bind().expect("the socket binds");
            let path = socket_path();
            let handle = listener.run(Arc::new(Mock));
            let result = query_app(
                "observation",
                &json!({ "tool": "current_document" }),
                Duration::from_secs(5),
            )
            .expect("the app answers");
            assert_eq!(result["content"].as_str(), Some("# Mock document"));
            assert_eq!(result["tool"].as_str(), Some("current_document"));
            let action = query_app(
                "action",
                &json!({ "action": "edit-text" }),
                Duration::from_secs(5),
            )
            .expect("the action answers");
            assert_eq!(action["applied"].as_bool(), Some(true));
            drop(handle);
            let _ = std::fs::remove_file(&path);
        });
    }

    #[test]
    fn a_closed_app_returns_the_typed_error() {
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            let result = query_app("observation", &json!({}), Duration::from_secs(1));
            assert_eq!(result.unwrap_err(), "app-closed");
        });
    }

    #[test]
    fn the_client_write_is_bounded_by_the_caller_timeout() {
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            // A listener that never reads: a request larger than the socket
            // buffers fills them, and the write wait elapses.
            let listener = std::os::unix::net::UnixListener::bind(socket_path()).unwrap();
            write_secret_file("test-secret").expect("the secret file is written");
            let big = json!({ "pad": "A".repeat(8 * 1024 * 1024) });
            let result = query_app("observation", &big, Duration::from_millis(300));
            assert_eq!(result.unwrap_err(), "app-timeout");
            drop(listener);
        });
    }

    #[test]
    fn the_socket_file_is_limited_to_the_current_user() {
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            let listener = AppListener::bind().expect("the socket binds");
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(socket_path())
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600, "the socket must be owner-only");
            drop(listener);
            let _ = std::fs::remove_file(socket_path());
        });
    }

    #[test]
    fn an_unknown_method_returns_the_error() {
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            let listener = AppListener::bind().expect("the socket binds");
            let handle = listener.run(Arc::new(Mock));
            let result = query_app("nope", &json!({}), Duration::from_secs(5));
            assert_eq!(result.unwrap_err(), "unknown-method");
            drop(handle);
            let _ = std::fs::remove_file(socket_path());
        });
    }

    /// Sends one raw request line over the socket and reads one answer line.
    fn raw_exchange(request: &str) -> String {
        use std::io::{BufRead, BufReader, Write};
        let stream = UnixStream::connect(socket_path()).expect("the socket connects");
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut writer = stream.try_clone().unwrap();
        writer.write_all(request.as_bytes()).unwrap();
        writer.write_all(b"\n").unwrap();
        let mut reader = BufReader::new(stream);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        line
    }

    #[test]
    fn a_request_without_the_secret_is_refused() {
        // The app must not answer a client that did not
        // present the per-run secret of the running app.
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            let listener = AppListener::bind().expect("the socket binds");
            let _handle = listener.run(Arc::new(Mock));
            let answer = raw_exchange(
                "{\"id\":1,\"method\":\"observation\",\"params\":{\"tool\":\"current_document\"}}",
            );
            assert!(
                answer.contains("unauthorized"),
                "a request without the secret must be refused: {answer}"
            );
        });
    }

    #[test]
    fn a_request_with_the_wrong_secret_is_refused() {
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            let listener = AppListener::bind().expect("the socket binds");
            let _handle = listener.run(Arc::new(Mock));
            let answer = raw_exchange(
                "{\"id\":1,\"method\":\"observation\",\"params\":{\"tool\":\"current_document\"},\"secret\":\"wrong\"}",
            );
            assert!(
                answer.contains("unauthorized"),
                "a wrong secret must be refused: {answer}"
            );
        });
    }

    #[test]
    fn a_client_without_the_secret_file_gets_app_closed() {
        // The client reads the per-run secret of the
        // running app; without the file there is no running app to talk to.
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            // A listener that never wrote a secret file (an impostor or a
            // stale socket): the client must not talk to it.
            let path = socket_path();
            let listener = UnixListener::bind(&path).expect("the raw socket binds");
            let _handle = std::thread::spawn(move || {
                for stream in listener.incoming() {
                    let Ok(mut stream) = stream else { break };
                    use std::io::Write;
                    let _ = stream.write_all(b"{\"id\":1,\"result\":{\"applied\":true}}\n");
                }
            });
            let result = query_app(
                "action",
                &json!({"action": "edit-text"}),
                Duration::from_secs(2),
            );
            assert_eq!(
                result.unwrap_err(),
                "app-closed",
                "a client without the secret file must not reach an impostor"
            );
        });
    }

    #[test]
    fn a_second_bind_does_not_take_over_a_live_socket() {
        // Nobody removes a live socket. A second bind
        // while the first listener runs must fail, not replace it.
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            let listener = AppListener::bind().expect("the first bind works");
            let _handle = listener.run(Arc::new(Mock));
            // Give the listener thread a moment to start serving.
            std::thread::sleep(Duration::from_millis(50));
            let second = AppListener::bind();
            assert!(
                second.is_err(),
                "a second bind must not take over a live socket"
            );
            // The first listener still answers.
            let result = query_app(
                "observation",
                &json!({ "tool": "current_document" }),
                Duration::from_secs(5),
            );
            assert!(result.is_ok(), "the first listener must still serve");
        });
    }

    #[test]
    fn a_stale_socket_file_is_replaced() {
        // A socket file that nothing listens on is stale and may be removed.
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            let path = socket_path();
            std::fs::write(&path, b"stale").unwrap();
            let listener = AppListener::bind().expect("a stale file is replaced");
            drop(listener);
            let _ = std::fs::remove_file(&path);
        });
    }

    #[test]
    fn an_oversized_socket_line_is_refused() {
        // The socket line has a cap, like the stdio
        // protocol. A peer that sends without bound gets a typed error.
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            let listener = AppListener::bind().expect("the socket binds");
            let _handle = listener.run(Arc::new(Mock));
            let secret = app_secret().expect("the app wrote its secret");
            let huge = format!(
                "{{\"id\":1,\"method\":\"observation\",\"params\":{{\"tool\":\"x\",\"pad\":\"{}\"}},\"secret\":\"{secret}\"}}",
                "A".repeat(crate::mcp::paths::MAX_REQUEST_BYTES)
            );
            let answer = raw_exchange(&huge);
            assert!(
                answer.contains("too-large"),
                "an oversized line must be refused: {}",
                &answer[..answer.len().min(200)]
            );
        });
    }

    #[test]
    fn an_oversized_line_without_a_newline_is_answered_within_the_bound() {
        // A peer that writes past the cap without a newline must get the
        // too-large answer while the read stays bounded: the app must not
        // wait for a newline that never comes and must not allocate the
        // whole line. The next request of a correct peer must still work on
        // the same connection.
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        with_socket(|| {
            let listener = AppListener::bind().expect("the socket binds");
            let _handle = listener.run(Arc::new(Mock));
            let secret = app_secret().expect("the app wrote its secret");
            let stream = UnixStream::connect(socket_path()).expect("the socket connects");
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut writer = stream.try_clone().unwrap();
            // Past the cap, no newline, and the connection stays open.
            writer
                .write_all(&vec![b'A'; crate::mcp::paths::MAX_REQUEST_BYTES + 1])
                .unwrap();
            let mut reader = BufReader::new(stream);
            let mut line = String::new();
            // The answer must arrive inside the read timeout: the read is
            // bounded, so it does not wait for the missing newline.
            reader
                .read_line(&mut line)
                .expect("the too-large answer arrives within the bound");
            assert!(line.contains("too-large"), "unexpected: {line}");
            // A correct peer terminates its oversized line and retries: the
            // next request on the same connection must still work.
            writer.write_all(b"\n").unwrap();
            let request = format!(
                "{{\"id\":1,\"method\":\"observation\",\"params\":{{\"tool\":\"current_document\"}},\"secret\":\"{secret}\"}}\n"
            );
            writer.write_all(request.as_bytes()).unwrap();
            line.clear();
            reader
                .read_line(&mut line)
                .expect("the next request is answered");
            assert!(
                line.contains("# Mock document"),
                "the next request of a correct peer must work: {line}"
            );
        });
    }

    #[test]
    fn the_socket_path_ignores_tmpdir() {
        // A GUI app has TMPDIR, an SSH session usually does
        // not; both must compute the same socket path. The alternate TMPDIR
        // is an existing directory so concurrent tests that read temp_dir()
        // keep working while this test holds the environment lock.
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let alternate = crate::mcp::consent::tests::unique_temp_dir("tmpdir-probe");
        std::fs::create_dir_all(&alternate).unwrap();
        let original = std::env::var_os("TMPDIR");
        let before = socket_path();
        std::env::set_var("TMPDIR", &alternate);
        let during = socket_path();
        match &original {
            Some(value) => std::env::set_var("TMPDIR", value),
            None => std::env::remove_var("TMPDIR"),
        }
        let after = socket_path();
        let _ = std::fs::remove_dir_all(&alternate);
        assert_eq!(before, during, "the socket path must not depend on TMPDIR");
        assert_eq!(before, after, "the socket path must not depend on TMPDIR");
    }
}

#[cfg(all(test, windows))]
mod pipe_tests {
    use super::*;
    use std::sync::Arc;

    struct Mock;
    impl Responder for Mock {
        fn respond(&self, method: &str, params: &Value) -> Result<Value, String> {
            match method {
                "observation" => Ok(json!({
                    "tool": params.get("tool").cloned().unwrap_or(Value::Null),
                    "content": "# Mock document",
                })),
                _ => Err("unknown-method".to_string()),
            }
        }
    }

    /// Runs a test with a unique pipe name and a temporary data directory.
    /// Removes the overrides also when an assertion fails, so one failed
    /// test cannot change the bounds of the next ones.
    struct EnvReset;
    impl Drop for EnvReset {
        fn drop(&mut self) {
            for name in [
                SOCKET_ENV,
                crate::mcp::consent::DATA_DIR_ENV,
                "MDSH_PIPE_FIRST_REQUEST_MS",
                "MDSH_PIPE_IDLE_REQUEST_MS",
            ] {
                std::env::remove_var(name);
            }
        }
    }

    /// The environment overrides are process-global, so the tests serialize
    /// on the shared lock. A unique pipe name per test keeps the listener
    /// thread of a previous test from answering.
    fn with_pipe(test: impl FnOnce()) {
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let _reset = EnvReset;
        let sequence = crate::mcp::consent::tests::unique_temp_dir("pipe");
        std::fs::create_dir_all(&sequence).unwrap();
        let tag = sequence
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| "deckmark-pipe-test".to_string());
        std::env::set_var(SOCKET_ENV, format!(r"\\.\pipe\{tag}"));
        std::env::set_var(crate::mcp::consent::DATA_DIR_ENV, &sequence);
        test();
        let _ = std::fs::remove_dir_all(sequence);
    }

    /// Connects to the pipe of the test and exchanges one raw request line,
    /// without the helper that presents the secret.
    fn raw_pipe_request(line: &str) -> String {
        use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::Storage::FileSystem::{
            CreateFileW, ReadFile, WriteFile, FILE_GENERIC_READ, FILE_GENERIC_WRITE, OPEN_EXISTING,
        };
        let wide_name: Vec<u16> = pipe_name()
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        unsafe {
            let mut handle = INVALID_HANDLE_VALUE;
            for _ in 0..100 {
                handle = CreateFileW(
                    wide_name.as_ptr(),
                    FILE_GENERIC_READ | FILE_GENERIC_WRITE,
                    0,
                    std::ptr::null(),
                    OPEN_EXISTING,
                    0,
                    std::ptr::null_mut(),
                );
                if handle != INVALID_HANDLE_VALUE {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            assert_ne!(handle, INVALID_HANDLE_VALUE, "the pipe accepts a client");
            let bytes = format!("{line}\n");
            let mut written: u32 = 0;
            WriteFile(
                handle,
                bytes.as_ptr(),
                bytes.len() as u32,
                &mut written,
                std::ptr::null_mut(),
            );
            let mut buffer = [0u8; 65536];
            let mut read: u32 = 0;
            ReadFile(
                handle,
                buffer.as_mut_ptr(),
                buffer.len() as u32,
                &mut read,
                std::ptr::null_mut(),
            );
            CloseHandle(handle);
            String::from_utf8_lossy(&buffer[..read as usize]).into_owned()
        }
    }

    /// Opens a client handle on the published pipe name, retrying while no
    /// instance is free. Returns INVALID_HANDLE_VALUE when no instance
    /// answered within the retries.
    fn connect_client_handle(retries: u32) -> windows_sys::Win32::Foundation::HANDLE {
        use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
        use windows_sys::Win32::Storage::FileSystem::{
            CreateFileW, FILE_GENERIC_READ, FILE_GENERIC_WRITE, OPEN_EXISTING,
        };
        let name = app_pipe_name().expect("the bind publishes the pipe name");
        let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            for _ in 0..retries {
                let handle = CreateFileW(
                    wide.as_ptr(),
                    FILE_GENERIC_READ | FILE_GENERIC_WRITE,
                    0,
                    std::ptr::null(),
                    OPEN_EXISTING,
                    0,
                    std::ptr::null_mut(),
                );
                if handle != INVALID_HANDLE_VALUE {
                    return handle;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            INVALID_HANDLE_VALUE
        }
    }

    #[test]
    fn a_client_that_connects_and_closes_early_does_not_stop_the_listener() {
        with_pipe(|| {
            let listener = AppListener::bind().expect("the pipe binds");
            let _handle = listener.run(Arc::new(Mock));
            // Connect and close at once, before the accept completes.
            for _ in 0..8 {
                let handle = connect_client_handle(100);
                if handle != windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
                    unsafe {
                        windows_sys::Win32::Foundation::CloseHandle(handle);
                    }
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            let result = query_app(
                "observation",
                &json!({ "tool": "current_document" }),
                Duration::from_secs(10),
            )
            .expect("the listener survives the early closes");
            assert_eq!(result["content"].as_str(), Some("# Mock document"));
        });
    }

    /// Issues one overlapped read on a client handle and waits up to
    /// `timeout` for it. Returns (completed, ok, transferred): completed is
    /// false only when the wait elapsed with the operation still pending
    /// (the operation is then cancelled and drained).
    fn client_read_once(
        handle: windows_sys::Win32::Foundation::HANDLE,
        timeout: Duration,
    ) -> (bool, bool, u32) {
        use windows_sys::Win32::Foundation::{GetLastError, ERROR_IO_PENDING, WAIT_OBJECT_0};
        use windows_sys::Win32::Storage::FileSystem::ReadFile;
        use windows_sys::Win32::System::IO::GetOverlappedResult;
        let mut io = PipeIo::new().expect("the event exists");
        let mut buffer = [0u8; 1024];
        unsafe {
            let mut bytes = 0u32;
            if ReadFile(
                handle,
                buffer.as_mut_ptr(),
                buffer.len() as u32,
                &mut bytes,
                &mut io.overlapped,
            ) != 0
            {
                let mut transferred = 0u32;
                let ok = GetOverlappedResult(handle, &io.overlapped, &mut transferred, 0) != 0;
                return (true, ok, transferred);
            }
            if GetLastError() != ERROR_IO_PENDING {
                // The call failed at once: the pipe reached a terminal state.
                return (true, false, 0);
            }
            let wait = wait_pipe_io(handle, &io, Some(timeout));
            if wait != WAIT_OBJECT_0 {
                return (false, false, 0);
            }
            let mut transferred = 0u32;
            let ok = GetOverlappedResult(handle, &io.overlapped, &mut transferred, 0) != 0;
            (true, ok, transferred)
        }
    }

    #[test]
    fn the_rest_of_an_oversized_line_gets_no_second_answer() {
        use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::Storage::FileSystem::{ReadFile, WriteFile};
        with_pipe(|| {
            let listener = AppListener::bind().expect("the pipe binds");
            let _handle = listener.run(Arc::new(Mock));
            let secret = app_secret().expect("the app wrote its secret");
            let handle = connect_client_handle(100);
            assert_ne!(handle, INVALID_HANDLE_VALUE, "the client connects");
            let write = |bytes: &[u8]| unsafe {
                let mut written = 0u32;
                let ok = WriteFile(
                    handle,
                    bytes.as_ptr(),
                    bytes.len() as u32,
                    &mut written,
                    std::ptr::null_mut(),
                );
                assert_ne!(ok, 0, "the client writes");
                assert_eq!(written as usize, bytes.len());
            };
            let read = || unsafe {
                let mut buffer = [0u8; 1024];
                let mut length = 0u32;
                let ok = ReadFile(
                    handle,
                    buffer.as_mut_ptr(),
                    buffer.len() as u32,
                    &mut length,
                    std::ptr::null_mut(),
                );
                assert_ne!(ok, 0, "the client reads");
                String::from_utf8_lossy(&buffer[..length as usize]).into_owned()
            };
            write(&vec![b'A'; crate::mcp::paths::MAX_REQUEST_BYTES + 1]);
            let refused = read();
            assert_eq!(refused.trim_end(), r#"{"id":null,"error":"too-large"}"#);
            // The rest of the line ends, then a correct request follows.
            let request = json!({
                "id": 1,
                "method": "observation",
                "params": { "tool": "current_document" },
                "secret": secret,
            });
            write(format!("AAAA\n{request}\n").as_bytes());
            let answer = read();
            assert!(answer.contains("# Mock document"), "unexpected: {answer}");
            // One read can carry two answers, so the text above is not enough.
            assert!(
                !answer.contains(r#""id":null"#),
                "a second answer: {answer}"
            );
            unsafe {
                CloseHandle(handle);
            }
        });
    }

    #[test]
    fn silent_clients_do_not_stop_the_listener() {
        with_pipe(|| {
            let listener = AppListener::bind().expect("the pipe binds");
            let _handle = listener.run(Arc::new(Mock));
            // Twenty clients connect and stay silent. The instance cap lets
            // only PIPE_INSTANCE_CAP of them hold an instance at once.
            let mut held = Vec::new();
            for _ in 0..20 {
                let handle = connect_client_handle(200);
                if handle != windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
                    held.push(handle);
                }
            }
            assert_eq!(
                held.len(),
                PIPE_INSTANCE_CAP as usize,
                "the cap lets {PIPE_INSTANCE_CAP} silent clients hold the pipe"
            );
            // The silent clients leave; a correct client then gets its
            // answer.
            for handle in held.drain(..) {
                unsafe {
                    windows_sys::Win32::Foundation::CloseHandle(handle);
                }
            }
            let result = query_app(
                "observation",
                &json!({ "tool": "current_document" }),
                Duration::from_secs(10),
            )
            .expect("the app answers after the silent clients leave");
            assert_eq!(result["content"].as_str(), Some("# Mock document"));
        });
    }

    #[test]
    fn a_silent_client_is_dropped_after_the_first_request_bound() {
        with_pipe(|| {
            // The tests inject a short first-request bound, so the suite
            // does not wait for the production value.
            std::env::set_var("MDSH_PIPE_FIRST_REQUEST_MS", "1000");
            let listener = AppListener::bind().expect("the pipe binds");
            let _handle = listener.run(Arc::new(Mock));
            // Hold every instance with a client that connects and stays
            // silent, and never let them leave.
            let mut held = Vec::new();
            for _ in 0..PIPE_INSTANCE_CAP {
                let handle = connect_client_handle(200);
                assert_ne!(
                    handle,
                    windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE,
                    "a silent client connects"
                );
                held.push(handle);
            }
            // The listener must take the instances back after the
            // first-request bound, so a correct client gets its answer
            // while the silent clients still hold their handles.
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let _ = tx.send(query_app(
                    "observation",
                    &json!({ "tool": "current_document" }),
                    Duration::from_secs(60),
                ));
            });
            let result = rx
                .recv_timeout(Duration::from_secs(45))
                .expect("the answer arrives after the first-request bound")
                .expect("the app answers after the silent clients time out");
            assert_eq!(result["content"].as_str(), Some("# Mock document"));
            for handle in held.drain(..) {
                unsafe {
                    windows_sys::Win32::Foundation::CloseHandle(handle);
                }
            }
        });
    }

    #[test]
    fn a_refused_client_that_never_reads_is_dropped_after_the_linger() {
        with_pipe(|| {
            let listener = AppListener::bind().expect("the pipe binds");
            let _handle = listener.run(Arc::new(Mock));
            use windows_sys::Win32::Foundation::{
                CloseHandle, GetLastError, ERROR_IO_PENDING, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
            };
            use windows_sys::Win32::Storage::FileSystem::{
                CreateFileW, WriteFile, FILE_FLAG_OVERLAPPED, FILE_GENERIC_READ,
                FILE_GENERIC_WRITE, OPEN_EXISTING,
            };
            let name = app_pipe_name().expect("the bind publishes the pipe name");
            let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
            unsafe {
                let handle = CreateFileW(
                    wide.as_ptr(),
                    FILE_GENERIC_READ | FILE_GENERIC_WRITE,
                    0,
                    std::ptr::null(),
                    OPEN_EXISTING,
                    FILE_FLAG_OVERLAPPED,
                    std::ptr::null_mut(),
                );
                assert_ne!(handle, INVALID_HANDLE_VALUE, "the client connects");
                // A request without the secret, then the client never reads.
                let line = b"{\"id\":1,\"method\":\"observation\",\"params\":{}}\n";
                let mut io = PipeIo::new().expect("the event exists");
                let mut written = 0u32;
                if WriteFile(
                    handle,
                    line.as_ptr(),
                    line.len() as u32,
                    &mut written,
                    &mut io.overlapped,
                ) == 0
                {
                    assert_eq!(GetLastError(), ERROR_IO_PENDING, "the write is pending");
                    let wait = wait_pipe_io(handle, &io, Some(Duration::from_secs(5)));
                    assert_eq!(wait, WAIT_OBJECT_0, "the write completes");
                }
                // Past the linger the server has disconnected the client
                // that never read: the first read drains the refusal (or
                // fails), and the second read completes with an error or no
                // data instead of blocking.
                std::thread::sleep(REFUSAL_LINGER + Duration::from_secs(2));
                let (completed, _, _) = client_read_once(handle, Duration::from_secs(10));
                assert!(completed, "the first read completes");
                let (completed, ok, transferred) =
                    client_read_once(handle, Duration::from_secs(10));
                assert!(
                    completed,
                    "the server disconnected the refused client after the linger"
                );
                assert!(
                    !ok || transferred == 0,
                    "the second read sees the disconnect"
                );
                CloseHandle(handle);
            }
        });
    }

    #[test]
    fn the_client_reaches_the_app_over_the_pipe() {
        with_pipe(|| {
            let listener = AppListener::bind().expect("the pipe binds");
            let _handle = listener.run(Arc::new(Mock));
            let result = query_app(
                "observation",
                &json!({ "tool": "current_document" }),
                Duration::from_secs(5),
            )
            .expect("the app answers");
            assert_eq!(result["content"].as_str(), Some("# Mock document"));
            assert_eq!(result["tool"].as_str(), Some("current_document"));
        });
    }

    #[test]
    fn a_request_without_the_secret_is_refused() {
        with_pipe(|| {
            let listener = AppListener::bind().expect("the pipe binds");
            let _handle = listener.run(Arc::new(Mock));
            let response = raw_pipe_request(r#"{"id":1,"method":"observation","params":{}}"#);
            assert!(
                response.contains("unauthorized"),
                "a request without the secret must be refused: {response}"
            );
        });
    }

    #[test]
    fn the_pipe_peer_of_the_same_user_is_accepted() {
        with_pipe(|| {
            use windows_sys::Win32::Foundation::{
                CloseHandle, GetLastError, ERROR_PIPE_CONNECTED, INVALID_HANDLE_VALUE,
            };
            use windows_sys::Win32::Storage::FileSystem::{
                CreateFileW, FILE_GENERIC_READ, FILE_GENERIC_WRITE, OPEN_EXISTING,
                PIPE_ACCESS_DUPLEX,
            };
            use windows_sys::Win32::System::Pipes::{
                ConnectNamedPipe, CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_TYPE_BYTE, PIPE_WAIT,
            };
            let wide_name: Vec<u16> = pipe_name()
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            unsafe {
                let mut security = pipe_security_attributes();
                let security_ptr = match security.as_mut() {
                    Some(s) => {
                        &mut s.attributes as *mut windows_sys::Win32::Security::SECURITY_ATTRIBUTES
                    }
                    None => std::ptr::null_mut(),
                };
                let server = CreateNamedPipeW(
                    wide_name.as_ptr(),
                    PIPE_ACCESS_DUPLEX,
                    PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
                    1,
                    65536,
                    65536,
                    0,
                    security_ptr,
                );
                assert_ne!(server, INVALID_HANDLE_VALUE, "the server pipe exists");
                let client = CreateFileW(
                    wide_name.as_ptr(),
                    FILE_GENERIC_READ | FILE_GENERIC_WRITE,
                    0,
                    std::ptr::null(),
                    OPEN_EXISTING,
                    0,
                    std::ptr::null_mut(),
                );
                assert_ne!(client, INVALID_HANDLE_VALUE, "the client connects");
                let connected = ConnectNamedPipe(server, std::ptr::null_mut());
                assert!(
                    connected != 0 || GetLastError() == ERROR_PIPE_CONNECTED,
                    "the server sees the connection"
                );
                // The client process token of this
                // process carries the same user SID as the app, and the
                // check answers before any read. A refusal prints the cause
                // of the failed step.
                if let Err(cause) = pipe_client_check(server) {
                    panic!(
                        "the same-user client must pass the token check: {}",
                        cause.detail()
                    );
                }
                CloseHandle(client);
                CloseHandle(server);
            }
        });
    }

    #[test]
    fn a_disconnected_pipe_answers_app_closed() {
        // The public answer of each cause: a pipe that is already
        // disconnected answers app-closed, and every other refusal answers
        // unauthorized. The cause texts name the failed step, with no user
        // data. Wine answers the process id call on a disconnected handle
        // with the server pid, so the integration path of the disconnect is
        // proven on the Windows runner, where the assert messages print the
        // cause; the mapping itself is pure and proven here.
        assert_eq!(
            PipePeerCause::Disconnected(109).public_answer(),
            "app-closed"
        );
        assert_eq!(
            PipePeerCause::ProcessIdCall(6).public_answer(),
            "unauthorized"
        );
        assert_eq!(
            PipePeerCause::ProcessOpen(5).public_answer(),
            "unauthorized"
        );
        assert_eq!(PipePeerCause::TokenOpen(5).public_answer(), "unauthorized");
        assert_eq!(PipePeerCause::TokenQuery(5).public_answer(), "unauthorized");
        assert_eq!(PipePeerCause::SidDiffers.public_answer(), "unauthorized");
        assert_eq!(PipePeerCause::NoCurrentSid.public_answer(), "unauthorized");
        assert_eq!(
            PipePeerCause::ProcessIdCall(6).detail(),
            "the process id call failed (GetLastError 6)"
        );
        assert_eq!(
            PipePeerCause::Disconnected(109).detail(),
            "the pipe was already disconnected (GetLastError 109)"
        );
        assert_eq!(
            PipePeerCause::ProcessOpen(5).detail(),
            "the process did not open (5)"
        );
        assert_eq!(
            PipePeerCause::TokenOpen(5).detail(),
            "the token did not open (5)"
        );
        assert_eq!(PipePeerCause::SidDiffers.detail(), "the SID differs");
        assert_eq!(PipePeerCause::NoCurrentSid.detail(), "no current SID");
        // The debug answer carries the cause for the runner assert messages.
        #[cfg(debug_assertions)]
        {
            assert_eq!(
                server_refusal_answer(&PipePeerCause::SidDiffers),
                "unauthorized (the SID differs)"
            );
            assert_eq!(
                server_refusal_answer(&PipePeerCause::Disconnected(233)),
                "app-closed (the pipe was already disconnected (GetLastError 233))"
            );
        }
        // The release answer stays the plain public word, with no cause.
        #[cfg(not(debug_assertions))]
        {
            assert_eq!(
                server_refusal_answer(&PipePeerCause::SidDiffers),
                "unauthorized"
            );
            assert_eq!(
                server_refusal_answer(&PipePeerCause::Disconnected(233)),
                "app-closed"
            );
        }
    }

    #[test]
    fn the_pipe_name_is_stable_per_run_and_published_with_the_secret() {
        // Without the override the name is random per app start (one
        // process) and stable across the calls of the run, so the bind, the
        // doctor probe and the client all use the name the secret file
        // publishes. The bind below runs without the override.
        let _guard = crate::mcp::consent::tests::ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let _reset = EnvReset;
        let sequence = crate::mcp::consent::tests::unique_temp_dir("pipe");
        std::fs::create_dir_all(&sequence).unwrap();
        std::env::set_var(crate::mcp::consent::DATA_DIR_ENV, &sequence);
        std::env::remove_var(SOCKET_ENV);
        let first = pipe_name();
        let second = pipe_name();
        assert_eq!(first, second, "the pipe name is stable within one app run");
        assert!(
            first.starts_with(r#"\\.\pipe\deckmark-agent-"#),
            "unexpected pipe name: {first}"
        );
        // No secret file yet: the doctor probe reports no running app.
        assert!(
            !crate::mcp::consent::app_running(),
            "no secret file means no running app"
        );
        let listener = AppListener::bind().expect("the pipe binds");
        assert_eq!(
            app_pipe_name().as_deref(),
            Some(first.as_str()),
            "the bind publishes the bound pipe name"
        );
        assert!(app_secret().is_some(), "the bind writes the secret");
        let _handle = listener.run(Arc::new(Mock));
        // A bound and running listener makes the doctor probe true, without
        // the SOCKET_ENV override.
        assert!(
            crate::mcp::consent::app_running(),
            "a bound and running listener makes app_running true"
        );
        // The probe waits for a free instance without taking one: a correct
        // client still gets its answer after the probe.
        let result = query_app(
            "observation",
            &json!({ "tool": "current_document" }),
            Duration::from_secs(5),
        )
        .expect("the app answers after the doctor probe");
        assert_eq!(result["content"].as_str(), Some("# Mock document"));
        // The secret file gone: the probe reports no running app again.
        remove_app_secret();
        assert!(
            !crate::mcp::consent::app_running(),
            "no secret file means no running app"
        );
        std::env::remove_var(crate::mcp::consent::DATA_DIR_ENV);
        let _ = std::fs::remove_dir_all(&sequence);
    }

    /// A responder that takes longer to answer than the injected idle
    /// bound: a long confirmation dialog.
    struct SlowMock;
    impl Responder for SlowMock {
        fn respond(&self, method: &str, _params: &Value) -> Result<Value, String> {
            std::thread::sleep(Duration::from_millis(3000));
            match method {
                "observation" => Ok(json!({ "content": "# Mock document" })),
                _ => Err("unknown-method".to_string()),
            }
        }
    }

    /// Connects to the pipe of the test, sends one authenticated request,
    /// reads the answer and keeps the connection open. Returns the client
    /// handle, or INVALID_HANDLE_VALUE when no instance answered.
    fn authenticated_client_handle() -> windows_sys::Win32::Foundation::HANDLE {
        use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
        use windows_sys::Win32::Storage::FileSystem::{ReadFile, WriteFile};
        let handle = connect_client_handle(200);
        if handle == INVALID_HANDLE_VALUE {
            return handle;
        }
        let secret = app_secret().expect("the bind writes the secret");
        let line = format!(
            "{{\"id\":1,\"method\":\"observation\",\"params\":{{\"tool\":\"current_document\"}},\"secret\":\"{secret}\"}}\n"
        );
        unsafe {
            let mut written: u32 = 0;
            WriteFile(
                handle,
                line.as_ptr(),
                line.len() as u32,
                &mut written,
                std::ptr::null_mut(),
            );
            let mut buffer = [0u8; 65536];
            let mut read: u32 = 0;
            ReadFile(
                handle,
                buffer.as_mut_ptr(),
                buffer.len() as u32,
                &mut read,
                std::ptr::null_mut(),
            );
            assert!(read > 0, "the app answers the authenticated request");
            let answer = String::from_utf8_lossy(&buffer[..read as usize]);
            assert!(
                answer.contains("Mock document"),
                "the authenticated request is answered: {answer}"
            );
        }
        handle
    }

    #[test]
    fn held_authenticated_connections_do_not_stop_the_listener() {
        with_pipe(|| {
            // The tests inject a short idle bound, so the suite does not
            // wait for the production value.
            std::env::set_var("MDSH_PIPE_IDLE_REQUEST_MS", "2000");
            let listener = AppListener::bind().expect("the pipe binds");
            let _handle = listener.run(Arc::new(Mock));
            // Sixteen clients each send one authenticated request, read
            // the answer, and then hold the connection open.
            let mut held = Vec::new();
            for _ in 0..PIPE_INSTANCE_CAP {
                let handle = authenticated_client_handle();
                assert_ne!(
                    handle,
                    windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE,
                    "an authenticated client connects"
                );
                held.push(handle);
            }
            // A new client must still get its answer while the sixteen
            // held connections stay open: the idle bound gives the
            // instances back.
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let _ = tx.send(query_app(
                    "observation",
                    &json!({ "tool": "current_document" }),
                    Duration::from_secs(20),
                ));
            });
            let result = rx
                .recv_timeout(Duration::from_secs(30))
                .expect("a new client is answered while the held connections stay open")
                .expect("the app answers the new client");
            assert_eq!(result["content"].as_str(), Some("# Mock document"));
            for handle in held.drain(..) {
                unsafe {
                    windows_sys::Win32::Foundation::CloseHandle(handle);
                }
            }
        });
    }

    #[test]
    fn a_slow_responder_is_not_cut_by_the_idle_bound() {
        with_pipe(|| {
            // The idle bound is shorter than the time the app takes to
            // answer: the answer time is not idle time and must not be cut.
            std::env::set_var("MDSH_PIPE_IDLE_REQUEST_MS", "1000");
            let listener = AppListener::bind().expect("the pipe binds");
            let _handle = listener.run(Arc::new(SlowMock));
            let result = query_app(
                "observation",
                &json!({ "tool": "current_document" }),
                Duration::from_secs(15),
            )
            .expect("the slow answer arrives whole");
            assert_eq!(result["content"].as_str(), Some("# Mock document"));
        });
    }

    #[test]
    fn a_listener_that_never_runs_gives_back_its_instance_and_secret() {
        with_pipe(|| {
            use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
            use windows_sys::Win32::Storage::FileSystem::{
                CreateFileW, FILE_GENERIC_READ, FILE_GENERIC_WRITE, OPEN_EXISTING,
            };
            let listener = AppListener::bind().expect("the pipe binds");
            assert!(app_secret().is_some(), "the bind writes the secret");
            let name = app_pipe_name().expect("the bind publishes the pipe name");
            let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
            // The listener never runs: the drop must close the bind
            // instance and remove the secret this bind wrote.
            drop(listener);
            assert!(
                app_secret().is_none(),
                "the drop of a listener that never ran removes its secret"
            );
            // The instance is closed: no client can connect to the name
            // any more.
            let handle = unsafe {
                CreateFileW(
                    wide.as_ptr(),
                    FILE_GENERIC_READ | FILE_GENERIC_WRITE,
                    0,
                    std::ptr::null(),
                    OPEN_EXISTING,
                    0,
                    std::ptr::null_mut(),
                )
            };
            assert_eq!(
                handle, INVALID_HANDLE_VALUE,
                "the drop closes the bind instance"
            );
        });
    }

    #[test]
    fn a_listener_drop_never_removes_the_secret_of_another_run() {
        with_pipe(|| {
            let listener = AppListener::bind().expect("the pipe binds");
            // Another run wrote its own secret file after this bind.
            write_secret_file("another-run-secret\n\\\\.\\pipe\\another-run-pipe")
                .expect("the other run writes its secret");
            drop(listener);
            assert_eq!(
                app_secret().as_deref(),
                Some("another-run-secret"),
                "the drop keeps the secret of the other run"
            );
            remove_app_secret();
        });
    }

    #[test]
    fn a_listener_that_ran_does_not_clean_up_on_drop() {
        with_pipe(|| {
            // The state run() leaves in the listener: the instance and the
            // secret ownership are taken, so the drop removes nothing, not
            // even a secret file that exists.
            write_secret_file("another-run-secret\n\\\\.\\pipe\\another-run-pipe")
                .expect("the other run writes its secret");
            let listener = AppListener {
                pipe_name: String::new(),
                first_instance: None,
                bind_secret: None,
            };
            drop(listener);
            assert_eq!(
                app_secret().as_deref(),
                Some("another-run-secret"),
                "the drop of a listener that ran removes nothing"
            );
            remove_app_secret();
        });
    }

    /// Creates a raw pipe server on the published name that accepts one
    /// client and then neither reads nor answers, and writes a secret file
    /// that points the client at it. The server thread closes the pipe
    /// after `hold`.
    fn raw_silent_server(hold: Duration) {
        use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
        use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_OVERLAPPED, PIPE_ACCESS_DUPLEX};
        use windows_sys::Win32::System::Pipes::{
            CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_TYPE_BYTE, PIPE_WAIT,
        };
        let name = pipe_name();
        let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        write_secret_file(&format!("test-secret\n{name}"))
            .expect("the secret file publishes the pipe");
        unsafe {
            let server = CreateNamedPipeW(
                wide.as_ptr(),
                PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
                1,
                65536,
                65536,
                0,
                std::ptr::null_mut(),
            );
            assert_ne!(server, INVALID_HANDLE_VALUE, "the raw server pipe exists");
            let handle = SendHandle(server);
            std::thread::spawn(move || raw_silent_server_thread(handle, hold));
        }
    }

    /// The thread of raw_silent_server: accepts one client, then neither
    /// reads nor answers until `hold` elapses.
    fn raw_silent_server_thread(handle: SendHandle, hold: Duration) {
        use windows_sys::Win32::System::Pipes::ConnectNamedPipe;
        let SendHandle(server) = handle;
        let mut io = PipeIo::new().expect("the event exists");
        unsafe {
            ConnectNamedPipe(server, &mut io.overlapped);
            let _ = wait_pipe_io(server, &io, Some(Duration::from_secs(10)));
            std::thread::sleep(hold);
            windows_sys::Win32::Foundation::CloseHandle(server);
        }
    }

    #[test]
    fn the_client_read_is_bounded_by_the_caller_timeout() {
        with_pipe(|| {
            // A server that accepts the client and never answers: the call
            // must fail within the timeout of the caller, not block
            // without a bound.
            raw_silent_server(Duration::from_secs(30));
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let start = std::time::Instant::now();
                let result = query_app("observation", &json!({}), Duration::from_secs(2));
                let _ = tx.send((result, start.elapsed()));
            });
            let (result, elapsed) = rx
                .recv_timeout(Duration::from_secs(20))
                .expect("the client returns inside its own bound");
            assert!(
                result.is_err(),
                "a server that never answers fails the call"
            );
            assert_eq!(result.unwrap_err(), "app-timeout");
            assert!(
                elapsed < Duration::from_secs(15),
                "the call returns near its timeout: {elapsed:?}"
            );
        });
    }

    #[test]
    fn a_busy_pipe_answers_app_timeout_and_not_app_closed() {
        with_pipe(|| {
            // The only instance is held by another client for the whole wait.
            raw_silent_server(Duration::from_secs(30));
            let holder = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(pipe_name())
                .expect("the first client holds the instance");
            let result = query_app("observation", &json!({}), Duration::from_secs(1));
            assert_eq!(result.unwrap_err(), "app-timeout");
            drop(holder);
        });
    }

    #[test]
    fn the_client_write_is_bounded_by_the_caller_timeout() {
        with_pipe(|| {
            // A server that accepts the client and never reads: a request
            // larger than the pipe buffer must fail within the timeout of
            // the caller, not block without a bound.
            raw_silent_server(Duration::from_secs(30));
            let big = json!({ "pad": "A".repeat(200_000) });
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let start = std::time::Instant::now();
                let result = query_app("observation", &big, Duration::from_secs(2));
                let _ = tx.send((result, start.elapsed()));
            });
            let (result, elapsed) = rx
                .recv_timeout(Duration::from_secs(20))
                .expect("the client returns inside its own bound");
            assert!(result.is_err(), "a server that never reads fails the call");
            assert_eq!(result.unwrap_err(), "app-timeout");
            assert!(
                elapsed < Duration::from_secs(15),
                "the call returns near its timeout: {elapsed:?}"
            );
        });
    }

    #[test]
    fn an_early_close_before_the_accept_answers_no_data() {
        // The NoData arm of the accept, tested deterministically: the client
        // connects and closes its handle before the server calls
        // ConnectNamedPipe. The instance was connected to a client that has
        // closed its handle and the server has not disconnected, so the
        // accept answers ERROR_NO_DATA (documented ConnectNamedPipe
        // behaviour), and pipe_connect classifies it as NoData. The run loop
        // recycles that instance instead of stopping the listener.
        with_pipe(|| {
            use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
            use windows_sys::Win32::Storage::FileSystem::{
                CreateFileW, FILE_GENERIC_READ, FILE_GENERIC_WRITE, OPEN_EXISTING,
            };
            let wide: Vec<u16> = pipe_name()
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            unsafe {
                let server = match create_pipe_instance(&wide, true) {
                    Ok(handle) => handle,
                    Err(_) => panic!("the instance is created"),
                };
                let client = CreateFileW(
                    wide.as_ptr(),
                    FILE_GENERIC_READ | FILE_GENERIC_WRITE,
                    0,
                    std::ptr::null(),
                    OPEN_EXISTING,
                    0,
                    std::ptr::null_mut(),
                );
                assert_ne!(client, INVALID_HANDLE_VALUE, "the client connects");
                // The client closes before the accept is called.
                CloseHandle(client);
                match pipe_connect(server) {
                    PipeConnect::NoData => {}
                    PipeConnect::Connected => {
                        panic!("the early close must answer NoData, not Connected")
                    }
                    PipeConnect::Failed => {
                        panic!("the early close must answer NoData, not Failed")
                    }
                }
                CloseHandle(server);
            }
        });
    }
}
