import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * Servidor real de la consola para las pruebas de integración.
 *
 * No se sustituye el servicio bajo prueba: se arranca **la aplicación de verdad**
 * (`python -m aigate.api`, que monta `create_app`) sobre una copia del almacén demo, y el navegador
 * de pruebas (jsdom) le habla por HTTP con el mismo cliente que usa la consola. Lo único que se
 * interpone es el puente de abajo, porque jsdom no resuelve URLs relativas contra un puerto.
 *
 * · Estado aislado: almacén de políticas copiado, consola y directorio de ejecución temporales. El
 *   árbol del repositorio no se toca y las cargas de las pruebas mueren con el directorio.
 * · Sin privilegios: solo loopback, sin helper, sin operaciones de red.
 */

const REPO = path.resolve(import.meta.dirname, '../../..');
/**
 * Intérprete con el que se arranca la API real de las pruebas de integración.
 *
 * Por defecto es el entorno del repositorio (`.venv/bin/python`, el que crea
 * `linux-launcher.sh`). `AIGATE_PYTHON` permite apuntar a otro intérprete ya preparado: el job
 * `frontend` del CI crea un venv en la raíz y lo pasa en la variable, para que la prueba no dependa
 * de una ruta implícita ni de que el entorno esté en el PATH.
 */
export const PYTHON = process.env.AIGATE_PYTHON ?? path.join(REPO, '.venv/bin/python');
const DEMO_STORE = path.join(REPO, 'var/demo/policy');
export const REPO_ROOT = REPO;

export interface ApiServer {
  /** URL base del proceso (`http://127.0.0.1:<puerto>`). */
  readonly base: string;
  /** Código de salida si el proceso terminó solo (para diagnosticar). */
  exitCode(): number | null;
  stop(): Promise<void>;
}

function freePort(): Promise<number> {
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  const server = net.createServer();
  server.unref();
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    server.close(() => resolve(port));
  });
  return promise;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Arranca la API real y espera a que conteste `GET /system/health`.
 *
 * `entry` permite arrancar la MISMA aplicación con un transporte del helper inyectado
 * (`e2e/support/double_api.py`): sin laboratorio autorizado, la verificación real no se puede
 * ejecutar, y un doble explícito es preferible a no ejercer la cadena. El escenario que lo usa lo
 * declara en su propio comentario.
 */
export async function startApi(entry?: string): Promise<ApiServer> {
  const port = await freePort();
  const stateDir = mkdtempSync(path.join(os.tmpdir(), 'aigate-t06-'));
  mkdirSync(path.join(stateDir, 'console'), { recursive: true });
  mkdirSync(path.join(stateDir, 'run'), { recursive: true });
  if (!existsSync(DEMO_STORE)) {
    throw new Error(
      `falta el almacén demo en ${DEMO_STORE}: ejecuta \`python scripts/seed_demo_state.py\` ` +
        '(fixture versionado) o `python scripts/demo_walkthrough.py prepare` (demo real con zeek)',
    );
  }
  cpSync(DEMO_STORE, path.join(stateDir, 'policy'), { recursive: true });

  const base = `http://127.0.0.1:${port}`;
  const args = entry === undefined ? ['-m', 'aigate.api'] : [entry];
  const child: ChildProcess = spawn(PYTHON, [...args, '--port', String(port)], {
    cwd: REPO,
    env: {
      ...process.env,
      // La API bajo prueba tiene que ser la de ESTE árbol: sin esto, un entorno con `aigate`
      // instalado desde otro checkout arrancaría código ajeno y la prueba mediría el árbol
      // equivocado (misma razón por la que los launchers exportan PYTHONPATH=src).
      PYTHONPATH: path.join(REPO, 'src'),
      AIGATE_POLICY_STORE: path.join(stateDir, 'policy'),
      AIGATE_CONSOLE_DIR: path.join(stateDir, 'console'),
      AIGATE_LAB_RUN_DIR: path.join(stateDir, 'run'),
      TZ: 'UTC',
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONUNBUFFERED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let log = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });

  const stop = async (): Promise<void> => {
    if (child.exitCode === null && child.pid !== undefined) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
      const deadline = Date.now() + 15_000;
      while (child.exitCode === null && Date.now() < deadline) await sleep(50);
      if (child.exitCode === null) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    }
    rmSync(stateDir, { recursive: true, force: true });
  };

  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`la API terminó con ${child.exitCode} al arrancar:\n${log}`);
    }
    try {
      const response = await fetch(`${base}/api/v1/system/health`, {
        signal: AbortSignal.timeout(2000),
      });
      if (response.ok) return { base, exitCode: () => child.exitCode, stop };
    } catch {
      /* aún arrancando */
    }
    await sleep(100);
  }
  await stop();
  throw new Error(`la API no contestó a tiempo:\n${log}`);
}

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

/** Bytes de un `Blob`/`File` de jsdom (que no implementa `Blob.arrayBuffer`). */
function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  const { promise, resolve, reject } = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
  const reader = new FileReader();
  reader.onload = () => {
    const result = reader.result;
    if (result instanceof ArrayBuffer) resolve(new Uint8Array(result));
    else reject(new Error('no se pudieron leer los bytes del fichero'));
  };
  reader.onerror = () => reject(reader.error ?? new Error('no se pudo leer el fichero'));
  reader.readAsArrayBuffer(blob);
  return promise;
}

/**
 * Cuerpo `multipart/form-data` construido a mano.
 *
 * jsdom implementa `FormData` en su propio reino y `undici` solo reconoce el objeto de Node: si se
 * le pasa el de jsdom, el servidor recibe un cuerpo que no puede interpretar (`validation_failed`).
 * El puente lo serializa aquí, con el mismo `boundary` que anuncia la cabecera, para que la carga
 * que se prueba sea la del contrato y no una aproximación.
 */
async function multipartOf(
  form: FormData,
): Promise<{ body: Uint8Array<ArrayBuffer>; contentType: string }> {
  const boundary = `----aigate${Math.random().toString(16).slice(2)}`;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const encoder = new TextEncoder();
  for (const [name, value] of form.entries()) {
    if (typeof value === 'string') {
      chunks.push(
        encoder.encode(
          `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        ),
      );
      continue;
    }
    const bytes = await bytesOf(value);
    chunks.push(
      encoder.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${value.name}"\r\nContent-Type: ${value.type || 'application/octet-stream'}\r\n\r\n`,
      ),
    );
    chunks.push(bytes);
    chunks.push(encoder.encode('\r\n'));
  }
  chunks.push(encoder.encode(`--${boundary}--\r\n`));
  const total = chunks.reduce((size, chunk) => size + chunk.length, 0);
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

export interface Bridge {
  /** Sustituye `fetch` en jsdom: reescribe la ruta relativa al servidor real y lleva la cookie. */
  readonly fetch: (input: unknown, init?: RequestInit) => Promise<Response>;
  /** Peticiones observadas, en orden (para afirmar qué se pidió y con qué cuerpo). */
  readonly calls: readonly Call[];
}

/**
 * Puente HTTP entre jsdom y el proceso real.
 *
 * Tres cosas que el navegador haría solo y aquí hay que hacer a mano:
 *
 * - resolver `/api/v1/...` contra el puerto del servidor;
 * - conservar la cookie de sesión que emite `GET /session` (undici no tiene tarro de cookies);
 * - mandar `Origin` en las mutaciones, que es lo que exige la puerta de admisión local junto con el
 *   testigo CSRF del cuerpo de la sesión.
 */
export function bridge(base: string): Bridge {
  const calls: Call[] = [];
  let cookie = '';
  // El `fetch` del proceso, capturado antes de que jsdom lo sustituya: si el puente llamara al
  // global, se llamaría a sí mismo.
  const nativeFetch = globalThis.fetch.bind(globalThis);

  const fetcher = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), base);
    const headers = new Headers(init?.headers);
    if (cookie !== '') headers.set('cookie', cookie);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method !== 'GET') headers.set('origin', base);
    let body = init?.body;
    if (body instanceof FormData) {
      const encoded = await multipartOf(body);
      headers.set('content-type', encoded.contentType);
      body = encoded.body;
    }
    calls.push({
      method,
      path: url.pathname,
      body: typeof body === 'string' ? JSON.parse(body) : body,
    });
    // `init.body` ya está codificado (cadena JSON o bytes del formulario): es `BodyInit` válido.
    const payload = body === undefined ? null : (body as BodyInit);
    const response = await nativeFetch(url, { ...init, body: payload, headers });
    const issued = response.headers.getSetCookie?.() ?? [];
    const session = issued.find((value) => value.startsWith('aigate_session='));
    if (session !== undefined) cookie = session.split(';')[0] ?? cookie;
    return response;
  };

  return { fetch: fetcher, calls };
}

/** Bytes de un fixture de eventos del repositorio, para subirlos como fichero real. */
export function fixtureBytes(name: string): Uint8Array<ArrayBuffer> {
  const bytes = readFileSync(path.join(REPO, 'fixtures/policy', name));
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}
