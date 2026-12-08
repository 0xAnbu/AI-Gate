/// <reference types="vite/client" />

/** Variables de entorno expuestas al navegador (todas empiezan por VITE_). */
interface ImportMetaEnv {
  /**
   * URL base del contrato HTTP. Por defecto se usa `/api/v1`, que el servidor de
   * desarrollo redirige al backend local; en la consola empaquetada la sirve el
   * propio backend en el mismo origen.
   */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
