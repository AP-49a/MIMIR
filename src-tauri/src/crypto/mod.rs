use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const SALT_LEN: usize = 32;
pub const NONCE_LEN: usize = 12;
pub const KEY_LEN: usize = 32;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KdfParams {
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u32,
}

impl Default for KdfParams {
    fn default() -> Self {
        Self {
            memory_kib: 19_456,
            iterations: 2,
            parallelism: 1,
        }
    }
}

#[derive(Debug, Error)]
pub enum CryptoError {
    #[error("cryptographic operation failed")]
    Crypto,
    #[error("invalid key derivation parameters")]
    InvalidKdf,
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut bytes = [0u8; N];
    OsRng.fill_bytes(&mut bytes);
    bytes
}

pub fn derive_key(password: &str, salt: &[u8], kdf: &KdfParams) -> Result<[u8; KEY_LEN], CryptoError> {
    let params = Params::new(kdf.memory_kib, kdf.iterations, kdf.parallelism, Some(KEY_LEN))
        .map_err(|_| CryptoError::InvalidKdf)?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = [0u8; KEY_LEN];
    argon2
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|_| CryptoError::Crypto)?;
    Ok(key)
}

pub fn encrypt(key: &[u8; KEY_LEN], plaintext: &[u8], aad: &[u8]) -> Result<([u8; NONCE_LEN], Vec<u8>), CryptoError> {
    let nonce_bytes = random_bytes::<NONCE_LEN>();
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| CryptoError::Crypto)?;
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce_bytes),
            aes_gcm::aead::Payload { msg: plaintext, aad },
        )
        .map_err(|_| CryptoError::Crypto)?;
    Ok((nonce_bytes, ciphertext))
}

pub fn decrypt(
    key: &[u8; KEY_LEN],
    nonce: &[u8],
    ciphertext: &[u8],
    aad: &[u8],
) -> Result<Vec<u8>, CryptoError> {
    if nonce.len() != NONCE_LEN {
        return Err(CryptoError::Crypto);
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| CryptoError::Crypto)?;
    cipher
        .decrypt(Nonce::from_slice(nonce), aes_gcm::aead::Payload { msg: ciphertext, aad })
        .map_err(|_| CryptoError::Crypto)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wrong_password_cannot_decrypt() {
        let salt = random_bytes::<SALT_LEN>();
        let kdf = KdfParams::default();
        let good = derive_key("correct horse battery staple", &salt, &kdf).unwrap();
        let bad = derive_key("incorrect", &salt, &kdf).unwrap();
        let (nonce, ciphertext) = encrypt(&good, b"secret", b"mimir-vault-v1").unwrap();
        assert!(decrypt(&bad, &nonce, &ciphertext, b"mimir-vault-v1").is_err());
    }
}
