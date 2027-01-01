mod agent;
mod ai;
mod audience;
mod backup;
mod capture;
mod disk;
#[cfg(feature = "native-smoke")]
mod disk_gate;
mod git;
#[cfg(any(feature = "updater", test))]
mod http_body;
mod mcp;
mod native_error;
mod printing;
mod projects;
mod shell;
#[cfg(feature = "updater")]
mod update;
mod vault;
mod window_geometry;

use disk::{collect_argv_paths, collect_paths_from_directory, CapabilityStore, PendingOpenPaths};
use tauri::{Emitter, Manager};

const WINDOW_COMMAND_DENIED: &str = "This window cannot call native commands.";

/// Returns true when a window label owns the application commands.
fn command_allowed_for_window(label: &str) -> bool {
    label == "main" || label == capture::CAPTURE_LABEL
}

/// Returns true when the window label may call the given command. The agent
/// commands answer to the main window only: the capture window must not set
/// levels or grant consent.
fn command_allowed_for(label: &str, command: &str) -> bool {
    if command.starts_with("agent_") {
        return label == "main";
    }
    command_allowed_for_window(label)
}

/// Returns the minimum size to apply after a display scale change.
fn scale_minimum(label: &str) -> Option<(f64, f64)> {
    if label == audience::AUDIENCE_LABEL {
        None
    } else if label == capture::CAPTURE_LABEL {
        Some(window_geometry::CAPTURE_MINIMUM)
    } else {
        Some(window_geometry::MAIN_MINIMUM)
    }
}

#[cfg(feature = "native-smoke")]
fn smoke_startup_phase(started: std::time::Instant, phase: &str) {
    eprintln!(
        "[mdsh-native-startup] pid={} elapsed_ms={} phase={}",
        std::process::id(),
        started.elapsed().as_millis(),
        phase
    );
}

fn queue_open_paths(app: &tauri::AppHandle, paths: Vec<String>) {
    let paths = collect_paths_from_directory(paths, None);
    if paths.is_empty() {
        return;
    }
    app.state::<PendingOpenPaths>().push_many(paths);
    let _ = app.emit("mdsh://open-paths-pending", ());
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // The MCP mode returns before any builder code runs: no window, no
    // single-instance lock, and stdout carries JSON-RPC only.
    if let Some(code) = mcp::run_from_args(&mcp::process_arguments()) {
        std::process::exit(code);
    }
    #[cfg(feature = "native-smoke")]
    let started = std::time::Instant::now();
    let pending = PendingOpenPaths::default();
    let argv = collect_argv_paths();
    pending.push_many(argv);

    let builder =
        tauri::Builder::default().plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            queue_open_paths(
                app,
                collect_paths_from_directory(
                    args.into_iter().skip(1),
                    Some(std::path::Path::new(&cwd)),
                ),
            );
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    #[cfg(feature = "native-smoke")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    let builder = builder
        .manage(pending)
        .manage(CapabilityStore::default())
        .manage(projects::ProjectStore::default())
        .manage(backup::BackupRoots::default())
        .manage(shell::CloseState::default())
        .manage(vault::VaultState::default())
        .manage(ai::AiRequestRegistry::default())
        .manage(capture::CaptureStore::default())
        .manage(audience::AudienceState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(
            tauri::plugin::Builder::<_, ()>::new("navigation-policy")
                .on_navigation(|_, url| shell::allowed_navigation(url, cfg!(debug_assertions)))
                .build(),
        )
        .plugin(
            tauri_plugin_window_state::Builder::default()
                // The display of the audience window depends on the current talk.
                // The smoke timeout window must also stay hidden until its own
                // show, so the plugin never shows a denylisted window.
                .with_denylist(&[audience::AUDIENCE_LABEL, window_geometry::SMOKE_TIMEOUT_LABEL])
                .build(),
        )
        .on_menu_event(|app, event| {
            // A hung webview cannot run the JS quit action. Handle the same
            // item id here. The close state ignores the duplicate request.
            if event.id() == "quit" {
                shell::request_quit(app);
            }
        })
        .invoke_handler({
            let command_handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool =
                tauri::generate_handler![
                backup::desktop_backup_pick_root,
                backup::desktop_backup_write,
                backup::desktop_backup_cleanup,
                backup::desktop_backup_list,
                backup::desktop_backup_read,
                disk::disk_read,
                disk::disk_write,
                disk::disk_write_bytes,
                disk::disk_stat,
                disk::disk_open_dialog,
                disk::disk_open_directory,
                disk::disk_save_dialog,
                disk::disk_restore_grants,
                disk::disk_forget_grant,
                disk::disk_rename,
                disk::take_pending_open_paths,
                disk::ack_pending_open_paths,
                projects::project_pick_root,
                projects::project_open_root,
                projects::project_refresh,
                projects::project_manifest,
                projects::project_read,
                #[cfg(feature = "native-smoke")]
                projects::project_smoke_calls,
                projects::project_write_text,
                projects::project_write_asset,
                projects::project_rename,
                projects::project_locate,
                projects::project_revoke,
                git::git_status,
                git::git_diff,
                git::git_log,
                git::git_stage,
                git::git_unstage,
                git::git_commit,
                shell::desktop_open_external,
                shell::desktop_arm_close_guard,
                shell::desktop_ack_close_request,
                shell::desktop_complete_close,
                shell::desktop_refuse_close,
                shell::desktop_request_quit,
                shell::desktop_smoke_request_close,
                printing::desktop_print,
                shell::desktop_smoke_key,
                shell::desktop_smoke_cancel_dialog,
                #[cfg(feature = "updater")]
                update::update_status,
                #[cfg(feature = "updater")]
                update::update_check,
                #[cfg(feature = "updater")]
                update::update_verify_manifest,
                #[cfg(feature = "updater")]
                update::update_install,
                vault::vault_set,
                vault::vault_status,
                vault::vault_delete,
                ai::ai_chat,
                ai::ai_cancel,
                agent::agent_consent_get,
                agent::agent_set_allow,
                agent::agent_set_level,
                agent::agent_revoke,
                agent::agent_pick_folder,
                agent::agent_set_folders,
                agent::agent_set_scopes,
                agent::agent_start_session,
                agent::agent_log,
                agent::agent_pending,
                agent::agent_resolve_pending,
                agent::agent_doctor,
                agent::agent_skill_info,
                agent::agent_setup_preview,
                agent::agent_setup_write_claude,
                agent::agent_test_connection,
                agent::agent_answer,
                agent::agent_confirmation_answer,
                agent::agent_stop,
                agent::agent_resume,
                agent::agent_stop_state,
                audience::desktop_audience_show,
                audience::desktop_audience_hide,
                audience::desktop_audience_second_display,
                capture::desktop_capture_show,
                capture::desktop_capture_hide,
                capture::desktop_capture_register,
                capture::desktop_capture_unregister,
                capture::desktop_capture_status,
                #[cfg(feature = "native-smoke")]
                window_geometry::desktop_window_geometry,
                #[cfg(all(feature = "native-smoke", target_os = "macos"))]
                window_geometry::desktop_smoke_window_tabbing,
                #[cfg(all(feature = "native-smoke", target_os = "macos"))]
                window_geometry::desktop_smoke_show_timeout,
            ];
            move |invoke: tauri::ipc::Invoke<tauri::Wry>| {
                if command_allowed_for(
                    invoke.message.webview().label(),
                    invoke.message.command(),
                ) {
                    command_handler(invoke)
                } else {
                    invoke.resolver.reject(WINDOW_COMMAND_DENIED);
                    true
                }
            }
        })
        .setup(move |app| {
            // The pending queries and the stop state need no lock: the
            // commands that read them answer from the start, also while
            // another process holds the app lock.
            let pending = std::sync::Arc::new(agent::PendingQueries::default());
            let stop = std::sync::Arc::new(agent::StopState::default());
            app.manage(pending.clone());
            app.manage(stop.clone());
            // The app lock proves to the MCP server that the app is running,
            // and the live link belongs to the one instance that holds the
            // lock. The main thread never waits for the lock: when another
            // process holds it, a helper thread takes it as soon as the
            // holder is gone and starts the live link and the watcher then.
            let handle = app.handle().clone();
            let start_link = move |lock: std::fs::File| {
                // The handle stays in the app state for the whole lifetime.
                // start_link runs at most once (take_app_lock_when_free calls
                // on_acquired once), and manage drops the value when the type
                // is already managed, which would release the app lock in
                // silence. A debug build and the tests check this; a release
                // build relies on the single call.
                let managed = handle.manage(mcp::consent::AppLock(lock));
                debug_assert!(managed, "the app lock is managed once");
                // The live link: the local socket of the running app. Only
                // the instance that holds the lock binds it.
                #[cfg(any(unix, windows))]
                {
                    match mcp::socket::AppListener::bind() {
                        Ok(listener) => {
                            let responder = std::sync::Arc::new(agent::WebviewResponder::new(
                                handle.clone(),
                                pending,
                                stop,
                            ));
                            listener.run(responder);
                        }
                        Err(error) => {
                            eprintln!("[mdsh-agent] the live link socket failed: {error}");
                        }
                    }
                }
                // Watch the pending consent directory and emit
                // `agent-consent-request` for each new request (docs/MCP.md,
                // Levels and consent). The MCP server writes the pending file in its
                // own process; the app polls the directory and emits the
                // event so the web view shows the dialog without waiting for
                // its own poll interval.
                {
                    let handle = handle.clone();
                    std::thread::spawn(move || {
                        let mut seen: std::collections::HashSet<String> =
                            std::collections::HashSet::new();
                        loop {
                            std::thread::sleep(std::time::Duration::from_millis(500));
                            let directory = mcp::consent::pending_dir();
                            let Ok(entries) = std::fs::read_dir(&directory) else {
                                continue;
                            };
                            for entry in entries.flatten() {
                                let path = entry.path();
                                if path.extension().and_then(|e| e.to_str()) != Some("json") {
                                    continue;
                                }
                                let Ok(bytes) = std::fs::read(&path) else {
                                    continue;
                                };
                                let Ok(value) =
                                    serde_json::from_slice::<serde_json::Value>(&bytes)
                                else {
                                    continue;
                                };
                                let Some(request_id) =
                                    value.get("requestId").and_then(|v| v.as_str())
                                else {
                                    continue;
                                };
                                // An expired request is not emitted; the poll
                                // of the panel removes its file.
                                let expired = value
                                    .get("expiresAt")
                                    .and_then(|v| v.as_u64())
                                    .map(|expires| mcp::consent::now_seconds() >= expires)
                                    .unwrap_or(false);
                                if expired {
                                    continue;
                                }
                                if seen.contains(request_id) {
                                    continue;
                                }
                                seen.insert(request_id.to_string());
                                let _ = handle.emit_to(
                                    "main",
                                    "agent-consent-request",
                                    value.clone(),
                                );
                            }
                            // Keep the seen set bounded: a resolved request
                            // file is removed, so drop ids whose file is gone.
                            if seen.len() > 256 {
                                let directory = mcp::consent::pending_dir();
                                seen.retain(|id| {
                                    let pattern = format!(".{id}.json");
                                    std::fs::read_dir(&directory)
                                        .map(|entries| {
                                            entries.flatten().any(|entry| {
                                                entry
                                                    .file_name()
                                                    .to_string_lossy()
                                                    .ends_with(&pattern)
                                            })
                                        })
                                        .unwrap_or(false)
                                });
                            }
                        }
                    });
                }
            };
            #[cfg(unix)]
            mcp::consent::take_app_lock_when_free(start_link);
            #[cfg(windows)]
            if let Some(lock) = mcp::consent::take_app_lock() {
                // Windows has no lock to wait for: the lock file is a
                // placeholder and the live link is a named pipe of a per-run
                // name (docs/MCP.md). One attempt, as before.
                start_link(lock);
            }
            app.state::<CapabilityStore>()
                .set_registry(app.path().app_data_dir()?.join("disk-access.json"))?;
            app.state::<backup::BackupRoots>()
                .set_registry(app.path().app_data_dir()?.join("backup-root.json"))?;
            #[cfg(feature = "native-smoke")]
            let project_registry = std::env::var_os("MDSH_NATIVE_PROJECT_REGISTRY")
                .map(std::path::PathBuf::from)
                .unwrap_or(app.path().app_data_dir()?.join("project-roots.json"));
            #[cfg(not(feature = "native-smoke"))]
            let project_registry = app.path().app_data_dir()?.join("project-roots.json");
            app.state::<projects::ProjectStore>()
                .set_registry(project_registry)?;
            if let Some(window) = app.get_webview_window("main") {
                if let Err(error) =
                    window_geometry::constrain_window(&window, window_geometry::MAIN_MINIMUM)
                {
                    eprintln!("[mdsh-window] could not fit the main window: {error}");
                }
            }
            #[cfg(feature = "native-smoke")]
            smoke_startup_phase(started, "user-setup");
            Ok(())
        });

    let main_fitted_after_load = std::sync::atomic::AtomicBool::new(false);
    let builder = builder.on_page_load(move |webview, payload| {
        #[cfg(feature = "native-smoke")]
        smoke_startup_phase(
            started,
            &format!("page-load:{:?} window={}", payload.event(), webview.label()),
        );
        if webview.label() == "main"
            && payload.event() == tauri::webview::PageLoadEvent::Finished
            && !main_fitted_after_load.swap(true, std::sync::atomic::Ordering::Relaxed)
        {
            if let Some(window) = webview.app_handle().get_webview_window("main") {
                if let Err(error) =
                    window_geometry::constrain_window(&window, window_geometry::MAIN_MINIMUM)
                {
                    eprintln!("[mdsh-window] could not fit the main window after load: {error}");
                }
            }
        }
    });

    #[cfg(feature = "native-smoke")]
    smoke_startup_phase(started, "before-build");
    let context = tauri::generate_context!();
    let app = builder
        .build(context)
        .expect("error while building tauri application");
    #[cfg(feature = "native-smoke")]
    smoke_startup_phase(started, "after-build");
    app.run(move |app_handle, event| {
        #[cfg(feature = "native-smoke")]
        if matches!(&event, tauri::RunEvent::Ready) {
            smoke_startup_phase(started, "run-ready");
        }
        match &event {
            tauri::RunEvent::Ready => {
                // The window-state plugin restores a saved size on window
                // creation. Fit the main window after that restore.
                if let Some(window) = app_handle.get_webview_window("main") {
                    if let Err(error) =
                        window_geometry::constrain_window(&window, window_geometry::MAIN_MINIMUM)
                    {
                        eprintln!("[mdsh-window] could not fit the main window: {error}");
                    }
                }
            }
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::ScaleFactorChanged { .. },
                ..
            } => {
                if let Some(window) = app_handle.get_webview_window(label) {
                    if let Some(minimum) = scale_minimum(label) {
                        if let Err(error) = window_geometry::constrain_window(&window, minimum) {
                            eprintln!("[mdsh-window] could not fit {label}: {error}");
                        }
                    }
                }
            }
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::Destroyed,
                ..
            } if label == audience::AUDIENCE_LABEL => {
                if let Some(session) = app_handle
                    .state::<audience::AudienceState>()
                    .take_destroyed()
                {
                    let _ = app_handle.emit_to("main", audience::AUDIENCE_CLOSED_EVENT, session);
                }
            }
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::CloseRequested { api, .. },
                ..
            } if label == "main" => {
                if shell::request_close(app_handle) {
                    api.prevent_close();
                }
            }
            tauri::RunEvent::ExitRequested { api, .. } => {
                if shell::request_close(app_handle) {
                    api.prevent_exit();
                } else {
                    capture::unregister_on_exit(app_handle);
                }
            }
            tauri::RunEvent::Exit => capture::unregister_on_exit(app_handle),
            _ => {}
        }
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = event {
            let paths: Vec<String> = urls
                .into_iter()
                .filter_map(|u| u.to_file_path().ok())
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            queue_open_paths(app_handle, paths);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_label_rule_allows_only_main_and_capture() {
        assert!(command_allowed_for_window("main"));
        assert!(command_allowed_for_window(capture::CAPTURE_LABEL));
        assert!(!command_allowed_for_window(audience::AUDIENCE_LABEL));
        assert!(!command_allowed_for_window(""));
        assert!(!command_allowed_for_window("unknown"));
    }

    #[test]
    fn agent_commands_answer_to_the_main_window_only() {
        // The capture window must not call the agent
        // commands, and the main window keeps every command.
        assert!(command_allowed_for("main", "agent_set_level"));
        assert!(!command_allowed_for(
            capture::CAPTURE_LABEL,
            "agent_set_level"
        ));
        assert!(!command_allowed_for(capture::CAPTURE_LABEL, "agent_revoke"));
        assert!(!command_allowed_for(
            audience::AUDIENCE_LABEL,
            "agent_set_allow"
        ));
        // Ordinary commands keep the standing rule.
        assert!(command_allowed_for(capture::CAPTURE_LABEL, "disk_read"));
        assert!(!command_allowed_for(audience::AUDIENCE_LABEL, "disk_read"));
    }

    #[test]
    fn scale_change_skips_the_audience_window() {
        assert_eq!(scale_minimum(audience::AUDIENCE_LABEL), None);
        assert_eq!(scale_minimum("main"), Some(window_geometry::MAIN_MINIMUM));
        assert_eq!(
            scale_minimum(capture::CAPTURE_LABEL),
            Some(window_geometry::CAPTURE_MINIMUM)
        );
    }
}
