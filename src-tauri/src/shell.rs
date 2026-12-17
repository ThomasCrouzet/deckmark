use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, Url};
use tauri_plugin_opener::OpenerExt;

/// Maximum time the frontend close guard may stay silent before the app exits.
pub const CLOSE_DEADLINE: Duration = Duration::from_secs(5);

/// Maximum time an acknowledged close may save before a new close or quit
/// request forces the exit.
pub const CLOSE_SAVE_DEADLINE: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CloseAction {
    Allow,
    Request { request_id: u64, start_timer: bool },
    Wait,
    ForceExit,
}

#[derive(Default)]
struct CloseFlow {
    armed: bool,
    approved: bool,
    next_request: u64,
    pending_request: u64,
    deadline: Option<Instant>,
    close_started: Option<Instant>,
    quit_pending: bool,
}

impl CloseFlow {
    fn should_wait(&self) -> bool {
        self.armed && !self.approved
    }

    fn arm(&mut self) -> Option<u64> {
        self.armed = true;
        (self.pending_request != 0).then_some(self.pending_request)
    }

    fn next_request_id(&mut self) -> u64 {
        self.next_request += 1;
        self.pending_request = self.next_request;
        self.next_request
    }

    fn ensure_deadline(&mut self, now: Instant) -> bool {
        if self.deadline.is_none() {
            self.deadline = Some(now + CLOSE_DEADLINE);
            self.close_started = Some(now);
            true
        } else {
            false
        }
    }

    fn deadline_expired(&mut self, now: Instant) -> bool {
        match self.deadline {
            Some(deadline) if now >= deadline => {
                self.force_exit();
                true
            }
            _ => false,
        }
    }

    fn force_exit(&mut self) {
        // The exit request goes through ExitRequested. Mark the close as
        // approved so the guard does not prevent its own forced exit.
        self.approved = true;
        self.pending_request = 0;
        self.deadline = None;
        self.close_started = None;
        self.quit_pending = false;
    }

    fn request_close(&mut self, now: Instant) -> CloseAction {
        if !self.should_wait() {
            return CloseAction::Allow;
        }
        if self.deadline_expired(now) {
            return CloseAction::ForceExit;
        }
        let request_id = self.next_request_id();
        let start_timer = self.ensure_deadline(now);
        CloseAction::Request {
            request_id,
            start_timer,
        }
    }

    fn request_quit(&mut self, now: Instant) -> CloseAction {
        if !self.should_wait() {
            return CloseAction::Allow;
        }
        if self.deadline_expired(now) {
            return CloseAction::ForceExit;
        }
        if self.quit_pending {
            return CloseAction::Wait;
        }
        self.quit_pending = true;
        let request_id = self.next_request_id();
        let start_timer = self.ensure_deadline(now);
        CloseAction::Request {
            request_id,
            start_timer,
        }
    }

    fn acknowledge(&mut self, request_id: u64) {
        // A late acknowledgement must not clear a newer request.
        if self.pending_request == request_id {
            self.pending_request = 0;
            // The frontend answered and saves now. A slow save must not be
            // cut off by the silent guard deadline.
            if let Some(started) = self.close_started {
                self.deadline = Some(started + CLOSE_SAVE_DEADLINE);
            }
        }
    }

    fn complete(&mut self) {
        self.approved = true;
        self.pending_request = 0;
        self.deadline = None;
        self.close_started = None;
        self.quit_pending = false;
    }

    fn refuse(&mut self) {
        // An explicit refusal keeps the guard armed for the next close.
        self.pending_request = 0;
        self.deadline = None;
        self.close_started = None;
        self.quit_pending = false;
    }

    fn expire(&mut self, now: Instant) -> bool {
        if self.approved {
            self.deadline = None;
            self.close_started = None;
            self.quit_pending = false;
            return false;
        }
        self.deadline_expired(now)
    }
}

#[derive(Default)]
pub struct CloseState {
    flow: Mutex<CloseFlow>,
}

impl CloseState {
    fn flow(&self) -> std::sync::MutexGuard<'_, CloseFlow> {
        self.flow.lock().expect("close state lock")
    }

    fn arm(&self) -> Option<u64> {
        self.flow().arm()
    }

    fn request_close(&self, now: Instant) -> CloseAction {
        self.flow().request_close(now)
    }

    fn request_quit(&self, now: Instant) -> CloseAction {
        self.flow().request_quit(now)
    }

    fn acknowledge(&self, request_id: u64) {
        self.flow().acknowledge(request_id)
    }

    fn complete(&self) {
        self.flow().complete()
    }

    fn refuse(&self) {
        self.flow().refuse()
    }

    fn expire(&self, now: Instant) -> bool {
        self.flow().expire(now)
    }
}

pub fn allowed_navigation(url: &Url, development: bool) -> bool {
    match (url.scheme(), url.host_str()) {
        ("tauri", Some("localhost")) => true,
        ("http" | "https", Some("tauri.localhost")) => true,
        ("http", Some("localhost" | "127.0.0.1")) if development => {
            url.port_or_known_default() == Some(5173)
        }
        _ => false,
    }
}

fn external_url(value: &str) -> Result<Url, String> {
    let url = Url::parse(value).map_err(|error| error.to_string())?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("external links must use HTTP or HTTPS without credentials".to_string());
    }
    Ok(url)
}

#[tauri::command]
pub fn desktop_open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let url = external_url(&url)?;
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn desktop_arm_close_guard(app: tauri::AppHandle, state: tauri::State<'_, CloseState>) {
    // The frontend subscribes before this call. Keep a request lost during reload
    // available until the frontend explicitly acknowledges it.
    if let Some(request_id) = state.arm() {
        let _ = app.emit("mdsh://close-request", request_id);
    }
}

#[tauri::command]
pub fn desktop_ack_close_request(state: tauri::State<'_, CloseState>, request_id: u64) {
    state.acknowledge(request_id);
}

#[tauri::command]
pub fn desktop_complete_close(app: tauri::AppHandle, state: tauri::State<'_, CloseState>) {
    state.complete();
    app.exit(0);
}

#[tauri::command]
pub fn desktop_refuse_close(state: tauri::State<'_, CloseState>) {
    // The save failed. Cancel the deadline so the window stays open.
    state.refuse();
}

#[tauri::command]
pub fn desktop_smoke_request_close(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(feature = "native-smoke")]
    {
        app.get_webview_window("main")
            .ok_or_else(|| "main window unavailable".to_string())?
            .close()
            .map_err(|error| error.to_string())
    }
    #[cfg(not(feature = "native-smoke"))]
    {
        let _ = app;
        Err("test command unavailable".to_string())
    }
}

fn start_close_deadline(app: &tauri::AppHandle) {
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("deckmark-close-deadline".to_string())
        .spawn(move || {
            std::thread::sleep(CLOSE_DEADLINE);
            if app.state::<CloseState>().expire(Instant::now()) {
                app.exit(0);
            }
        });
    if let Err(error) = spawned {
        eprintln!("[mdsh-window] could not start the close deadline: {error}");
    }
}

fn handle_close_action(
    app: &tauri::AppHandle,
    action: CloseAction,
    exit_when_allowed: bool,
) -> bool {
    match action {
        CloseAction::Allow => {
            if exit_when_allowed {
                app.exit(0);
            }
            false
        }
        CloseAction::Request {
            request_id,
            start_timer,
        } => {
            // Start the timer before the event so a blocked webview cannot
            // delay the deadline.
            if start_timer {
                start_close_deadline(app);
            }
            let _ = app.emit("mdsh://close-request", request_id);
            true
        }
        CloseAction::Wait => true,
        CloseAction::ForceExit => {
            app.exit(0);
            true
        }
    }
}

pub fn request_close(app: &tauri::AppHandle) -> bool {
    let action = app.state::<CloseState>().request_close(Instant::now());
    handle_close_action(app, action, false)
}

pub fn request_quit(app: &tauri::AppHandle) {
    let action = app.state::<CloseState>().request_quit(Instant::now());
    let _ = handle_close_action(app, action, true);
}

#[tauri::command]
pub fn desktop_request_quit(app: tauri::AppHandle) {
    // Native Quit must use the same save-and-ack guard as the window close.
    request_quit(&app);
}

#[tauri::command]
pub async fn desktop_smoke_key(
    window: tauri::WebviewWindow,
    key: String,
    shift: bool,
) -> Result<bool, String> {
    #[cfg(all(target_os = "macos", feature = "native-smoke"))]
    {
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        window
            .with_webview(move |webview| {
                use objc2::MainThreadMarker;
                use objc2_app_kit::{NSApplication, NSEventModifierFlags};
                let _ = webview;
                let flags = NSEventModifierFlags::Command
                    | if shift {
                        NSEventModifierFlags::Shift
                    } else {
                        NSEventModifierFlags::empty()
                    };
                let application =
                    NSApplication::sharedApplication(MainThreadMarker::new().unwrap());
                let mut handled = false;
                if let Some(menu) = application.mainMenu() {
                    for item in menu.itemArray() {
                        if let Some(submenu) = item.submenu() {
                            for (index, entry) in submenu.itemArray().iter().enumerate() {
                                if entry.keyEquivalent().to_string() == key
                                    && entry.keyEquivalentModifierMask() == flags
                                {
                                    eprintln!(
                                        "[mdsh-native-menu] title={} key={} modifiers={:?}",
                                        entry.title(),
                                        entry.keyEquivalent(),
                                        entry.keyEquivalentModifierMask()
                                    );
                                    // Use the native action after checking its real shortcut binding.
                                    submenu.performActionForItemAtIndex(index as isize);
                                    handled = true;
                                    break;
                                }
                            }
                        }
                        if handled {
                            break;
                        }
                    }
                }
                let _ = sender.send(handled);
            })
            .map_err(|error| error.to_string())?;
        tauri::async_runtime::spawn_blocking(move || receiver.recv())
            .await
            .map_err(|error| error.to_string())?
            .map_err(|error| error.to_string())
    }
    #[cfg(not(all(target_os = "macos", feature = "native-smoke")))]
    {
        let _ = (window, key, shift);
        Err("test command unavailable".into())
    }
}

#[tauri::command]
pub async fn desktop_smoke_cancel_dialog(window: tauri::WebviewWindow) -> Result<bool, String> {
    #[cfg(all(target_os = "macos", feature = "native-smoke"))]
    {
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        window
            .with_webview(move |_| {
                use objc2::MainThreadMarker;
                use objc2_app_kit::{NSApplication, NSButton, NSView};
                use objc2::runtime::NSObjectProtocol;
                fn cancel(view: &NSView) -> bool {
                    if let Some(button) = view.downcast_ref::<NSButton>() {
                        if ["Cancel", "Annuler"].contains(&button.title().to_string().as_str()) {
                            // The retained panel owns this button on the AppKit thread.
                            unsafe { button.performClick(None) };
                            return true;
                        }
                    }
                    view.subviews().iter().any(|child| cancel(&child))
                }
                let app = NSApplication::sharedApplication(MainThreadMarker::new().unwrap());
                let mut windows = app.windows().to_vec();
                windows.extend(app.modalWindow());
                windows.extend(app.keyWindow());
                let cancelled = windows.iter().any(|window| {
                    if window.respondsToSelector(objc2::sel!(cancel:)) {
                        // AppKit save panels can render their buttons in another process.
                        unsafe { let _: () = objc2::msg_send![&**window, cancel: std::ptr::null::<objc2::runtime::AnyObject>()]; }
                        return true;
                    }
                    window
                        .attachedSheet()
                        .or_else(|| window.isVisible().then(|| window.clone()))
                        .and_then(|sheet| sheet.contentView())
                        .is_some_and(|view| cancel(&view))
                });
                let _ = sender.send(cancelled);
            })
            .map_err(|error| error.to_string())?;
        tauri::async_runtime::spawn_blocking(move || receiver.recv())
            .await
            .map_err(|error| error.to_string())?
            .map_err(|error| error.to_string())
    }
    #[cfg(not(all(target_os = "macos", feature = "native-smoke")))]
    {
        let _ = window;
        Err("test command unavailable".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    fn request_parts(action: CloseAction) -> (u64, bool) {
        match action {
            CloseAction::Request {
                request_id,
                start_timer,
            } => (request_id, start_timer),
            other => panic!("expected a close request, got {other:?}"),
        }
    }

    #[test]
    fn navigation_stays_inside_the_app_origin() {
        assert!(allowed_navigation(
            &Url::parse("tauri://localhost/").unwrap(),
            false
        ));
        assert!(allowed_navigation(
            &Url::parse("http://tauri.localhost/").unwrap(),
            false
        ));
        assert!(allowed_navigation(
            &Url::parse("http://localhost:5173/").unwrap(),
            true
        ));
        assert!(!allowed_navigation(
            &Url::parse("http://localhost:5173/").unwrap(),
            false
        ));
        assert!(!allowed_navigation(
            &Url::parse("https://example.com/").unwrap(),
            true
        ));
        assert!(!allowed_navigation(
            &Url::parse("file:///tmp/private.md").unwrap(),
            false
        ));
    }

    #[test]
    fn external_opener_rejects_files_scripts_and_credentials() {
        assert!(external_url("https://example.com/doc").is_ok());
        assert!(external_url("http://example.com/doc").is_ok());
        assert!(external_url("file:///tmp/private.md").is_err());
        assert!(external_url("javascript:alert(1)").is_err());
        assert!(external_url("https://user:secret@example.com/").is_err());
        assert!(external_url("/relative").is_err());
    }

    #[test]
    fn close_guard_waits_only_after_the_frontend_is_ready() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        assert!(!state.should_wait());
        assert_eq!(state.request_close(now), CloseAction::Allow);
        assert_eq!(state.arm(), None);
        assert!(state.should_wait());
        state.complete();
        assert!(!state.should_wait());
        assert_eq!(state.request_close(now), CloseAction::Allow);
    }

    #[test]
    fn close_lost_during_reload_is_replayed_until_received() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        state.arm();
        let (request_id, _) = request_parts(state.request_close(now));
        assert_eq!(state.arm(), Some(request_id));
        state.acknowledge(request_id);
        assert_eq!(state.arm(), None);
    }

    #[test]
    fn received_close_does_not_reappear_after_a_failed_save() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        state.arm();
        let (request_id, _) = request_parts(state.request_close(now));
        state.acknowledge(request_id);
        assert!(state.should_wait());
        assert_eq!(state.arm(), None);
        let (next, _) = request_parts(state.request_close(now));
        assert!(next > request_id);
    }

    #[test]
    fn stale_and_duplicate_receipts_preserve_newer_close_requests() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        state.arm();
        let (first, _) = request_parts(state.request_close(now));
        let (second, _) = request_parts(state.request_close(now));
        state.acknowledge(first);
        assert_eq!(state.arm(), Some(second));
        state.acknowledge(second);
        state.acknowledge(second);
        assert_eq!(state.arm(), None);
    }

    #[test]
    fn quit_forces_the_exit_when_the_guard_stays_silent() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        state.arm();
        let (request_id, start_timer) = request_parts(state.request_quit(now));
        assert_eq!(request_id, 1);
        assert!(start_timer);
        assert!(!state.expire(now + Duration::from_secs(4)));
        assert!(state.expire(now + CLOSE_DEADLINE));
        assert!(!state.should_wait());
        assert!(!state.expire(now + CLOSE_DEADLINE + Duration::from_secs(1)));
    }

    #[test]
    fn completed_close_cancels_the_deadline() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        state.arm();
        let (request_id, _) = request_parts(state.request_quit(now));
        state.acknowledge(request_id);
        state.complete();
        assert!(!state.should_wait());
        assert!(!state.expire(now + CLOSE_DEADLINE));
    }

    #[test]
    fn refused_close_cancels_the_deadline_and_keeps_the_guard_armed() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        state.arm();
        let (request_id, _) = request_parts(state.request_quit(now));
        state.acknowledge(request_id);
        state.refuse();
        assert!(state.should_wait());
        assert_eq!(state.arm(), None);
        assert!(!state.expire(now + CLOSE_DEADLINE));
        let (next_id, start_timer) = request_parts(state.request_quit(now + CLOSE_DEADLINE));
        assert_eq!(next_id, request_id + 1);
        assert!(start_timer);
    }

    #[test]
    fn repeated_quit_does_not_extend_the_deadline_or_request_twice() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        state.arm();
        let (request_id, _) = request_parts(state.request_quit(now));
        assert_eq!(state.request_quit(now), CloseAction::Wait);
        assert_eq!(
            state.request_quit(now + Duration::from_secs(4)),
            CloseAction::Wait
        );
        assert_eq!(state.pending_request, request_id);
        assert!(state.expire(now + CLOSE_DEADLINE));
    }

    #[test]
    fn window_close_uses_the_same_deadline() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        state.arm();
        let (request_id, start_timer) = request_parts(state.request_close(now));
        assert_eq!(request_id, 1);
        assert!(start_timer);
        let (quit_id, start_quit_timer) =
            request_parts(state.request_quit(now + Duration::from_secs(4)));
        assert_eq!(quit_id, 2);
        assert!(!start_quit_timer);
        assert!(state.expire(now + CLOSE_DEADLINE));
    }

    #[test]
    fn quit_after_the_deadline_forces_the_exit() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        state.arm();
        let _ = request_parts(state.request_quit(now));
        assert_eq!(
            state.request_quit(now + CLOSE_DEADLINE),
            CloseAction::ForceExit
        );
    }

    #[test]
    fn acknowledged_close_keeps_saving_past_the_silent_deadline() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        state.arm();
        let (request_id, start_timer) = request_parts(state.request_quit(now));
        assert!(start_timer);
        state.acknowledge(request_id);
        assert!(!state.expire(now + CLOSE_DEADLINE));
        assert!(state.should_wait());
        state.complete();
        assert!(!state.should_wait());
    }

    #[test]
    fn acknowledged_close_that_never_finishes_can_be_forced() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        state.arm();
        let (request_id, _) = request_parts(state.request_close(now));
        state.acknowledge(request_id);
        let (again, start_timer) =
            request_parts(state.request_close(now + Duration::from_secs(30)));
        assert!(!start_timer);
        // A repeated acknowledgement must not extend the save deadline.
        state.acknowledge(again);
        assert_eq!(
            state.request_quit(now + CLOSE_SAVE_DEADLINE),
            CloseAction::ForceExit
        );
    }

    #[test]
    fn unarmed_close_allows_exit_without_a_deadline() {
        let mut state = CloseFlow::default();
        let now = Instant::now();
        assert_eq!(state.request_quit(now), CloseAction::Allow);
        assert!(!state.expire(now + CLOSE_DEADLINE));
    }
}
