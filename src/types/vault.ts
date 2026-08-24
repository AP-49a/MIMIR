export type Credential = {
  id: string;
  name: string;
  website?: string;
  username?: string;
  password: string;
  notes?: string;
  tags: string[];
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
};

export type SecureNote = {
  id: string;
  title: string;
  content: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type VaultData = {
  version: number;
  credentials: Credential[];
  secureNotes: SecureNote[];
  metadata: {
    createdAt: string;
    updatedAt: string;
  };
};

export type AppSettings = {
  startWithWindows: boolean;
  minimizeToTray: boolean;
  theme: "dark";
  autoLockMinutes: number;
  revealTimeoutSeconds: number;
  clipboardTimeoutSeconds: number;
};
