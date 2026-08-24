use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use directories::ProjectDirs;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::crypto::{decrypt, derive_key, encrypt, random_bytes, KdfParams, KEY_LEN, NONCE_LEN, SALT_LEN};

const FORMAT_VERSION: u32 = 1;
const AAD: &[u8] = b"mimir-vault-v1";

#[derive(Debug, Error)]
pub enum VaultError {
    #[error("Unable to access the vault file.")]
    Io(#[from] std::io::Error),
    #[error("Invalid vault file.")]
    Format,
    #[error("Unsupported vault version.")]
    Version,
    #[error("Incorrect master password.")]
    Authentication,
    #[error("Unable to read encrypted vault data.")]
    Serialization(#[from] serde_json::Error),
    #[error("No unlocked vault session is active.")]
    Locked,
    #[error("Required field is missing or invalid.")]
    Validation,
    #[error("Unable to determine an application data directory.")]
    AppData,
}

impl From<crate::crypto::CryptoError> for VaultError {
    fn from(_: crate::crypto::CryptoError) -> Self {
        VaultError::Authentication
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Credential {
    pub id: String,
    pub name: String,
    pub website: Option<String>,
    pub username: Option<String>,
    pub password: String,
    pub notes: Option<String>,
    pub tags: Vec<String>,
    pub favorite: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SecureNote {
    pub id: String,
    pub title: String,
    pub content: String,
    pub tags: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VaultMetadata {
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VaultData {
    pub version: u32,
    pub credentials: Vec<Credential>,
    pub secure_notes: Vec<SecureNote>,
    pub metadata: VaultMetadata,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultFile {
    version: u32,
    kdf_algorithm: String,
    kdf_params: KdfParams,
    salt: String,
    encryption: EncryptionMetadata,
    payload: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EncryptionMetadata {
    algorithm: String,
    nonce: String,
}

#[derive(Zeroize, ZeroizeOnDrop)]
pub struct SessionKey(pub [u8; KEY_LEN]);

pub struct Session {
    pub path: PathBuf,
    pub key: SessionKey,
}

pub fn default_vault_path() -> Result<PathBuf, VaultError> {
    let dirs = ProjectDirs::from("com", "MIMIR", "MIMIR").ok_or(VaultError::AppData)?;
    Ok(dirs.data_dir().join("mimir.vault"))
}

pub fn empty_vault(now: String) -> VaultData {
    VaultData {
        version: 1,
        credentials: Vec::new(),
        secure_notes: Vec::new(),
        metadata: VaultMetadata {
            created_at: now.clone(),
            updated_at: now,
        },
    }
}

pub fn create_vault(path: PathBuf, master_password: &str, vault: &VaultData) -> Result<Session, VaultError> {
    validate_master_password(master_password)?;
    let salt = random_bytes::<SALT_LEN>();
    let kdf = KdfParams::default();
    let key = derive_key(master_password, &salt, &kdf)?;
    write_encrypted(&path, vault, &key, &salt, &kdf)?;
    Ok(Session {
        path,
        key: SessionKey(key),
    })
}

pub fn unlock(path: PathBuf, master_password: &str) -> Result<(Session, VaultData), VaultError> {
    let file = read_vault_file(&path)?;
    let salt = decode_fixed::<SALT_LEN>(&file.salt)?;
    let key = derive_key(master_password, &salt, &file.kdf_params)?;
    let vault = decrypt_vault_file(&file, &key)?;
    Ok((
        Session {
            path,
            key: SessionKey(key),
        },
        vault,
    ))
}

pub fn save(session: &Session, vault: &VaultData) -> Result<(), VaultError> {
    let existing = read_vault_file(&session.path)?;
    let salt = decode_fixed::<SALT_LEN>(&existing.salt)?;
    write_encrypted(&session.path, vault, &session.key.0, &salt, &existing.kdf_params)
}

pub fn change_master_password(path: PathBuf, current: &str, new_password: &str) -> Result<Session, VaultError> {
    validate_master_password(new_password)?;
    let (_, vault) = unlock(path.clone(), current)?;
    create_vault(path, new_password, &vault)
}

pub fn import_verified(source: &Path, destination: &Path, master_password: &str) -> Result<(Session, VaultData), VaultError> {
    let file = read_vault_file(source)?;
    validate_vault_file(&file)?;
    let salt = decode_fixed::<SALT_LEN>(&file.salt)?;
    let key = derive_key(master_password, &salt, &file.kdf_params)?;
    let vault = decrypt_vault_file(&file, &key)?;
    safe_replace(destination, &serde_json::to_vec_pretty(&file)?)?;
    Ok((
        Session {
            path: destination.to_path_buf(),
            key: SessionKey(key),
        },
        vault,
    ))
}

pub fn export_encrypted(source: &Path, destination: &Path) -> Result<(), VaultError> {
    let file = read_vault_file(source)?;
    validate_vault_file(&file)?;
    safe_replace(destination, &serde_json::to_vec_pretty(&file)?)
}

fn write_encrypted(path: &Path, vault: &VaultData, key: &[u8; KEY_LEN], salt: &[u8; SALT_LEN], kdf: &KdfParams) -> Result<(), VaultError> {
    let plaintext = serde_json::to_vec(vault)?;
    let (nonce, ciphertext) = encrypt(key, &plaintext, AAD)?;
    let file = VaultFile {
        version: FORMAT_VERSION,
        kdf_algorithm: "argon2id".to_string(),
        kdf_params: kdf.clone(),
        salt: B64.encode(salt),
        encryption: EncryptionMetadata {
            algorithm: "AES-256-GCM".to_string(),
            nonce: B64.encode(nonce),
        },
        payload: B64.encode(ciphertext),
    };
    safe_replace(path, &serde_json::to_vec_pretty(&file)?)
}

fn decrypt_vault_file(file: &VaultFile, key: &[u8; KEY_LEN]) -> Result<VaultData, VaultError> {
    validate_vault_file(file)?;
    let nonce = decode_fixed::<NONCE_LEN>(&file.encryption.nonce)?;
    let ciphertext = B64.decode(&file.payload).map_err(|_| VaultError::Format)?;
    let plaintext = decrypt(key, &nonce, &ciphertext, AAD)?;
    let vault: VaultData = serde_json::from_slice(&plaintext)?;
    if vault.version != 1 {
        return Err(VaultError::Version);
    }
    Ok(vault)
}

fn read_vault_file(path: &Path) -> Result<VaultFile, VaultError> {
    let contents = fs::read(path)?;
    let file: VaultFile = serde_json::from_slice(&contents).map_err(|_| VaultError::Format)?;
    Ok(file)
}

fn validate_vault_file(file: &VaultFile) -> Result<(), VaultError> {
    if file.version != FORMAT_VERSION {
        return Err(VaultError::Version);
    }
    if file.kdf_algorithm != "argon2id" || file.encryption.algorithm != "AES-256-GCM" {
        return Err(VaultError::Format);
    }
    decode_fixed::<SALT_LEN>(&file.salt)?;
    decode_fixed::<NONCE_LEN>(&file.encryption.nonce)?;
    B64.decode(&file.payload).map_err(|_| VaultError::Format)?;
    Ok(())
}

fn decode_fixed<const N: usize>(value: &str) -> Result<[u8; N], VaultError> {
    let bytes = B64.decode(value).map_err(|_| VaultError::Format)?;
    bytes.try_into().map_err(|_| VaultError::Format)
}

fn safe_replace(path: &Path, bytes: &[u8]) -> Result<(), VaultError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    {
        let mut file = File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    fs::rename(&tmp, path).or_else(|_| {
        fs::copy(&tmp, path)?;
        fs::remove_file(&tmp)
    })?;
    Ok(())
}

fn validate_master_password(password: &str) -> Result<(), VaultError> {
    if password.len() < 10 || password.len() > 1024 {
        return Err(VaultError::Validation);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_vault() -> VaultData {
        let mut vault = empty_vault("2026-08-16T00:00:00.000Z".to_string());
        vault.credentials.push(Credential {
            id: "1".to_string(),
            name: "GitHub".to_string(),
            website: Some("github.com".to_string()),
            username: Some("me@example.com".to_string()),
            password: "p@ssword-not-real".to_string(),
            notes: Some("Personal account".to_string()),
            tags: vec!["dev".to_string()],
            favorite: true,
            created_at: vault.metadata.created_at.clone(),
            updated_at: vault.metadata.updated_at.clone(),
        });
        vault
    }

    #[test]
    fn create_and_unlock_vault() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mimir.vault");
        create_vault(path.clone(), "very strong master password", &sample_vault()).unwrap();
        let (_, unlocked) = unlock(path, "very strong master password").unwrap();
        assert_eq!(unlocked.credentials[0].name, "GitHub");
    }

    #[test]
    fn incorrect_master_password_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mimir.vault");
        create_vault(path.clone(), "very strong master password", &sample_vault()).unwrap();
        assert!(matches!(unlock(path, "wrong password"), Err(VaultError::Authentication)));
    }

    #[test]
    fn credential_edit_and_delete_are_saved() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mimir.vault");
        let session = create_vault(path.clone(), "very strong master password", &sample_vault()).unwrap();
        let mut changed = sample_vault();
        changed.credentials[0].username = Some("new@example.com".to_string());
        changed.credentials.clear();
        save(&session, &changed).unwrap();
        let (_, unlocked) = unlock(path, "very strong master password").unwrap();
        assert!(unlocked.credentials.is_empty());
    }

    #[test]
    fn encrypted_backup_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mimir.vault");
        let backup = dir.path().join("backup.mimir");
        let imported = dir.path().join("imported.vault");
        create_vault(path.clone(), "very strong master password", &sample_vault()).unwrap();
        export_encrypted(&path, &backup).unwrap();
        let (_, vault) = import_verified(&backup, &imported, "very strong master password").unwrap();
        assert_eq!(vault.credentials.len(), 1);
    }

    #[test]
    fn change_master_password_reencrypts_vault() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mimir.vault");
        create_vault(path.clone(), "very strong master password", &sample_vault()).unwrap();
        change_master_password(path.clone(), "very strong master password", "new very strong password").unwrap();
        assert!(unlock(path.clone(), "very strong master password").is_err());
        assert!(unlock(path, "new very strong password").is_ok());
    }

    #[test]
    fn corrupted_vault_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mimir.vault");
        fs::write(&path, b"{not-json").unwrap();
        assert!(matches!(unlock(path, "anything"), Err(VaultError::Format)));
    }
}
