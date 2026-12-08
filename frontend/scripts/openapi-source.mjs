#!/usr/bin/env node
/**
 * openapi-source — obtiene el OpenAPI **real** del backend, sin servidor.
 *
 * Fuente preferente: la fábrica de la aplicación Python
 * (`create_app().openapi()`), ejecutada en un proceso nuevo. No abre puertos, no
 * sondea capacidades y no necesita que el servidor esté arrancado.
 *
 * Si no hay intérprete o dependencias, se recurre al backend en marcha
 * (`AIGATE_API_URL`, por defecto http://127.0.0.1:8501). Si tampoco responde, se
 * lanza un error: la deriva del contrato nunca se da por buena sin comprobarla.
 */
import { execFile } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(root, '..');

/** Programa Python: emite el OpenAPI de la fábrica, sin servir nada. */
const PYTHON_PROGRAM = `
import json
import sys

sys.path.insert(0, 'src')

from aigate.api.app import create_app

print(json.dumps(create_app().openapi(), indent=2, sort_keys=True))
`;

function pythonCandidates() {
  const explicit = process.env.AIGATE_PYTHON;
  const names =
    process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python', 'python3'];
  const venv = names.map((name) =>
    process.platform === 'win32'
      ? join(repoRoot, '.venv', 'Scripts', name)
      : join(repoRoot, '.venv', 'bin', name),
  );
  return [...(explicit ? [explicit] : []), ...venv, ...names];
}

/** Orden estable de claves: el snapshot y las comparaciones son deterministas. */
export function normalise(value) {
  if (Array.isArray(value)) return value.map(normalise);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, normalise(value[key])]),
    );
  }
  return value;
}

async function fromPythonFactory() {
  const errors = [];
  for (const candidate of pythonCandidates()) {
    try {
      const { stdout } = await run(candidate, ['-c', PYTHON_PROGRAM], {
        cwd: repoRoot,
        maxBuffer: 32 * 1024 * 1024,
        timeout: 120_000,
      });
      return { schema: JSON.parse(stdout), source: `fábrica Python (${candidate})` };
    } catch (error) {
      const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
      errors.push(`${candidate}: ${reason}`);
    }
  }
  throw new Error(errors.join(' · '));
}

async function fromLiveServer(target) {
  const response = await fetch(`${target.replace(/\/$/, '')}/api/v1/openapi.json`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return { schema: await response.json(), source: `servidor ${target}` };
}

/**
 * Contrato del backend y de dónde salió.
 * @returns {Promise<{schema: object, source: string}>}
 */
export async function loadBackendSchema() {
  const target = process.env.AIGATE_API_URL ?? 'http://127.0.0.1:8501';
  try {
    return await fromPythonFactory();
  } catch (pythonError) {
    try {
      return await fromLiveServer(target);
    } catch (liveError) {
      const python = pythonError instanceof Error ? pythonError.message : String(pythonError);
      const live = liveError instanceof Error ? liveError.message : String(liveError);
      throw new Error(
        `no se pudo obtener el contrato del backend.\n  · fábrica Python: ${python}\n  · servidor ${target}: ${live}\n` +
          'Instala las dependencias Python (.venv) o arranca: .venv/bin/python -m aigate.api',
      );
    }
  }
}
