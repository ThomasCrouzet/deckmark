//! Global quick-capture window for the desktop shell.
//!
//! The global shortcut is opt-in. The frontend registers it through a command,
//! so the application and the native smoke test do not depend on an operating
//! system hotkey. The window is created on first use and reused after that.

use std::str::FromStr;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::window_geometry::{self, WorkArea, CAPTURE_MINIMUM};

pub const CAPTURE_LABEL: &str = "capture";
const CAPTURE_TITLE: &str = "DeckMark quick capture";
const CAPTURE_QUERY: &str = "capture=1";
const CAPTURE_RESET_EVENT: &str = "mdsh://capture-reset";
const CAPTURE_WIDTH: f64 = 560.0;
const CAPTURE_HEIGHT: f64 = 420.0;

/// Stored accelerator for the opt-in global shortcut.
#[derive(Default)]
pub struct CaptureStore(Mutex<Option<String>>);

/// Registration state returned to the frontend.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureStatus {
    pub registered: bool,
    pub shortcut: Option<String>,
}

impl CaptureStore {
    fn shortcut(&self) -> Option<String> {
        self.0.lock().ok().and_then(|value| value.clone())
    }

    fn set(&self, shortcut: Option<String>) {
        if let Ok(mut value) = self.0.lock() {
            *value = shortcut;
        }
    }

    pub fn status(&self) -> CaptureStatus {
        let shortcut = self.shortcut();
        CaptureStatus {
            registered: shortcut.is_some(),
            shortcut,
        }
    }
}

/// Parses an accelerator with the plugin parser before any registration.
pub fn parse_accelerator(value: &str) -> Result<Shortcut, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err("The shortcut is empty.".to_string());
    }
    Shortcut::from_str(trimmed).map_err(|error| format!("Invalid shortcut: {error}"))
}

/// A typed preference and a recorded one can spell the same shortcut. The
/// system refuses a second registration of it.
fn is_active(previous: Option<&str>, next: &Shortcut) -> bool {
    previous
        .and_then(|value| parse_accelerator(value).ok())
        .is_some_and(|value| value.id() == next.id())
}

fn capture_url(app: &AppHandle) -> Result<Url, String> {
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "The main window is unavailable.".to_string())?;
    let mut url = main.url().map_err(|error| error.to_string())?;
    url.set_query(Some(CAPTURE_QUERY));
    Ok(url)
}

async fn create_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    let url = capture_url(app)?;
    let area = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| WorkArea::from_monitor(&monitor));
    let (width, height) = area
        .map(|area| area.fit((CAPTURE_WIDTH, CAPTURE_HEIGHT), CAPTURE_MINIMUM))
        .unwrap_or((CAPTURE_WIDTH, CAPTURE_HEIGHT));
    let (min_width, min_height) = area
        .map(|area| area.minimum(CAPTURE_MINIMUM))
        .unwrap_or(CAPTURE_MINIMUM);
    let builder = WebviewWindowBuilder::new(app, CAPTURE_LABEL, WebviewUrl::External(url))
        .title(CAPTURE_TITLE)
        .inner_size(width, height)
        .min_inner_size(min_width, min_height)
        .prevent_overflow()
        .center()
        .always_on_top(true)
        .skip_taskbar(true)
        .decorations(false)
        .resizable(false);
    // Create the window hidden on macOS, so the tabbing mode is set before
    // AppKit shows it.
    #[cfg(target_os = "macos")]
    let builder = builder.visible(false);
    let window = builder.build().map_err(|error| error.to_string())?;
    #[cfg(target_os = "macos")]
    window_geometry::show_auxiliary_window(&window, true)
        .await
        .map_err(|error| error.to_string())?;
    window_geometry::constrain_capture(&window)?;
    Ok(window)
}

/// Shows the capture window. A known window is restored and focused.
pub async fn show(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(CAPTURE_LABEL) {
        let was_visible = window.is_visible().unwrap_or(false);
        // A reused window can be on another monitor or another scale factor.
        if let Err(error) = window_geometry::constrain_capture(&window) {
            eprintln!("[mdsh-capture] could not fit the window: {error}");
        }
        window.show().map_err(|error| error.to_string())?;
        let _ = window.unminimize();
        window.set_focus().map_err(|error| error.to_string())?;
        // A hidden window keeps its frontend state. Reset it on the next use.
        if !was_visible {
            let _ = app.emit_to(CAPTURE_LABEL, CAPTURE_RESET_EVENT, ());
        }
        return Ok(());
    }
    let window = create_window(app).await?;
    let _ = window.set_focus();
    Ok(())
}

/// Unregisters the shortcut on application exit.
pub fn unregister_on_exit(app: &AppHandle) {
    let _ = app.global_shortcut().unregister_all();
    app.state::<CaptureStore>().set(None);
}

#[tauri::command]
pub async fn desktop_capture_show(app: AppHandle) -> Result<(), String> {
    show(&app).await
}

#[tauri::command]
pub async fn desktop_capture_hide(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(CAPTURE_LABEL) {
        window.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn desktop_capture_register(
    app: AppHandle,
    state: tauri::State<'_, CaptureStore>,
    shortcut: String,
) -> Result<(), String> {
    let parsed = parse_accelerator(&shortcut)?;
    let normalized = shortcut.trim().to_string();
    let previous = state.shortcut();
    if is_active(previous.as_deref(), &parsed) {
        state.set(Some(normalized));
        return Ok(());
    }
    let previous_shortcut = previous.as_deref().map(parse_accelerator).transpose()?;
    // Register the replacement first. A failure leaves the working binding in
    // place. Only a successful registration removes the previous binding.
    app.global_shortcut()
        .on_shortcut(parsed, |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = show(&app).await {
                        eprintln!("[mdsh-capture] could not show the window: {error}");
                    }
                });
            }
        })
        .map_err(|error| error.to_string())?;
    if let Some(previous_shortcut) = previous_shortcut {
        if let Err(error) = app.global_shortcut().unregister(previous_shortcut) {
            // Keep the known-good binding usable and drop the new one.
            let _ = app.global_shortcut().unregister(parsed);
            return Err(error.to_string());
        }
    }
    state.set(Some(normalized));
    Ok(())
}

#[tauri::command]
pub fn desktop_capture_unregister(
    app: AppHandle,
    state: tauri::State<'_, CaptureStore>,
) -> Result<(), String> {
    let previous = state.shortcut();
    if let Some(previous) = previous.as_deref().map(parse_accelerator).transpose()? {
        app.global_shortcut()
            .unregister(previous)
            .map_err(|error| error.to_string())?;
    }
    state.set(None);
    Ok(())
}

#[tauri::command]
pub fn desktop_capture_status(state: tauri::State<'_, CaptureStore>) -> CaptureStatus {
    state.status()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_defaults_to_unregistered() {
        let store = CaptureStore::default();
        assert_eq!(
            store.status(),
            CaptureStatus {
                registered: false,
                shortcut: None,
            }
        );
    }

    #[test]
    fn status_reports_the_stored_shortcut() {
        let store = CaptureStore::default();
        store.set(Some("CommandOrControl+Shift+Space".to_string()));
        assert_eq!(
            store.status(),
            CaptureStatus {
                registered: true,
                shortcut: Some("CommandOrControl+Shift+Space".to_string()),
            }
        );
    }

    #[test]
    fn another_spelling_of_the_active_shortcut_is_the_same_binding() {
        // The recorder writes key codes. An older typed preference does not.
        let recorded = parse_accelerator("CommandOrControl+Shift+KeyK").unwrap();
        assert!(is_active(Some("CommandOrControl+Shift+K"), &recorded));
        assert!(!is_active(Some("CommandOrControl+Shift+J"), &recorded));
        assert!(!is_active(None, &recorded));
    }

    #[test]
    fn accepts_the_default_accelerator() {
        assert!(parse_accelerator("CommandOrControl+Shift+Space").is_ok());
        assert!(parse_accelerator("Control+Alt+KeyK").is_ok());
        assert!(parse_accelerator("  F8  ").is_ok());
    }

    #[test]
    fn rejects_empty_and_unknown_accelerators() {
        assert_eq!(
            parse_accelerator("   "),
            Err("The shortcut is empty.".to_string())
        );
        assert!(parse_accelerator("NotAKey").is_err());
        assert!(parse_accelerator("CommandOrControl+Shift+Nope").is_err());
    }
}
