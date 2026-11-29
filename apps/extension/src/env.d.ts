interface ImportMetaEnv {
  /** The server's tRPC URL, absolute (set by scripts/build.ts from EXTENSION_SERVER_URL). */
  readonly VITE_SERVER_URL: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
