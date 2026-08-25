import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Copy,
  Eye,
  EyeOff,
  FileDown,
  FileUp,
  KeyRound,
  Lock,
  NotebookText,
  Plus,
  Save,
  Search,
  Settings,
  Shield,
  Sparkles,
  Star,
  Trash2
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppSettings, Credential, SecureNote, VaultData } from "./types/vault";

type View = "all" | "favorites" | "passwords" | "notes" | "generator" | "settings";
type Toast = { id: string; message: string };

const defaultSettings: AppSettings = {
  startWithWindows: false,
  minimizeToTray: false,
  theme: "dark",
  autoLockMinutes: 5,
  revealTimeoutSeconds: 15,
  clipboardTimeoutSeconds: 25
};

const emptyCredential = (): Credential => ({
  id: crypto.randomUUID(),
  name: "",
  website: "",
  username: "",
  password: "",
  notes: "",
  tags: [],
  favorite: false,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString()
});

const emptyNote = (): SecureNote => ({
  id: crypto.randomUUID(),
  title: "",
  content: "",
  tags: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString()
});

function friendlyError(error: unknown) {
  if (typeof error === "object" && error && "message" in error) return String((error as { message: unknown }).message);
  return "Something went wrong.";
}

function passwordStrength(password: string) {
  let score = 0;
  if (password.length >= 12) score++;
  if (password.length >= 16) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  return ["Very weak", "Weak", "Fair", "Good", "Strong", "Excellent"][score];
}

function parseTags(value: string) {
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [hasVault, setHasVault] = useState(false);
  const [vaultPath, setVaultPath] = useState("");
  const [vault, setVault] = useState<VaultData | null>(null);
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingCredential, setEditingCredential] = useState<Credential | null>(null);
  const [editingNote, setEditingNote] = useState<SecureNote | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ type: "credential" | "note"; id: string } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [settings, setSettings] = useState<AppSettings>(() => {
    const stored = localStorage.getItem("mimir.settings");
    return stored ? { ...defaultSettings, ...JSON.parse(stored) } : defaultSettings;
  });
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [authError, setAuthError] = useState("");
  const [setupPassword, setSetupPassword] = useState("");
  const [setupConfirm, setSetupConfirm] = useState("");
  const [unlockPassword, setUnlockPassword] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const activityRef = useRef(Date.now());

  const toast = useCallback((message: string) => {
    const id = crypto.randomUUID();
    setToasts((items) => [...items, { id, message }]);
    window.setTimeout(() => setToasts((items) => items.filter((item) => item.id !== id)), 2800);
  }, []);

  useEffect(() => {
    Promise.all([invoke<boolean>("vault_exists"), invoke<string>("default_vault_path")])
      .then(([exists, path]) => {
        setHasVault(exists);
        setVaultPath(path);
      })
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const unlisten = listen("vault-locked", () => {
      setVault(null);
      setSelectedId(null);
      setRevealed({});
      setUnlockPassword("");
      toast("Vault locked.");
    });
    return () => {
      void unlisten.then((dispose) => dispose());
    };
  }, [toast]);

  useEffect(() => {
    localStorage.setItem("mimir.settings", JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    if (!settings.minimizeToTray) return;

    let disposed = false;
    const setup = async () => {
      const unlisten = await getCurrentWindow().onCloseRequested((event) => {
        event.preventDefault();
        void getCurrentWindow().hide();
      });
      if (disposed) unlisten();
      disposed = true;
    };

    void setup();
    return () => {
      disposed = true;
    };
  }, [settings.minimizeToTray]);

  const lock = useCallback(async () => {
    await invoke("lock_vault");
    setVault(null);
    setSelectedId(null);
    setRevealed({});
    setUnlockPassword("");
    toast("Vault locked.");
  }, [toast]);

  useEffect(() => {
    const updateActivity = () => {
      activityRef.current = Date.now();
    };
    window.addEventListener("keydown", updateActivity);
    window.addEventListener("pointerdown", updateActivity);
    const timer = window.setInterval(() => {
      if (!vault || settings.autoLockMinutes === 0) return;
      if (Date.now() - activityRef.current > settings.autoLockMinutes * 60_000) void lock();
    }, 5000);
    return () => {
      window.removeEventListener("keydown", updateActivity);
      window.removeEventListener("pointerdown", updateActivity);
      window.clearInterval(timer);
    };
  }, [lock, settings.autoLockMinutes, vault]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === "l") {
        event.preventDefault();
        if (vault) void lock();
      }
      if (event.ctrlKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.ctrlKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        setEditingCredential(emptyCredential());
      }
      if (event.key === "Escape") {
        setEditingCredential(null);
        setEditingNote(null);
        setDeleteTarget(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lock, vault]);

  const saveVault = useCallback(
    async (nextVault: VaultData, message?: string) => {
      nextVault.metadata.updatedAt = new Date().toISOString();
      await invoke("save_vault", { vaultData: nextVault });
      setVault(structuredClone(nextVault));
      if (message) toast(message);
    },
    [toast]
  );

  const createVault = async (event: FormEvent) => {
    event.preventDefault();
    setAuthError("");
    if (setupPassword !== setupConfirm) return setAuthError("Master passwords do not match.");
    if (setupPassword.length < 10) return setAuthError("Use at least 10 characters.");
    try {
      const data = await invoke<VaultData>("create_vault", {
        request: { masterPassword: setupPassword, vaultPath: vaultPath || null, now: new Date().toISOString() }
      });
      setVault(data);
      setHasVault(true);
      setSetupPassword("");
      setSetupConfirm("");
    } catch (error) {
      setAuthError(friendlyError(error));
    }
  };

  const unlockVault = async (event: FormEvent) => {
    event.preventDefault();
    setAuthError("");
    try {
      const data = await invoke<VaultData>("unlock_vault", { request: { masterPassword: unlockPassword, vaultPath: vaultPath || null } });
      setVault(data);
      setUnlockPassword("");
      activityRef.current = Date.now();
    } catch (error) {
      setAuthError(friendlyError(error));
    }
  };

  const credentials = vault?.credentials ?? [];
  const notes = vault?.secureNotes ?? [];

  const filteredCredentials = useMemo(() => {
    const q = query.toLowerCase().trim();
    return credentials.filter((item) => {
      if (view === "favorites" && !item.favorite) return false;
      if (view === "passwords" && !item.password) return false;
      if (q && ![item.name, item.website, item.username, item.tags.join(" ")].join(" ").toLowerCase().includes(q)) return false;
      return true;
    });
  }, [credentials, query, view]);

  const filteredNotes = useMemo(() => {
    const q = query.toLowerCase().trim();
    return notes.filter((item) => !q || [item.title, item.tags.join(" ")].join(" ").toLowerCase().includes(q));
  }, [notes, query]);

  const selectedCredential = credentials.find((item) => item.id === selectedId) ?? filteredCredentials[0];

  const upsertCredential = async (credential: Credential) => {
    if (!vault) return;
    const now = new Date().toISOString();
    const exists = vault.credentials.some((item) => item.id === credential.id);
    const item = { ...credential, updatedAt: now, createdAt: credential.createdAt || now };
    const next = {
      ...vault,
      credentials: exists ? vault.credentials.map((current) => (current.id === item.id ? item : current)) : [item, ...vault.credentials]
    };
    await saveVault(next, "Credential saved.");
    setEditingCredential(null);
    setSelectedId(item.id);
  };

  const upsertNote = async (note: SecureNote) => {
    if (!vault) return;
    const now = new Date().toISOString();
    const exists = vault.secureNotes.some((item) => item.id === note.id);
    const item = { ...note, updatedAt: now, createdAt: note.createdAt || now };
    const next = {
      ...vault,
      secureNotes: exists ? vault.secureNotes.map((current) => (current.id === item.id ? item : current)) : [item, ...vault.secureNotes]
    };
    await saveVault(next, "Secure note saved.");
    setEditingNote(null);
  };

  const deleteItem = async () => {
    if (!vault || !deleteTarget) return;
    const next =
      deleteTarget.type === "credential"
        ? { ...vault, credentials: vault.credentials.filter((item) => item.id !== deleteTarget.id) }
        : { ...vault, secureNotes: vault.secureNotes.filter((item) => item.id !== deleteTarget.id) };
    await saveVault(next, deleteTarget.type === "credential" ? "Credential deleted." : "Secure note deleted.");
    setDeleteTarget(null);
  };

  const copySecret = async (secret: string, label: string) => {
    await invoke("copy_secret_to_clipboard", {
      request: { secret, clearAfterSeconds: settings.clipboardTimeoutSeconds }
    });
    toast(`${label} copied.`);
  };

  const toggleFavorite = async (credential: Credential) => {
    await upsertCredential({ ...credential, favorite: !credential.favorite });
  };

  const revealPassword = (id: string) => {
    setRevealed((items) => ({ ...items, [id]: true }));
    window.setTimeout(() => {
      setRevealed((items) => ({ ...items, [id]: false }));
    }, settings.revealTimeoutSeconds * 1000);
  };

  if (!ready) {
    return <div className="flex h-screen items-center justify-center bg-background text-on-surface">Loading MIMIR...</div>;
  }

  if (!vault) {
    return (
      <AuthScreen
        hasVault={hasVault}
        vaultPath={vaultPath}
        setVaultPath={setVaultPath}
        error={authError}
        setupPassword={setupPassword}
        setSetupPassword={setSetupPassword}
        setupConfirm={setupConfirm}
        setSetupConfirm={setSetupConfirm}
        unlockPassword={unlockPassword}
        setUnlockPassword={setUnlockPassword}
        onCreate={createVault}
        onUnlock={unlockVault}
      />
    );
  }

  return (
    <div className="flex h-screen flex-col bg-background text-on-surface">
      <header className="flex h-16 items-center gap-4 border-b border-pane-border bg-surface-container-lowest px-5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-pane-border bg-surface-container text-primary">
            <MimirLogo size={28} />
          </div>
          <div>
            <div className="text-lg font-semibold tracking-[0.12em]">MIMIR</div>
            <div className="text-[10px] uppercase tracking-[0.18em] text-on-surface-variant">Vault</div>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant" size={16} />
            <input ref={searchRef} className="field h-10 w-80 pr-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" />
          </div>
          <button className="btn" onClick={lock}>
            <Lock size={16} /> Lock
          </button>
        </div>
      </header>

      <main className="grid min-h-0 flex-1 grid-cols-[240px_1fr]">
        <aside className="flex flex-col border-r border-pane-border bg-surface-container-low p-3">
          <div className="px-2 pb-5 pt-2">
            <div className="text-[11px] uppercase tracking-[0.2em] text-on-surface-variant">Workspace</div>
            <h1 className="mt-2 text-xl font-semibold">Security Center</h1>
          </div>

          <div className="flex flex-1 flex-col gap-1">
            <NavButton active={view === "all"} icon={<KeyRound size={17} />} label="All Items" onClick={() => setView("all")} />
            <NavButton active={view === "favorites"} icon={<Star size={17} />} label="Favorites" onClick={() => setView("favorites")} />
            <NavButton active={view === "passwords"} icon={<KeyRound size={17} />} label="Passwords" onClick={() => setView("passwords")} />
            <NavButton active={view === "notes"} icon={<NotebookText size={17} />} label="Secure Notes" onClick={() => setView("notes")} />
            <NavButton active={view === "generator"} icon={<Sparkles size={17} />} label="Password Generator" onClick={() => setView("generator")} />
            <NavButton active={view === "settings"} icon={<Settings size={17} />} label="Settings" onClick={() => setView("settings")} />
          </div>

          <div className="mt-auto pt-3">
            <button className="btn w-full" onClick={lock}>
              <Lock size={16} /> Lock Vault
            </button>
          </div>
        </aside>

        {view === "generator" ? (
          <Generator settings={settings} copySecret={copySecret} />
        ) : view === "settings" ? (
          <SettingsView
            settings={settings}
            setSettings={setSettings}
            vaultPath={vaultPath}
            toast={toast}
            onToggleStartup={async (enabled) => {
              await invoke("set_startup_enabled", { request: { enabled } });
            }}
            onExport={async (path) => {
              await invoke("export_backup", { request: { path } });
              toast("Backup exported.");
            }}
            onImport={async (path, masterPassword) => {
              const data = await invoke<VaultData>("import_backup", { request: { path, masterPassword } });
              setVault(data);
              toast("Backup imported.");
            }}
            onChangeMasterPassword={async (currentPassword, newPassword) => {
              await invoke("change_master_password", { request: { currentPassword, newPassword } });
              toast("Master password changed.");
            }}
          />
        ) : view === "notes" ? (
          <NotesView notes={filteredNotes} onAdd={() => setEditingNote(emptyNote())} onEdit={setEditingNote} onDelete={(id) => setDeleteTarget({ type: "note", id })} />
        ) : (
          <section className="grid min-h-0 w-full grid-cols-[320px_1fr]">
            <div className="min-h-0 border-r border-pane-border bg-surface-level-1">
              <div className="flex h-16 items-center justify-between border-b border-pane-border px-4">
                <div className="text-xl font-semibold">
                  {view === "favorites" ? "Favorites" : view === "passwords" ? "Passwords" : "Credentials"}
                </div>
                <button className="btn btn-primary" onClick={() => setEditingCredential(emptyCredential())}>
                  <Plus size={16} /> Add
                </button>
              </div>

              {filteredCredentials.length === 0 ? (
                <EmptyState query={query} onAdd={() => setEditingCredential(emptyCredential())} />
              ) : (
                <div className="mimir-scroll h-[calc(100vh-8rem)] overflow-y-auto p-2">
                  {filteredCredentials.map((item) => (
                    <button
                      key={item.id}
                      className={`mb-1 flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-left transition ${
                        selectedCredential?.id === item.id ? "border-primary bg-surface-container-high" : "border-transparent hover:border-pane-border hover:bg-surface-container"
                      }`}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-container text-sm font-semibold text-primary">
                        {item.name.slice(0, 1).toUpperCase() || "?"}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{item.name || "Untitled"}</div>
                        <div className="truncate text-xs text-on-surface-variant">{item.username || item.website || "No username"}</div>
                      </div>
                      {item.favorite && <Star size={15} className="fill-primary text-primary" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="mimir-scroll min-h-0 overflow-y-auto p-6">
              {selectedCredential ? (
                <CredentialDetail
                  item={selectedCredential}
                  revealed={Boolean(revealed[selectedCredential.id])}
                  onReveal={() => revealPassword(selectedCredential.id)}
                  onHide={() => setRevealed((items) => ({ ...items, [selectedCredential.id]: false }))}
                  onCopyPassword={() => copySecret(selectedCredential.password, "Password")}
                  onCopyUsername={() => selectedCredential.username && copySecret(selectedCredential.username, "Username")}
                  onEdit={() => setEditingCredential(selectedCredential)}
                  onDelete={() => setDeleteTarget({ type: "credential", id: selectedCredential.id })}
                  onFavorite={() => toggleFavorite(selectedCredential)}
                />
              ) : (
                <EmptyState query={query} onAdd={() => setEditingCredential(emptyCredential())} />
              )}
            </div>
          </section>
        )}
      </main>

      {editingCredential && (
        <CredentialEditor
          credential={editingCredential}
          onCancel={() => setEditingCredential(null)}
          onSave={upsertCredential}
          generate={async () =>
            invoke<string>("generate_password", {
              options: { length: 20, uppercase: true, lowercase: true, numbers: true, symbols: true, excludeAmbiguous: true }
            })
          }
        />
      )}
      {editingNote && <NoteEditor note={editingNote} onCancel={() => setEditingNote(null)} onSave={upsertNote} />}
      {deleteTarget && <ConfirmDelete type={deleteTarget.type} onCancel={() => setDeleteTarget(null)} onDelete={deleteItem} />}

      <div className="fixed bottom-4 right-4 z-50 space-y-2">
        {toasts.map((item) => (
          <div key={item.id} className="rounded-xl border border-pane-border bg-surface-container px-4 py-2 text-sm shadow-panel">
            {item.message}
          </div>
        ))}
      </div>
    </div>
  );
}

function AuthScreen(props: {
  hasVault: boolean;
  vaultPath: string;
  setVaultPath: (path: string) => void;
  error: string;
  setupPassword: string;
  setSetupPassword: (value: string) => void;
  setupConfirm: string;
  setSetupConfirm: (value: string) => void;
  unlockPassword: string;
  setUnlockPassword: (value: string) => void;
  onCreate: (event: FormEvent) => void;
  onUnlock: (event: FormEvent) => void;
}) {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div className="flex h-screen w-full items-center justify-center bg-background text-on-surface">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_rgba(192,193,255,0.08),_transparent_62%)]" />
      <main className="relative z-10 flex w-full max-w-md flex-col items-center px-6">
        <div className="mb-8 flex flex-col items-center gap-4">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-pane-border bg-surface-container text-primary shadow-panel">
            <MimirLogo size={64} />
          </div>
          <div className="text-center">
            <div className="text-3xl font-semibold tracking-[0.12em]">MIMIR</div>
            <p className="mt-2 text-sm text-on-surface-variant">{props.hasVault ? "Welcome back" : "Your vault. Your rules."}</p>
          </div>
        </div>

        <div className="w-full rounded-2xl border border-pane-border bg-surface-level-1 p-6 shadow-panel">
          <form className="space-y-5" onSubmit={props.hasVault ? props.onUnlock : props.onCreate}>
            <div className="space-y-2">
              <label className="text-[11px] uppercase tracking-[0.18em] text-on-surface-variant">Master Password</label>
              <div className="relative">
                <input
                  className="field h-12 pr-10"
                  value={props.hasVault ? props.unlockPassword : props.setupPassword}
                  type={showPassword ? "text" : "password"}
                  onChange={(e) => (props.hasVault ? props.setUnlockPassword(e.target.value) : props.setSetupPassword(e.target.value))}
                  autoFocus
                />
                <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant" onClick={() => setShowPassword((v) => !v)}>
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            {!props.hasVault && (
              <>
                <div className="space-y-2">
                  <label className="text-[11px] uppercase tracking-[0.18em] text-on-surface-variant">Confirm Master Password</label>
                  <input className="field h-11" type={showPassword ? "text" : "password"} value={props.setupConfirm} onChange={(e) => props.setSetupConfirm(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <label className="text-[11px] uppercase tracking-[0.18em] text-on-surface-variant">Vault Location</label>
                  <input className="field h-11" value={props.vaultPath} onChange={(e) => props.setVaultPath(e.target.value)} />
                </div>
                <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-100">
                  MIMIR cannot recover a forgotten master password. The vault can only be opened with the password you create.
                </div>
              </>
            )}

            {props.hasVault && (
              <div className="space-y-2">
                <label className="text-[11px] uppercase tracking-[0.18em] text-on-surface-variant">Vault Location</label>
                <input className="field h-11" value={props.vaultPath} onChange={(e) => props.setVaultPath(e.target.value)} />
              </div>
            )}

            {props.error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-100">{props.error}</div>}

            <button type="submit" className="btn btn-primary flex w-full justify-center gap-2 py-3 text-base">
              {props.hasVault ? "Unlock Vault" : "Create Vault"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}

function MimirLogo({ size = 32, className = "" }: { size?: number; className?: string }) {
  return (
    <img
      src="/mimir-logo.png"
      alt="MIMIR logo"
      width={size}
      height={size}
      className={className}
      style={{ display: "block", objectFit: "contain" }}
    />
  );
}

function NavButton({ active, icon, label, onClick }: { active: boolean; icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button className={active ? "nav-item active" : "nav-item inactive"} onClick={onClick}>
      <span>{icon}</span>
      <span>{label}</span>
    </button>
  );
}

function EmptyState({ query, onAdd }: { query: string; onAdd: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 py-12 text-center text-on-surface-variant">
      <KeyRound className="mb-4" size={38} />
      <div className="text-base font-medium text-on-surface">{query ? "No matching credentials found." : "Your vault is empty."}</div>
      <p className="mt-2 text-sm">{query ? "Try a different search." : "Add your first credential to get started."}</p>
      {!query && (
        <button className="btn btn-primary mt-5" onClick={onAdd}>
          <Plus size={16} /> Add Credential
        </button>
      )}
    </div>
  );
}

function CredentialDetail(props: {
  item: Credential;
  revealed: boolean;
  onReveal: () => void;
  onHide: () => void;
  onCopyPassword: () => void;
  onCopyUsername: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onFavorite: () => void;
}) {
  return (
    <div className="max-w-3xl pb-8">
      <div className="mb-6 flex items-start justify-between border-b border-pane-border pb-5">
        <div>
          <div className="text-[11px] uppercase tracking-[0.18em] text-on-surface-variant">Credential</div>
          <h2 className="mt-2 text-3xl font-semibold">{props.item.name || "Untitled"}</h2>
          <p className="mt-2 text-sm text-on-surface-variant">{props.item.website || "No website"}</p>
        </div>
        <div className="flex gap-2">
          <button className="btn" onClick={props.onFavorite}>
            <Star size={16} className={props.item.favorite ? "fill-primary text-primary" : ""} />
          </button>
          <button className="btn" onClick={props.onEdit}>Edit</button>
          <button className="btn btn-danger" onClick={props.onDelete}>
            <Trash2 size={16} /> Delete
          </button>
        </div>
      </div>

      <div className="space-y-4">
        <DetailRow
          label="Username"
          value={props.item.username || "No username set"}
          action={<button className="btn" disabled={!props.item.username} onClick={props.onCopyUsername}><Copy size={16} /> Copy</button>}
        />
        <DetailRow
          label="Password"
          value={props.revealed ? props.item.password || "No password set" : "����������������"}
          action={
            <>
              <button className="btn" onClick={props.revealed ? props.onHide : props.onReveal}>
                {props.revealed ? <EyeOff size={16} /> : <Eye size={16} />} {props.revealed ? "Hide" : "Reveal"}
              </button>
              <button className="btn" onClick={props.onCopyPassword}><Copy size={16} /> Copy</button>
            </>
          }
        />
        <DetailRow label="Notes" value={props.item.notes || "No notes"} />
        <DetailRow label="Tags" value={props.item.tags.length ? props.item.tags.join(", ") : "No tags"} />
      </div>
    </div>
  );
}

function DetailRow({ label, value, action }: { label: string; value: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-pane-border bg-surface-level-1 p-4">
      <div className="mb-2 text-[11px] uppercase tracking-[0.18em] text-on-surface-variant">{label}</div>
      <div className="flex items-center justify-between gap-4">
        <div className="break-all text-sm text-on-surface">{value}</div>
        {action && <div className="flex shrink-0 gap-2">{action}</div>}
      </div>
    </div>
  );
}

function CredentialEditor({ credential, onSave, onCancel, generate }: { credential: Credential; onSave: (item: Credential) => void; onCancel: () => void; generate: () => Promise<string> }) {
  const [draft, setDraft] = useState({ ...credential, tagsText: credential.tags.join(", ") });

  return (
    <Modal title={credential.name ? "Edit Credential" : "Add Credential"} onCancel={onCancel}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ ...draft, tags: parseTags(draft.tagsText) });
        }}
      >
        <input className="field" placeholder="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required />
        <input className="field" placeholder="Website URL" value={draft.website} onChange={(e) => setDraft({ ...draft, website: e.target.value })} />
        <input className="field" placeholder="Username" value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} />
        <div className="flex gap-2">
          <input className="field" placeholder="Password" type="password" value={draft.password} onChange={(e) => setDraft({ ...draft, password: e.target.value })} required />
          <button className="btn" type="button" onClick={async () => setDraft({ ...draft, password: await generate() })}>
            <Sparkles size={16} /> Generate
          </button>
        </div>
        <textarea className="field min-h-24" placeholder="Notes" value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
        <input className="field" placeholder="Tags, comma separated" value={draft.tagsText} onChange={(e) => setDraft({ ...draft, tagsText: e.target.value })} />
        <div className="flex justify-end gap-2 pt-2">
          <button className="btn" type="button" onClick={onCancel}>Cancel</button>
          <button className="btn btn-primary" type="submit">
            <Save size={16} /> Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function NoteEditor({ note, onSave, onCancel }: { note: SecureNote; onSave: (item: SecureNote) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState({ ...note, tagsText: note.tags.join(", ") });

  return (
    <Modal title={note.title ? "Edit Secure Note" : "Add Secure Note"} onCancel={onCancel}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ ...draft, tags: parseTags(draft.tagsText) });
        }}
      >
        <input className="field" placeholder="Title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} required />
        <textarea className="field min-h-56" placeholder="Content" value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} required />
        <input className="field" placeholder="Tags, comma separated" value={draft.tagsText} onChange={(e) => setDraft({ ...draft, tagsText: e.target.value })} />
        <div className="flex justify-end gap-2 pt-2">
          <button className="btn" type="button" onClick={onCancel}>Cancel</button>
          <button className="btn btn-primary" type="submit">
            <Save size={16} /> Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Modal({ title, children, onCancel }: { title: string; children: React.ReactNode; onCancel: () => void }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6">
      <div className="w-full max-w-xl rounded-2xl border border-pane-border bg-surface-level-1 p-5 shadow-panel">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold">{title}</h3>
          <button className="btn" onClick={onCancel}>Esc</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ConfirmDelete({ type, onCancel, onDelete }: { type: "credential" | "note"; onCancel: () => void; onDelete: () => void }) {
  const label = type === "credential" ? "credential" : "secure note";
  return (
    <Modal title={`Delete this ${label}?`} onCancel={onCancel}>
      <p className="mb-5 text-sm text-on-surface-variant">This removes the item from the encrypted vault.</p>
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn btn-danger" onClick={onDelete}>Delete</button>
      </div>
    </Modal>
  );
}

function NotesView({ notes, onAdd, onEdit, onDelete }: { notes: SecureNote[]; onAdd: () => void; onEdit: (note: SecureNote) => void; onDelete: (id: string) => void }) {
  return (
    <section className="mimir-scroll min-h-0 overflow-y-auto p-6">
      <div className="mb-5 flex items-center justify-between border-b border-pane-border pb-4">
        <div>
          <div className="text-[11px] uppercase tracking-[0.18em] text-on-surface-variant">Vault</div>
          <h2 className="mt-2 text-2xl font-semibold">Secure Notes</h2>
        </div>
        <button className="btn btn-primary" onClick={onAdd}>
          <Plus size={16} /> Add Note
        </button>
      </div>

      {notes.length === 0 ? (
        <div className="text-on-surface-variant">No secure notes found.</div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {notes.map((note) => (
            <div key={note.id} className="rounded-xl border border-pane-border bg-surface-level-1 p-4">
              <div className="mb-2 flex items-start justify-between gap-3">
                <h3 className="font-semibold">{note.title}</h3>
                <div className="flex gap-2">
                  <button className="btn" onClick={() => onEdit(note)}>Edit</button>
                  <button className="btn btn-danger" onClick={() => onDelete(note.id)}>
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
              <p className="line-clamp-5 whitespace-pre-wrap text-sm text-on-surface-variant">{note.content}</p>
              <div className="mt-3 text-xs text-on-surface-variant">{note.tags.join(", ") || "No tags"}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Generator({ settings, copySecret }: { settings: AppSettings; copySecret: (secret: string, label: string) => void }) {
  const [options, setOptions] = useState({ length: 20, uppercase: true, lowercase: true, numbers: true, symbols: true, excludeAmbiguous: true });
  const [password, setPassword] = useState("");

  const generate = async () => setPassword(await invoke<string>("generate_password", { options }));

  useEffect(() => {
    void generate();
  }, []);

  return (
    <section className="flex w-full items-center justify-center p-6">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-pane-border bg-surface-level-1 shadow-panel">
        <div className="border-b border-pane-border bg-surface-container-lowest p-6">
          <h2 className="flex items-center gap-3 text-2xl font-semibold">
            <Sparkles className="text-primary" size={22} /> Password Generator
          </h2>
          <p className="mt-2 text-sm text-on-surface-variant">Create strong, secure passwords instantly.</p>
        </div>

        <div className="space-y-6 p-6">
          <div className="rounded-xl border border-pane-border bg-surface-container p-5 font-mono text-2xl tracking-[0.14em] text-on-surface break-all">
            {password}
          </div>

          <div className="flex items-center gap-2">
            <button className="btn btn-primary flex-1" onClick={() => password && copySecret(password, "Password")}>
              Copy
            </button>
            <button className="btn" onClick={() => void generate()}>
              Generate
            </button>
          </div>

          <div className="space-y-4">
            <label className="block text-sm">
              Length: {options.length}
              <input className="mt-3 w-full" type="range" min={12} max={64} value={options.length} onChange={(e) => setOptions({ ...options, length: Number(e.target.value) })} />
            </label>

            {(["uppercase", "lowercase", "numbers", "symbols", "excludeAmbiguous"] as const).map((key) => (
              <label key={key} className="flex items-center gap-2 text-sm text-on-surface-variant">
                <input type="checkbox" checked={options[key]} onChange={(e) => setOptions({ ...options, [key]: e.target.checked })} />
                <span className="capitalize">{key.replace(/([A-Z])/g, " $1")}</span>
              </label>
            ))}
          </div>

          <p className="text-xs text-on-surface-variant">Copied passwords clear from the clipboard after about {settings.clipboardTimeoutSeconds} seconds.</p>
        </div>
      </div>
    </section>
  );
}

function SettingsView(props: {
  settings: AppSettings;
  setSettings: (s: AppSettings) => void;
  vaultPath: string;
  toast: (message: string) => void;
  onToggleStartup: (enabled: boolean) => Promise<void>;
  onExport: (path: string) => Promise<void>;
  onImport: (path: string, masterPassword: string) => Promise<void>;
  onChangeMasterPassword: (currentPassword: string, newPassword: string) => Promise<void>;
}) {
  const [backupPath, setBackupPath] = useState("");
  const [importPassword, setImportPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  return (
    <section className="mimir-scroll min-h-0 overflow-y-auto p-6">
      <div className="mx-auto max-w-5xl space-y-6 pb-8">
        <div className="border-b border-pane-border pb-4">
          <div className="text-[11px] uppercase tracking-[0.18em] text-on-surface-variant">System</div>
          <h2 className="mt-2 text-3xl font-semibold">Settings</h2>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <SettingsPanel title="General" icon={<Settings size={18} />}>
            <Toggle label="Start with Windows" checked={props.settings.startWithWindows} onChange={async (startWithWindows) => {
              props.setSettings({ ...props.settings, startWithWindows });
              await props.onToggleStartup(startWithWindows);
            }} />
            <Toggle label="Minimize to tray" checked={props.settings.minimizeToTray} onChange={(minimizeToTray) => props.setSettings({ ...props.settings, minimizeToTray })} />
            <div className="text-sm text-on-surface-variant">Theme: dark</div>
          </SettingsPanel>

          <SettingsPanel title="Security" icon={<Shield size={18} />}>
            <Select label="Auto-lock timeout" value={props.settings.autoLockMinutes} options={[0, 1, 5, 10, 30]} labels={["Never", "1 minute", "5 minutes", "10 minutes", "30 minutes"]} onChange={(autoLockMinutes) => props.setSettings({ ...props.settings, autoLockMinutes })} />
            <Select label="Password reveal timeout" value={props.settings.revealTimeoutSeconds} options={[5, 10, 15, 30, 60]} labels={["5 seconds", "10 seconds", "15 seconds", "30 seconds", "60 seconds"]} onChange={(revealTimeoutSeconds) => props.setSettings({ ...props.settings, revealTimeoutSeconds })} />
            <Select label="Clipboard clearing timeout" value={props.settings.clipboardTimeoutSeconds} options={[10, 20, 25, 30, 60]} labels={["10 seconds", "20 seconds", "25 seconds", "30 seconds", "60 seconds"]} onChange={(clipboardTimeoutSeconds) => props.setSettings({ ...props.settings, clipboardTimeoutSeconds })} />
          </SettingsPanel>

          <SettingsPanel title="Vault" icon={<FileDown size={18} />}>
            <label className="block text-sm">
              Vault location
              <input className="field mt-2" readOnly value={props.vaultPath} />
            </label>
            <div className="flex gap-2">
              <input className="field" placeholder="Backup export path" value={backupPath} onChange={(e) => setBackupPath(e.target.value)} />
              <button className="btn" onClick={() => props.onExport(backupPath)}>
                <FileDown size={16} /> Export
              </button>
            </div>
            <div className="flex gap-2">
              <input className="field" type="password" placeholder="Master password for import validation" value={importPassword} onChange={(e) => setImportPassword(e.target.value)} />
              <button className="btn" onClick={() => props.onImport(backupPath, importPassword)}>
                <FileUp size={16} /> Import
              </button>
            </div>
          </SettingsPanel>

          <SettingsPanel title="Master Password" icon={<KeyRound size={18} />}>
            <div className="space-y-3">
              <input className="field" type="password" placeholder="Current master password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
              <input className="field" type="password" placeholder="New master password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              <input className="field" type="password" placeholder="Confirm new master password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
              <button
                className="btn btn-primary w-full"
                onClick={async () => {
                  if (newPassword !== confirmPassword) {
                    props.toast("New password confirmation does not match.");
                    return;
                  }
                  await props.onChangeMasterPassword(currentPassword, newPassword);
                  setCurrentPassword("");
                  setNewPassword("");
                  setConfirmPassword("");
                }}
              >
                <KeyRound size={16} /> Change Master Password
              </button>
            </div>
          </SettingsPanel>
        </div>
      </div>
    </section>
  );
}

function SettingsPanel({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="panel-card p-5">
      <div className="mb-4 flex items-center gap-2 border-b border-pane-border pb-3">
        <span className="text-primary">{icon}</span>
        <h3 className="text-xl font-semibold">{title}</h3>
      </div>
      <div className="space-y-4">{children}</div>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function Select({ label, value, options, labels, onChange }: { label: string; value: number; options: number[]; labels: string[]; onChange: (value: number) => void }) {
  return (
    <label className="block text-sm">
      {label}
      <select className="field mt-2" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {options.map((option, index) => (
          <option key={option} value={option}>
            {labels[index]}
          </option>
        ))}
      </select>
    </label>
  );
}
