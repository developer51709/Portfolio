/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Origin of the optional external backend (the Ubuntu VM behind the
   * Cloudflare Tunnel). Unset keeps data requests on this origin.
   */
  readonly VITE_BACKEND_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
