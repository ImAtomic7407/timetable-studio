/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_BACKEND_DOMAINS?: string;
  readonly VITE_BACKEND_USER?: string;
  readonly VITE_BACKEND_PASSWORD?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
