/**
 * Arranque del stack real para el arnés visual, con las condiciones fijas del protocolo T00.
 *
 * La consola se sirve **compilada** desde `<repo>/frontend/dist`, que es lo único que la API
 * publica (`src/aigate/api/__main__.py`: `frontend_dist=ROOT/"frontend"/"dist"`), igual que en
 * producción (frontend y API en el mismo origen, cookie de sesión y `Origin` incluidos).
 * `AIGATE_CONSOLE_DIR`, `AIGATE_POLICY_STORE` y `AIGATE_LAB_RUN_DIR` son directorios de **estado**
 * (diario de la consola, revisiones, artefactos del laboratorio): no publican la interfaz.
 * El almacén de políticas es una copia del que usó el T00 (`var/demo/policy`), así que las
 * revisiones y el borrador son los mismos datos versionados: sin privilegios, sin red y sin tocar
 * el árbol del repositorio.
 */

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const PYTHON = path.join(ROOT, '.venv/bin/python');
export const DIST = path.join(ROOT, 'frontend/dist');
export const DEMO_STORE = path.join(ROOT, 'var/demo/policy');

export const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1024x768', width: 1024, height: 768 },
];

/**
 * Argumentos del navegador: los mismos del protocolo T00 (DPR 1, sRGB, sin GPU, scroll oculto,
 * sin rasterizado parcial y con un solo hilo de rasterizado), para que dos capturas del mismo
 * estado sean comparables y el ruido de pintado no se confunda con un cambio de diseño.
 */
export const BROWSER_ARGS = [
  '--force-device-scale-factor=1',
  '--force-color-profile=srgb',
  '--disable-gpu',
  '--hide-scrollbars',
  '--disable-lcd-text',
  '--font-render-hinting=none',
  '--disable-font-subpixel-positioning',
  '--disable-smooth-scrolling',
  '--disable-features=PaintHolding,Translate,BlinkGenPropertyTrees',
  '--num-raster-threads=1',
  '--disable-partial-raster',
  '--disable-checker-imaging',
  '--disable-threaded-animation',
  '--disable-threaded-scrolling',
];

export function log(message) {
  process.stderr.write(`[e2e] ${message}\n`);
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(1000);
    socket.on('connect', () => done(true));
    socket.on('timeout', () => done(false));
    socket.on('error', () => done(false));
  });
}

/** Huella del almacén copiado: dos capturas comparables reutilizan exactamente el mismo estado. */
function digestTree(root) {
  const hash = createHash('sha256');
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else {
        hash.update(path.relative(root, full));
        hash.update(readFileSync(full));
      }
    }
  };
  walk(root);
  return hash.digest('hex');
}

/** Compila el frontend si el artefacto no existe o es anterior a las fuentes. */
export function buildIfNeeded() {
  const indexHtml = path.join(DIST, 'index.html');
  const manifest = path.join(DIST, 'aigate-build.json');
  const newestSource = (() => {
    let newest = 0;
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === 'dist') continue;
        const full = path.join(dir, name);
        const stat = statSync(full);
        if (stat.isDirectory()) walk(full);
        else newest = Math.max(newest, stat.mtimeMs);
      }
    };
    walk(path.join(ROOT, 'frontend/src'));
    return newest;
  })();
  const builtAt = existsSync(indexHtml) ? statSync(indexHtml).mtimeMs : 0;
  if (existsSync(manifest) && builtAt >= newestSource) return false;
  log('compilando el frontend (artefacto ausente o anterior a las fuentes)');
  const result = spawnSync('npm', ['run', 'build'], {
    cwd: path.join(ROOT, 'frontend'),
    env: { ...process.env, PATH: `${process.env.PATH}` },
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`npm run build falló:\n${result.stdout}\n${result.stderr}`);
  }
  return true;
}

/**
 * Estado externo del arnés: copia del almacén de políticas y directorios de estado.
 *
 * El artefacto de la interfaz no se copia a ninguna parte: la API sirve siempre
 * `<repo>/frontend/dist` y su procedencia se verifica leyendo los bytes servidos.
 */
export function prepareState(stateDir) {
  if (!existsSync(DEMO_STORE)) {
    throw new Error(
      `falta el almacén demo en ${DEMO_STORE}: ejecuta \`python scripts/seed_demo_state.py\` ` +
        '(fixture versionado) o `python scripts/demo_walkthrough.py prepare` (demo real con zeek)',
    );
  }
  if (!existsSync(path.join(DIST, 'index.html'))) {
    throw new Error(`falta el artefacto compilado en ${DIST}`);
  }
  rmSync(stateDir, { recursive: true, force: true });
  mkdirSync(path.join(stateDir, 'console'), { recursive: true });
  mkdirSync(path.join(stateDir, 'run'), { recursive: true });
  cpSync(DEMO_STORE, path.join(stateDir, 'policy'), { recursive: true });
  return digestTree(path.join(stateDir, 'policy'));
}

export function startApi({ port, stateDir, entry = null }) {
  const out = openSync(path.join(stateDir, 'api.log'), 'w');
  const env = {
    ...process.env,
    // La API bajo prueba tiene que ser la de ESTE árbol: el venv puede tener `aigate` instalado
    // en modo editable desde otro checkout y entonces el servidor serviría otro `frontend/dist`
    // (y la comparación visual mediaría un artefacto ajeno al SHA que se está validando).
    PYTHONPATH: path.join(ROOT, 'src'),
    AIGATE_POLICY_STORE: path.join(stateDir, 'policy'),
    AIGATE_CONSOLE_DIR: path.join(stateDir, 'console'),
    AIGATE_LAB_RUN_DIR: path.join(stateDir, 'run'),
    TZ: 'UTC',
    LC_ALL: 'C.UTF-8',
    LANG: 'C.UTF-8',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONHASHSEED: '0',
  };
  const command = entry ?? ['-m', 'aigate.api'];
  return spawn(PYTHON, [...command, '--port', String(port)], {
    cwd: ROOT,
    env,
    detached: true,
    stdio: ['ignore', out, out],
  });
}

/**
 * Procedencia del artefacto que la API sirve, medida sobre los bytes servidos.
 *
 * No se anota lo que «debería» estar sirviéndose: se pide `/`, se leen los bytes de `index.html` y
 * de los recursos que ese HTML referencia, se calcula su `sha256`, y se compara con el fichero
 * homónimo en `<repo>/frontend/dist` y con el hash que declara `dist/aigate-build.json`. Si algo no
 * coincide, la captura no corresponde a este artefacto y el arnés lo dice.
 */
export async function servedProvenance(base) {
  const sha = (buffer) => createHash('sha256').update(buffer).digest('hex');
  const get = async (url) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`${url} respondió ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  };

  const indexBytes = await get(`${base}/`);
  const html = indexBytes.toString('utf8');
  const refs = [
    ...html.matchAll(/<script[^>]+src="([^"]+)"/g),
    ...html.matchAll(/<link[^>]+href="([^"]+\.css)"/g),
  ].map((match) => match[1]);

  const assets = [];
  for (const ref of [...new Set(refs)]) {
    const served = await get(`${base}${ref.startsWith('/') ? '' : '/'}${ref}`);
    const onDisk = path.join(DIST, ref.replace(/^\//, ''));
    assets.push({
      path: ref,
      bytes: served.length,
      sha256: sha(served),
      on_disk_matches: existsSync(onDisk) && sha(readFileSync(onDisk)) === sha(served),
    });
  }

  const manifestPath = path.join(DIST, 'aigate-build.json');
  const manifestBytes = readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const expected = manifest.files ?? {};
  for (const asset of assets) {
    const key = asset.path.replace(/^\//, '');
    asset.manifest_sha256 = expected[key] ?? null;
    asset.manifest_matches = expected[key] === asset.sha256;
  }
  const indexOnDisk = path.join(DIST, 'index.html');

  return {
    bundle_dir: DIST,
    api_base: base,
    index: {
      bytes: indexBytes.length,
      sha256: sha(indexBytes),
      on_disk_matches:
        existsSync(indexOnDisk) && sha(readFileSync(indexOnDisk)) === sha(indexBytes),
    },
    assets,
    build_manifest: {
      path: manifestPath,
      sha256: sha(manifestBytes),
      built_at: manifest.built_at ?? null,
      bundle_format: manifest.bundle_format ?? null,
      api_version: manifest.api_version ?? null,
    },
  };
}

/** Espera a que la API sirva la consola compilada (health `ok` y `/` en 200). */
export async function waitReady(port, child, stateDir, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `la API terminó con código ${child.exitCode}:\n${readFileSync(path.join(stateDir, 'api.log'), 'utf8')}`,
      );
    }
    try {
      const health = await fetch(`http://127.0.0.1:${port}/api/v1/system/health`, {
        signal: AbortSignal.timeout(2000),
      });
      if (health.ok) {
        const body = await health.json();
        if (body?.frontend?.state === 'ok') {
          const shell = await fetch(`http://127.0.0.1:${port}/`, {
            signal: AbortSignal.timeout(2000),
          });
          if (shell.ok) return body;
        }
      }
    } catch {
      /* aún arrancando */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('la API no sirvió la consola a tiempo');
}

export async function stopApi(child, port) {
  if (child && child.exitCode === null) {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && child.exitCode === null) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (child.exitCode === null) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  }
  if (await portOpen(port))
    throw new Error(`el puerto ${port} sigue escuchando tras cerrar la API`);
}
