use std::path::PathBuf;
use std::thread;
use std::time::Duration;

use arboard::Clipboard;
use rand::rngs::OsRng;
use rand::Rng;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::vault::{self, VaultData, VaultError};
use crate::AppState;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandError {
    message: String,
}

impl From<VaultError> for CommandError {
    fn from(error: VaultError) -> Self {
        let message = match error {
            VaultError::Authentication => "Incorrect master password.".to_string(),
            VaultError::Locked => "The vault is locked.".to_string(),
            VaultError::Version => "This vault version is not supported.".to_string(),
            VaultError::Format => "This vault file is invalid or corrupted.".to_string(),
            VaultError::Validation => "Please check the required fields.".to_string(),
            VaultError::AppData => "Unable to locate a Windows application data folder.".to_string(),
            VaultError::Io(_) => "Unable to read or write the vault file.".to_string(),
            VaultError::Serialization(_) => "Unable to process the vault data.".to_string(),
        };
        Self { message }
    }
}

type CommandResult<T> = Result<T, CommandError>;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateVaultRequest {
    master_password: String,
    vault_path: Option<String>,
    now: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockVaultRequest {
    master_password: String,
    vault_path: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRequest {
    path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportBackupRequest {
    path: String,
    master_password: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeMasterPasswordRequest {
    current_password: String,
    new_password: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupRequest {
    enabled: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordOptions {
    length: usize,
    uppercase: bool,
    lowercase: bool,
    numbers: bool,
    symbols: bool,
    exclude_ambiguous: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardRequest {
    secret: String,
    clear_after_seconds: u64,
}

#[tauri::command]
pub fn default_vault_path() -> CommandResult<String> {
    Ok(vault::default_vault_path()?.to_string_lossy().to_string())
}

#[tauri::command]
pub fn vault_exists() -> CommandResult<bool> {
    Ok(vault::default_vault_path()?.exists())
}

fn resolve_vault_path(path: Option<String>) -> Result<PathBuf, VaultError> {
    match path {
        Some(path) if !path.trim().is_empty() => Ok(PathBuf::from(path)),
        _ => vault::default_vault_path(),
    }
}

#[tauri::command]
pub fn create_vault(state: State<AppState>, request: CreateVaultRequest) -> CommandResult<VaultData> {
    let path = resolve_vault_path(request.vault_path)?;
    let data = vault::empty_vault(request.now);
    let session = vault::create_vault(path, &request.master_password, &data)?;
    *state.session.lock().map_err(|_| VaultError::Locked)? = Some(session);
    Ok(data)
}

#[tauri::command]
pub fn unlock_vault(state: State<AppState>, request: UnlockVaultRequest) -> CommandResult<VaultData> {
    let path = resolve_vault_path(request.vault_path)?;
    let (session, data) = vault::unlock(path, &request.master_password)?;
    *state.session.lock().map_err(|_| VaultError::Locked)? = Some(session);
    Ok(data)
}

#[tauri::command]
pub fn lock_vault(state: State<AppState>) -> CommandResult<()> {
    *state.session.lock().map_err(|_| VaultError::Locked)? = None;
    Ok(())
}

#[tauri::command]
pub fn set_startup_enabled(_state: State<AppState>, request: StartupRequest) -> CommandResult<()> {
    #[cfg(windows)]
    {
        set_windows_startup(request.enabled).map_err(|message| CommandError { message })?;
    }
    Ok(())
}

#[tauri::command]
pub fn save_vault(state: State<AppState>, vault_data: VaultData) -> CommandResult<()> {
    let session = state.session.lock().map_err(|_| VaultError::Locked)?;
    let session = session.as_ref().ok_or(VaultError::Locked)?;
    vault::save(session, &vault_data)?;
    Ok(())
}

#[tauri::command]
pub fn export_backup(state: State<AppState>, request: BackupRequest) -> CommandResult<()> {
    let session = state.session.lock().map_err(|_| VaultError::Locked)?;
    let session = session.as_ref().ok_or(VaultError::Locked)?;
    vault::export_encrypted(&session.path, &PathBuf::from(request.path))?;
    Ok(())
}

#[tauri::command]
pub fn import_backup(state: State<AppState>, request: ImportBackupRequest) -> CommandResult<VaultData> {
    let destination = vault::default_vault_path()?;
    let (session, data) = vault::import_verified(&PathBuf::from(request.path), &destination, &request.master_password)?;
    *state.session.lock().map_err(|_| VaultError::Locked)? = Some(session);
    Ok(data)
}

#[tauri::command]
pub fn change_master_password(state: State<AppState>, request: ChangeMasterPasswordRequest) -> CommandResult<()> {
    let current_path = {
        let session = state.session.lock().map_err(|_| VaultError::Locked)?;
        session.as_ref().ok_or(VaultError::Locked)?.path.clone()
    };
    let session = vault::change_master_password(current_path, &request.current_password, &request.new_password)?;
    *state.session.lock().map_err(|_| VaultError::Locked)? = Some(session);
    Ok(())
}

#[tauri::command]
pub fn generate_password(options: PasswordOptions) -> CommandResult<String> {
    let password = generate_secure_password(&options).map_err(|message| CommandError { message })?;
    Ok(password)
}

#[tauri::command]
pub fn copy_secret_to_clipboard(request: ClipboardRequest) -> CommandResult<()> {
    let mut clipboard = Clipboard::new().map_err(|_| CommandError {
        message: "Unable to access the clipboard.".to_string(),
    })?;
    clipboard.set_text(request.secret.clone()).map_err(|_| CommandError {
        message: "Unable to update the clipboard.".to_string(),
    })?;

    let expected = request.secret;
    let delay = request.clear_after_seconds.clamp(5, 120);
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(delay));
        if let Ok(mut clipboard) = Clipboard::new() {
            if clipboard.get_text().ok().as_deref() == Some(expected.as_str()) {
                let _ = clipboard.set_text("");
            }
        }
    });
    Ok(())
}

fn generate_secure_password(options: &PasswordOptions) -> Result<String, String> {
    let length = options.length.clamp(12, 64);
    let mut sets: Vec<&str> = Vec::new();
    let upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    let lower = "abcdefghijkmnopqrstuvwxyz";
    let numbers = "23456789";
    let symbols = "!@#$%^&*()-_=+[]{};:,.?";
    let upper_full = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let lower_full = "abcdefghijklmnopqrstuvwxyz";
    let numbers_full = "0123456789";

    if options.uppercase {
        sets.push(if options.exclude_ambiguous { upper } else { upper_full });
    }
    if options.lowercase {
        sets.push(if options.exclude_ambiguous { lower } else { lower_full });
    }
    if options.numbers {
        sets.push(if options.exclude_ambiguous { numbers } else { numbers_full });
    }
    if options.symbols {
        sets.push(symbols);
    }
    if sets.is_empty() {
        return Err("Choose at least one character set.".to_string());
    }

    let all = sets.concat();
    let all_chars: Vec<char> = all.chars().collect();
    let mut chars = Vec::with_capacity(length);

    for set in &sets {
        let set_chars: Vec<char> = set.chars().collect();
        chars.push(set_chars[random_index(set_chars.len())]);
    }
    while chars.len() < length {
        chars.push(all_chars[random_index(all_chars.len())]);
    }

    for i in (1..chars.len()).rev() {
        let j = random_index(i + 1);
        chars.swap(i, j);
    }
    Ok(chars.into_iter().collect())
}

fn random_index(max: usize) -> usize {
    OsRng.gen_range(0..max)
}

#[cfg(windows)]
fn set_windows_startup(enabled: bool) -> Result<(), String> {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
    use winreg::RegKey;

    let exe = std::env::current_exe().map_err(|error| error.to_string())?;
    let run_key = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run", KEY_READ | KEY_WRITE)
        .map_err(|error| error.to_string())?;

    if enabled {
        let command = build_startup_command(&exe);
        run_key.set_value("MIMIR", &command).map_err(|error| error.to_string())?;
    } else {
        let _ = run_key.delete_value("MIMIR");
    }
    Ok(())
}

fn build_startup_command(exe: &std::path::Path) -> String {
    format!("\"{}\"", exe.display())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_generator_includes_requested_classes() {
        let password = generate_secure_password(&PasswordOptions {
            length: 20,
            uppercase: true,
            lowercase: true,
            numbers: true,
            symbols: true,
            exclude_ambiguous: true,
        })
        .unwrap();
        assert_eq!(password.len(), 20);
        assert!(password.chars().any(|c| c.is_ascii_uppercase()));
        assert!(password.chars().any(|c| c.is_ascii_lowercase()));
        assert!(password.chars().any(|c| c.is_ascii_digit()));
        assert!(password.chars().any(|c| "!@#$%^&*()-_=+[]{};:,.?".contains(c)));
        assert!(!password.chars().any(|c| "0O1Il".contains(c)));
    }

    #[test]
    fn resolve_vault_path_prefers_explicit_custom_path() {
        let custom = std::env::temp_dir().join("mimir-custom.vault");
        let resolved = resolve_vault_path(Some(custom.to_string_lossy().to_string())).unwrap();
        assert_eq!(resolved, custom);
    }

    #[test]
    fn resolve_vault_path_falls_back_to_default_when_empty() {
        let default = vault::default_vault_path().unwrap();
        let resolved = resolve_vault_path(None).unwrap();
        assert_eq!(resolved, default);
        let resolved = resolve_vault_path(Some("   ".to_string())).unwrap();
        assert_eq!(resolved, default);
    }

    #[test]
    fn startup_command_wraps_executable_path_in_quotes() {
        let exe = std::env::current_exe().unwrap();
        let command = build_startup_command(&exe);
        assert!(command.starts_with('"'));
        assert!(command.ends_with('"'));
        assert!(command.contains(exe.file_name().unwrap().to_string_lossy().as_ref()));
    }
}
