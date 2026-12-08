#!/usr/bin/env node
/**
 * openapi-source — de dónde sale el contrato y cómo se comprueba.
 *
 * La instantánea versionada `src/aigate/api/openapi-v1.json` es la fuente de los tipos
 * TypeScript, y la vigila el comprobador de deriva del propio backend
 * (`python -m aigate.api.contract`): reconstruye `create_app().openapi()` sobre un almacén
 * temporal y compara su forma canónica con la instantánea. Ese proceso ya existe y es la
 * autoridad; el frontend no lo reimplementa ni lo sustituye por una copia propia, solo lo
 * invoca y propaga su código de salida.
 *
 * Si no hay intérprete Python disponible, la comprobación **falla**: una deriva nunca se da
 * por buena por no poder mirarla.
 */
import { execFile } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Raíz del repositorio (el frontend vive en `frontend/`). */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Instantánea del contrato `/api/v1`, hermana de `aigate.api.contract`. */
export const SNAPSHOT = resolve(REPO_ROOT, 'src/aigate/api/openapi-v1.json');

function pythonCandidates() {
  const explicit = process.env.AIGATE_PYTHON;
  const names =
    process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python', 'python3'];
  const venv = names.map((name) =>
    process.platform === 'win32'
      ? resolve(REPO_ROOT, '.venv', 'Scripts', name)
      : resolve(REPO_ROOT, '.venv', 'bin', name),
  );
  return [...(explicit ? [explicit] : []), ...venv, ...names];
}

/**
 * Ejecuta el comprobador de deriva del backend.
 *
 * @returns {Promise<{ok: true, interpreter: string, output: string}>} cuando la instantánea
 *   describe la aplicación.
 */
export async function checkSnapshotWithBackend() {
  const errors = [];
  for (const candidate of pythonCandidates()) {
    try {
      const { stdout, stderr } = await run(candidate, ['-m', 'aigate.api.contract'], {
        cwd: REPO_ROOT,
        maxBuffer: 32 * 1024 * 1024,
        timeout: 180_000,
        env: { ...process.env, PYTHONPATH: 'src' },
      });
      return { ok: true, interpreter: candidate, output: `${stdout}${stderr}`.trim() };
    } catch (error) {
      // Salida 1 con texto = deriva real: no se sigue probando con otro intérprete.
      const stdout = typeof error?.stdout === 'string' ? error.stdout : '';
      const stderr = typeof error?.stderr === 'string' ? error.stderr : '';
      if (error?.code === 1 && (stdout || stderr)) {
        return { ok: false, interpreter: candidate, output: `${stdout}${stderr}`.trim() };
      }
      const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
      errors.push(`${candidate}: ${reason}`);
    }
  }
  throw new Error(
    `no se pudo ejecutar el comprobador de contrato del backend.\n  · ${errors.join('\n  · ')}\n` +
      'Instala las dependencias Python (.venv) o define AIGATE_PYTHON.',
  );
}
