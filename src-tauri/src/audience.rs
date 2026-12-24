//! Audience window for a two-display presentation.
//!
//! The main window keeps the presenter console. This window loads the same page
//! with a session query and receives slides only. The invoke handler accepts
//! application commands only from the main and capture windows.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, LogicalPosition, Manager, Monitor, Url, WebviewUrl, WebviewWindowBuilder};

use crate::window_geometry::WorkArea;

pub const AUDIENCE_LABEL: &str = "audience";
pub const AUDIENCE_CLOSED_EVENT: &str = "mdsh://audience-closed";
const AUDIENCE_TITLE: &str = "DeckMark audience view";
const AUDIENCE_WIDTH: f64 = 960.0;
const AUDIENCE_HEIGHT: f64 = 540.0;
const AUDIENCE_MINIMUM: (f64, f64) = (320.0, 180.0);
const MAX_SESSION_LENGTH: usize = 64;
const CLOSE_TIMEOUT: Duration = Duration::from_secs(2);
const CLOSE_STEP: Duration = Duration::from_millis(20);

#[derive(Default)]
struct AudienceRuntime {
    session: Option<String>,
    destroyed: u64,
}

/// Keeps the session of the audience window and counts destroyed windows.
#[derive(Default)]
pub struct AudienceState(Mutex<AudienceRuntime>);

impl AudienceState {
    fn lock(&self) -> std::sync::MutexGuard<'_, AudienceRuntime> {
        self.0.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn set_session(&self, session: String) {
        self.lock().session = Some(session);
    }

    fn destroyed(&self) -> u64 {
        self.lock().destroyed
    }

    fn has_session(&self) -> bool {
        self.lock().session.is_some()
    }

    /// Returns the session for the destroyed window and clears its record.
    pub fn take_destroyed(&self) -> Option<String> {
        let mut runtime = self.lock();
        runtime.destroyed = runtime.destroyed.wrapping_add(1);
        runtime.session.take()
    }
}

/// Permits only the characters that the frontend uses in a session name.
fn valid_session(session: &str) -> bool {
    !session.is_empty()
        && session.len() <= MAX_SESSION_LENGTH
        && session
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn audience_url(app: &AppHandle, session: &str) -> Result<Url, String> {
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "The main window is unavailable.".to_string())?;
    let mut url = main.url().map_err(|error| error.to_string())?;
    url.set_query(Some(&format!("audience={session}")));
    url.set_fragment(None);
    Ok(url)
}

/// Returns a display that does not hold the main window.
fn second_display(app: &AppHandle) -> Result<Option<Monitor>, String> {
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "The main window is unavailable.".to_string())?;
    let Some(current) = main.current_monitor().map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    let monitors = main
        .available_monitors()
        .map_err(|error| error.to_string())?;
    Ok(monitors
        .into_iter()
        .find(|monitor| monitor.position() != current.position()))
}

/// Opens the audience window. Returns `second-display`, `window` or `none`.
#[tauri::command]
pub async fn desktop_audience_show(
    app: AppHandle,
    session: String,
    second_display_only: bool,
) -> Result<&'static str, String> {
    if !valid_session(&session) {
        return Err("The audience session is invalid.".to_string());
    }
    let display = second_display(&app)?;
    if display.is_none() && second_display_only {
        return Ok("none");
    }
    let url = audience_url(&app, &session)?;
    let window = match app.get_webview_window(AUDIENCE_LABEL) {
        Some(window) => {
            window.navigate(url).map_err(|error| error.to_string())?;
            window
        }
        // The console keeps the focus, so the keyboard controls stay active.
        None => {
            let window = WebviewWindowBuilder::new(&app, AUDIENCE_LABEL, WebviewUrl::External(url))
                .title(AUDIENCE_TITLE)
                .inner_size(AUDIENCE_WIDTH, AUDIENCE_HEIGHT)
                .min_inner_size(AUDIENCE_MINIMUM.0, AUDIENCE_MINIMUM.1)
                .focused(false)
                .build()
                .map_err(|error| error.to_string())?;
            // Linux and Windows put the application menu in each window. The
            // macOS menu belongs to the application, not to a window.
            #[cfg(not(target_os = "macos"))]
            window.remove_menu().map_err(|error| error.to_string())?;
            window
        }
    };
    app.state::<AudienceState>().set_session(session);
    let Some(display) = display else {
        return Ok("window");
    };
    // Full screen uses the display that holds the window, so move it first.
    let area = WorkArea::from_monitor(&display);
    let (x, y) = area.centered_position((AUDIENCE_WIDTH, AUDIENCE_HEIGHT));
    window
        .set_position(LogicalPosition::new(x, y))
        .map_err(|error| error.to_string())?;
    window
        .set_fullscreen(true)
        .map_err(|error| error.to_string())?;
    Ok("second-display")
}

/// Waits until the window leaves the manager and its destroy event is handled.
async fn wait_until_closed(app: &AppHandle, before: u64) -> bool {
    let deadline = Instant::now() + CLOSE_TIMEOUT;
    loop {
        let gone = app.get_webview_window(AUDIENCE_LABEL).is_none();
        let handled = app.state::<AudienceState>().destroyed() > before;
        if gone && handled {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        // Sleep off the main thread in short steps.
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(CLOSE_STEP)).await;
    }
}

/// Closes the audience window. A missing window is not an error.
#[tauri::command]
pub async fn desktop_audience_hide(app: AppHandle) -> Result<(), String> {
    let state = app.state::<AudienceState>();
    let before = state.destroyed();
    let pending = state.has_session();
    if let Some(window) = app.get_webview_window(AUDIENCE_LABEL) {
        window.destroy().map_err(|error| error.to_string())?;
        if !wait_until_closed(&app, before).await {
            return Err("The audience window did not close.".to_string());
        }
    } else if pending && !wait_until_closed(&app, before).await {
        return Err("The audience window did not close.".to_string());
    }
    Ok(())
}
