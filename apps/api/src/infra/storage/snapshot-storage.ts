import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/**
 * Snapshots em disco, nunca como BLOB: `<collectionId>/<pageId>.html.gz` (seção 2). Ao lado,
 * `<pageId>.axe.json.gz` guarda o resultado bruto do axe (passes, violations, incomplete e
 * inapplicable completos) para reprodutibilidade. Fotos dos elementos reprovados ficam em
 * `<collectionId>/<pageId>/<findingId>.jpg`.
 */
export function createSnapshotStorage(baseDir: string) {
  const root = resolve(baseDir);
  const absolute = (relativePath: string) => join(root, relativePath);
  const resultsPathFor = (snapshotPath: string) =>
    snapshotPath.replace(/\.html\.gz$/, '.axe.json.gz');

  const highContrastPathFor = (snapshotPath: string) =>
    snapshotPath.replace(/\.html\.gz$/, '.alto-contraste.html.gz');

  const screenReaderPathFor = (snapshotPath: string) =>
    snapshotPath.replace(/\.html\.gz$/, '.leitor.json.gz');

  const writeRaw = async (relativePath: string, content: Buffer) => {
    const file = absolute(relativePath);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  };
  const write = async (relativePath: string, content: string) =>
    writeRaw(relativePath, await gzipAsync(content));

  return {
    root,
    resultsPathFor,

    async save(collectionId: number, pageId: number, html: string, results: unknown) {
      const snapshotPath = `${collectionId}/${pageId}.html.gz`;
      await write(snapshotPath, html);
      await write(resultsPathFor(snapshotPath), JSON.stringify(results));
      return { snapshotPath };
    },

    /** Versão da página no modo alto contraste do portal (ADR 0022): `<coleta>/<página>.alto-contraste.html.gz`. */
    async saveHighContrast(collectionId: number, pageId: number, html: string) {
      const path = highContrastPathFor(`${collectionId}/${pageId}.html.gz`);
      await write(path, html);
      return { path };
    },

    highContrastPathFor,
    screenReaderPathFor,

    /** Leitura simulada de leitor de tela (ADR 0024): `<coleta>/<página>.leitor.json.gz`. */
    async saveScreenReader(collectionId: number, pageId: number, reading: unknown) {
      const path = screenReaderPathFor(`${collectionId}/${pageId}.html.gz`);
      await write(path, JSON.stringify(reading));
      return { path };
    },

    async read(relativePath: string): Promise<string> {
      return (await gunzipAsync(await readFile(absolute(relativePath)))).toString('utf8');
    },

    /** Foto de um achado (ADR 0014): `<coleta>/<página>/<achado>.jpg`, sem compressão extra. */
    async saveScreenshot(collectionId: number, pageId: number, findingId: number, image: Buffer) {
      const screenshotPath = `${collectionId}/${pageId}/${findingId}.jpg`;
      await writeRaw(screenshotPath, image);
      return { screenshotPath };
    },

    exists(relativePath: string): boolean {
      return existsSync(absolute(relativePath));
    },

    readFile(relativePath: string): Promise<Buffer> {
      return readFile(absolute(relativePath));
    },
  };
}

export type SnapshotStorage = ReturnType<typeof createSnapshotStorage>;
