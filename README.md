# MIMIR

Your secrets. Your vault. Your control.

MIMIR is a small local-first password manager for one Windows computer. It stores credentials and secure notes in a single encrypted vault file. There are no accounts, cloud services, telemetry, ads, analytics, browser extensions, or network-backed features.

## Features

- Create and unlock a local encrypted vault with a master password
- Add, view, edit, favorite, search, and delete password credentials
- Store secure notes inside the same encrypted vault
- Native password generator using operating-system cryptographic randomness
- Copy username/password values with automatic clipboard clearing
- Passwords hidden by default with a configurable reveal timeout
- Manual lock and auto-lock after inactivity
- Export and import encrypted backups
- Change the master password by decrypting and re-encrypting the vault
- Windows tray menu with open, lock, and exit actions

## Technology

- Tauri 2
- React, TypeScript, Vite
- Tailwind CSS
- Rust native/security layer
- Local encrypted vault file

## Encryption Architecture

The master password is never stored. MIMIR derives a 256-bit encryption key from the entered master password using Argon2id with a per-vault random 32-byte salt. Vault payloads are encrypted with AES-256-GCM using a fresh random 96-bit nonce for each write.

The persisted vault file is JSON metadata plus an authenticated encrypted payload:

- `version`
- `kdfAlgorithm`
- `kdfParams`
- `salt`
- `encryption.algorithm`
- `encryption.nonce`
- `payload`

Only the payload contains credentials and secure notes. It is encrypted and authenticated. Opening the vault file in a text editor should not reveal stored passwords, notes, usernames, or tags.

## Vault Location

By default, MIMIR stores the vault at the Windows application-data path selected by the native `directories` crate for:

```text
com/MIMIR/MIMIR/mimir.vault
```

On Windows this is normally under the user's AppData directory. The setup screen also allows entering a custom vault path.

## Backups

Exported backups are copies of the encrypted vault file, not plaintext exports. Import validates the vault format and version, then attempts to decrypt it with the supplied master password before replacing the local vault.

## Development

Install dependencies:

```bash
npm install
```

Run in development:

```bash
npm run tauri dev
```

Build the Windows application:

```bash
npm run tauri build
```

The Tauri build produces Windows installer/executable artifacts under `src-tauri/target/release/bundle`.

## Tests

Run Rust tests for the security-sensitive vault implementation:

```bash
cd src-tauri
cargo test
```

The tests cover vault creation, correct and incorrect unlocks, encryption/decryption rejection with the wrong password, credential save/edit/delete behavior, encrypted backup import/export, master password change, password generation, and corrupted vault handling.

## Security Limitations

- MIMIR has not been professionally audited.
- Decrypted vault data exists in memory while the vault is unlocked, including in the React application state.
- Clipboard clearing is best-effort. Other applications may read clipboard contents before clearing.
- Auto-lock reduces exposure but cannot defend against malware, keyloggers, memory scraping, or a compromised operating system.
- Settings are not secret and are stored in frontend local storage; vault secrets are not stored there.
- There is no password recovery. Losing the master password means losing access to the vault.
