declare const __APP_VERSION__: string;

/** Versão da plataforma (commit e data), gravada no build pelo Vite. */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
