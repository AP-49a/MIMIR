mod commands;
mod crypto;
mod vault;

use std::sync::Mutex;

use tauri::{Emitter, Manager};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

use crate::vault::Session;

pub struct AppState {
    pub session: Mutex<Option<Session>>,
}

pub fn run() {
    tauri::Builder::default()
        .manage(AppState {
            session: Mutex::new(None),
        })
        .setup(|app| {
            let open = MenuItem::with_id(app, "open", "Open MIMIR", true, None::<&str>)?;
            let lock = MenuItem::with_id(app, "lock", "Lock Vault", true, None::<&str>)?;
            let exit = MenuItem::with_id(app, "exit", "Exit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &lock, &exit])?;

            TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "lock" => {
                        if let Some(state) = app.try_state::<AppState>() {
                            if let Ok(mut session) = state.session.lock() {
                                *session = None;
                            }
                        }
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.emit("vault-locked", ());
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "exit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(window) = tray.app_handle().get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                })
                .build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::vault_exists,
            commands::default_vault_path,
            commands::create_vault,
            commands::unlock_vault,
            commands::lock_vault,
            commands::save_vault,
            commands::export_backup,
            commands::import_backup,
            commands::generate_password,
            commands::change_master_password,
            commands::set_startup_enabled,
            commands::copy_secret_to_clipboard,
        ])
        .run(tauri::generate_context!())
        .expect("failed to run MIMIR");
}
