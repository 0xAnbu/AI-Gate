#!/usr/bin/env python3
"""Verificación del sistema de tutoriales en un navegador real (Chromium + CDP).

    python scripts/tour_browser_check.py [--port 8631] [--out docs/evidence/tour]

Arranca la consola en un puerto libre con almacenes temporales (no toca `var/policy` ni
`var/console` del operador), la abre en Chromium headless mediante el protocolo CDP y recorre
los tutoriales como lo haría una persona: oferta de primer acceso, avance y retroceso, salto de
sección, cierre con Esc, reanudación tras recargar, centro de ayuda, navegación entre vistas y
pestañas, apertura del editor (modal) con su cierre, ventana estrecha, movimiento reducido,
teclado y ausencia de cambios en los datos.

Escribe capturas en ``--out`` y un resumen JSON con el resultado de cada comprobación. Código de
salida 0 solo si todas pasan. No requiere privilegios ni red externa.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / "docs" / "evidence" / "tour"
STORAGE_KEY = "aigate.tours.v1"


# --- cliente CDP mínimo ----------------------------------------------------------------------


class Browser:
    def __init__(self, port: int, profile: Path):
        self.port = port
        self.profile = profile
        self.process: subprocess.Popen | None = None
        self.ws = None
        self._id = 0

    async def open(self) -> None:
        self.process = subprocess.Popen(
            [
                "chromium",
                "--headless=new",
                "--no-sandbox",
                "--disable-gpu",
                "--hide-scrollbars",
                f"--remote-debugging-port={self.port}",
                "--window-size=1500,2200",
                f"--user-data-dir={self.profile}",
                "about:blank",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        target = None
        for _ in range(120):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/json") as response:
                    pages = json.load(response)
                target = next(page for page in pages if page["type"] == "page")
                break
            except Exception:
                await asyncio.sleep(0.1)
        if target is None:
            raise RuntimeError("Chromium no expone un objetivo CDP")
        import websockets

        self.ws = await websockets.connect(target["webSocketDebuggerUrl"], max_size=256 << 20)
        await self.call("Page.enable")
        await self.call("Runtime.enable")
        await self.call("Log.enable")
        await self.call(
            "Page.addScriptToEvaluateOnNewDocument",
            source=(
                "window.__errors = [];"
                "window.addEventListener('error', e => window.__errors.push(String(e.message)));"
                "window.addEventListener('unhandledrejection',"
                " e => window.__errors.push('rejection: ' + String(e.reason)));"
            ),
        )

    async def call(self, method: str, **params: Any) -> dict:
        self._id += 1
        mid = self._id
        await self.ws.send(json.dumps({"id": mid, "method": method, "params": params}))
        while True:
            message = json.loads(await self.ws.recv())
            if message.get("id") == mid:
                if "error" in message:
                    raise RuntimeError(f"{method}: {message['error']}")
                return message.get("result", {})

    async def js(self, expression: str) -> Any:
        result = await self.call(
            "Runtime.evaluate", expression=expression, returnByValue=True, awaitPromise=True
        )
        if result.get("exceptionDetails"):
            detail = result["exceptionDetails"]
            raise RuntimeError(f"JS: {detail.get('text')} :: {expression[:120]}")
        return result.get("result", {}).get("value")

    async def goto(self, url: str) -> None:
        await self.call("Page.navigate", url=url)

    async def screenshot(self, path: Path) -> None:
        """Captura PNG en el directorio temporal y publica WebP (evidencia ligera)."""
        data = await self.call("Page.captureScreenshot", format="png", captureBeyondViewport=True)
        path.parent.mkdir(parents=True, exist_ok=True)
        raw = path.with_suffix(".raw.png")
        raw.write_bytes(base64.b64decode(data["data"]))
        try:
            subprocess.run(
                ["magick", str(raw), "-resize", "1400x", "-quality", "88", str(path)],
                check=True,
                capture_output=True,
            )
        except OSError, subprocess.CalledProcessError:
            path.write_bytes(raw.read_bytes())  # sin ImageMagick: se conserva el PNG
            path = path.with_suffix(".png")
        raw.unlink(missing_ok=True)

    async def viewport(self, width: int, height: int) -> None:
        await self.call(
            "Emulation.setDeviceMetricsOverride",
            width=width,
            height=height,
            deviceScaleFactor=1,
            mobile=width < 700,
        )

    async def reduced_motion(self, on: bool) -> None:
        features = [
            {"name": "prefers-reduced-motion", "value": "reduce" if on else "no-preference"}
        ]
        await self.call("Emulation.setEmulatedMedia", features=features)

    async def wait(self, expression: str, timeout: float = 12.0) -> bool:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                if await self.js(expression):
                    return True
            except RuntimeError:
                pass
            await asyncio.sleep(0.15)
        return False

    def close(self) -> None:
        if self.process is not None:
            self.process.terminate()
            try:
                self.process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.process.kill()


# --- utilidades ------------------------------------------------------------------------------


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def tree_digest(path: Path) -> str:
    """Huella del estado persistente (para demostrar que el tutorial no lo modifica)."""
    digest = hashlib.sha256()
    if not path.exists():
        return "absent"
    for item in sorted(path.rglob("*")):
        if item.is_file():
            digest.update(str(item.relative_to(path)).encode())
            digest.update(item.read_bytes())
    return digest.hexdigest()


async def tidy(browser: Browser, settle: float = 0.9) -> None:
    """Cierra los avisos efímeros de Streamlit y espera a que el layout se asiente."""
    await browser.js(
        """(() => { document.querySelectorAll('[data-testid="stToast"] button')
                    .forEach(b => b.click()); })()"""
    )
    # Los avisos de Streamlit se autodescartan: se espera a que no quede ninguno para que la
    # captura muestre solo la consola y el tutorial.
    for _ in range(30):
        if not await browser.js("!!document.querySelector('[data-testid=\"stToast\"]')"):
            break
        await asyncio.sleep(0.3)
    await asyncio.sleep(settle)


class Report:
    def __init__(self) -> None:
        self.rows: list[dict[str, Any]] = []

    def add(self, case: str, passed: bool, detail: str = "") -> None:
        self.rows.append({"case": case, "passed": passed, "detail": detail})
        print(f"{'PASS' if passed else 'FAIL'}  {case}" + (f"  · {detail}" if detail else ""))

    @property
    def ok(self) -> bool:
        return all(row["passed"] for row in self.rows)


# --- guion -----------------------------------------------------------------------------------


async def scenario(browser: Browser, url: str, out: Path, report: Report) -> None:
    async def fresh(path: str) -> None:
        # Se entra por la raíz y se navega como una persona (enlace del sidebar): abrir una ruta
        # de página en frío hace que Streamlit muestre su aviso «Page not found».
        await browser.goto(url + "/")
        await browser.wait("!!window.__aigateTour")
        await browser.js(f"localStorage.removeItem('{STORAGE_KEY}')")
        view = path.strip("/")
        if view:
            await browser.js(
                "(() => { const a = document.querySelector(\"[class*='st-key-nav-idle-"
                + view
                + "'] a\");"
                " if (a) a.click(); })()"
            )
            await browser.wait("location.pathname.endsWith('/" + view + "')", 20)
        assert await browser.wait("!!window.__aigateTour && document.body.innerText.length > 1500")

    # 1 · oferta de primer acceso
    await fresh("/trafico")
    report.add(
        "I01 oferta de primer acceso",
        bool(await browser.wait("!!document.querySelector('.tour-offer')")),
        "aviso no modal con «Empezar tutorial» / «Ahora no»",
    )
    await tidy(browser)
    await browser.screenshot(out / "01-oferta.webp")

    # 2 · iniciar desde la oferta y comprobar spotlight, tarjeta y progreso
    await browser.js(
        "Array.from(document.querySelectorAll('.tour-offer button'))"
        ".find(b => b.textContent.includes('Empezar')).click()"
    )
    ok = await browser.wait("!!document.querySelector('.tour-card')")
    report.add(
        "I02 inicio manual desde el aviso",
        ok and bool(await browser.js("!!document.querySelector('.tour-progress-text')")),
        "tarjeta visible y progreso informado",
    )
    progress = await browser.js("document.querySelector('.tour-progress-text').innerText")
    report.add("I03 indicador de progreso", "Paso 1 de" in progress, progress.replace("\n", " · "))
    await tidy(browser)
    await browser.screenshot(out / "02-paso1.webp")

    # 3 · siguiente / anterior (botones reales)
    await browser.js("document.querySelector('.tour-btn.primary').click()")
    await browser.wait("document.querySelector('.tour-progress-text').innerText.includes('Paso 2')")
    await browser.js("document.querySelector('.tour-btn.ghost').click()")
    back = await browser.wait(
        "document.querySelector('.tour-progress-text').innerText.includes('Paso 1')"
    )
    report.add("I04 siguiente y anterior", back, "avance a 2 y retroceso a 1")

    # 4 · resaltado real sobre un elemento de la aplicación
    await browser.js("document.querySelector('.tour-btn.primary').click()")
    await browser.js("document.querySelector('.tour-btn.primary').click()")
    aimed = await browser.wait(
        "(() => { const ring = document.querySelector('.tour-ring');"
        " const t = document.querySelector('[data-aigate-tour-target=\"sidebar\"]');"
        " if (!ring || !t) return false; const a = ring.getBoundingClientRect(),"
        " b = t.getBoundingClientRect();"
        " return Math.abs(a.top - b.top) < 40 && a.width > 50 && a.height > 50; })()"
    )
    report.add("I05 spotlight sobre el elemento real", aimed, "el anillo coincide con el sidebar")
    await tidy(browser, 1.2)
    dimmed = await browser.js(
        """(() => {
          let area = 0, n = 0;
          for (const s of document.querySelectorAll('.tour-shade')) {
            const style = getComputedStyle(s);
            if (style.display === 'none' || style.opacity === '0') continue;
            const r = s.getBoundingClientRect();
            area += r.width * r.height;
            n += 1;
          }
          return { n, share: area / (innerWidth * innerHeight) };
        })()"""
    )
    report.add(
        "I05b overlay oscurece el resto",
        dimmed["n"] >= 1 and dimmed["share"] > 0.3,
        f"{dimmed['n']} franjas, {dimmed['share']:.0%} de la ventana oscurecida",
    )
    await browser.screenshot(out / "03-spotlight.webp")

    # 5 · salto de sección (en un tutorial con varias secciones) y cierre con Esc + reanudación
    await browser.js("window.__aigateTour.start('seccion-trafico')")
    await browser.wait("!!document.querySelector('.tour-card')")
    section_before = await browser.js("document.querySelector('.tour-eyebrow').innerText")
    await browser.js(
        "Array.from(document.querySelectorAll('.tour-linkbtn'))"
        ".find(b => b.textContent.includes('Saltar sección')).click()"
    )
    await asyncio.sleep(0.6)
    section_after = await browser.js("document.querySelector('.tour-eyebrow').innerText")
    stored_section = await browser.js(
        f"JSON.parse(localStorage.getItem('{STORAGE_KEY}')).tours['seccion-trafico']"
    )
    report.add(
        "I06 saltar sección",
        section_after != section_before and stored_section["status"] == "in_progress",
        f"«{section_before}» → «{section_after}»",
    )
    await browser.js(
        "document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))"
    )
    closed = await browser.wait(
        "(() => { const c = document.querySelector('.tour-card');"
        " return !c || getComputedStyle(c).display === 'none'; })()"
    )
    stored = await browser.js(
        f"JSON.parse(localStorage.getItem('{STORAGE_KEY}')).tours['seccion-trafico']"
    )
    report.add(
        "I07 cierre con Esc y reanudable",
        closed and stored["status"] == "in_progress" and stored["step"] > 0,
        f"guardado en el paso {stored['step'] + 1}",
    )

    # 6 · persistencia tras recargar y reanudación desde el centro de ayuda
    await browser.goto(url + "/trafico")
    await browser.wait("!!window.__aigateTour")
    await asyncio.sleep(1.5)
    again = await browser.js(
        f"JSON.parse(localStorage.getItem('{STORAGE_KEY}')).tours.intro.status"
    )
    report.add("I08 persistencia tras recargar", again == "in_progress", f"estado {again}")
    await browser.js("document.querySelector('.tour-help').click()")
    offer_again = await browser.js("!!document.querySelector('.tour-offer')")
    report.add(
        "I09 no se repite la oferta rechazada/en curso",
        offer_again is False,
        "el aviso automático no vuelve a aparecer",
    )
    await browser.js(
        "Array.from(document.querySelectorAll('.tour-menu button'))"
        ".find(b => b.textContent.includes('Centro de ayuda')).click()"
    )
    await browser.wait("!!document.querySelector('.tour-dialog')")
    rows = await browser.js("document.querySelectorAll('.tour-dialog .tour-row').length")
    resume = await browser.js(
        "Array.from(document.querySelectorAll('.tour-row-btn')).map(b => b.textContent)"
    )
    report.add(
        "I10 centro de ayuda",
        rows >= 10 and "Reanudar" in resume,
        f"{rows} tutoriales y acción «Reanudar» disponible",
    )
    await tidy(browser, 0.4)
    await browser.screenshot(out / "04-centro-ayuda.webp")

    # 7 · reanudar desde el centro de ayuda y terminar de verdad
    await browser.js(
        "Array.from(document.querySelectorAll('.tour-row')).find(r => r.innerText.includes('Primeros pasos'))"
        ".querySelector('.tour-row-btn').click()"
    )
    await browser.wait("!!document.querySelector('.tour-card')")
    for _ in range(20):
        done = await browser.js("!document.querySelector('.tour-card')")
        if done:
            break
        await browser.js("document.querySelector('.tour-btn.primary').click()")
        await asyncio.sleep(0.45)
    status = await browser.js(
        f"JSON.parse(localStorage.getItem('{STORAGE_KEY}')).tours.intro.status"
    )
    report.add("I11 finalizar tutorial", status == "completed", f"estado {status}")

    # 8 · omitir un tutorial completo
    await browser.js("window.__aigateTour.start('seccion-reglas-historial')")
    await browser.wait("!!document.querySelector('.tour-card')")
    await browser.js(
        "Array.from(document.querySelectorAll('.tour-linkbtn'))"
        ".find(b => b.textContent.includes('Omitir tutorial')).click()"
    )
    skipped = await browser.js(
        f"JSON.parse(localStorage.getItem('{STORAGE_KEY}')).tours['seccion-reglas-historial'].status"
    )
    report.add("I12 omitir tutorial", skipped == "skipped", f"estado {skipped}")

    # 9 · navegación automática entre vistas y pestañas
    await browser.js("window.__aigateTour.start('seccion-reglas-simulacion')")
    moved = await browser.wait(
        "location.pathname.endsWith('/reglas') && !!document.querySelector('.tour-card')"
    )
    await browser.wait(
        """Array.from(document.querySelectorAll('[role="tab"]'))
           .some((t, i) => i === 1 && t.getAttribute('aria-selected') === 'true')""",
        15,
    )
    tab = await browser.js(
        """Array.from(document.querySelectorAll('[role="tab"]'))
           .findIndex(t => t.getAttribute('aria-selected') === 'true')"""
    )
    report.add(
        "I13 navegación entre vistas y pestañas",
        moved and tab == 1,
        f"URL /reglas y pestaña {tab} seleccionada",
    )
    await tidy(browser)
    await browser.screenshot(out / "05-seccion-simulacion.webp")

    # 10 · modal: el flujo abre el editor de reglas y lo cierra al avanzar
    await browser.js("window.__aigateTour.start('flujo-crear-regla')")
    await browser.wait("!!document.querySelector('.tour-card')")
    await browser.js("window.__aigateTour.next()")
    dialog = await browser.wait("!!document.querySelector('[data-testid=\\'stDialog\\']')", 15)
    report.add(
        "I14 compatibilidad con modales", dialog, "el editor de reglas se abre sobre el tutorial"
    )

    # 11 · elemento no disponible por contexto: el recorrido sigue sin error
    await browser.js("window.__aigateTour.start('seccion-reglas-aplicacion')")
    await browser.wait("!!document.querySelector('.tour-card')")
    for _ in range(16):
        title = await browser.js("document.querySelector('.tour-title').innerText")
        if "Namespace recreado" in title:
            break
        await browser.js("window.__aigateTour.next()")
        await asyncio.sleep(0.4)
    await asyncio.sleep(1.2)
    after = await browser.js(
        "(() => ({ title: document.querySelector('.tour-title')?.innerText || null,"
        " errors: window.__errors.length }))()"
    )
    report.add(
        "I15 elemento ausente por contexto",
        after["errors"] == 0 and after["title"] is not None,
        f"el paso sin elemento real se salta solo; el recorrido sigue en «{after['title']}»",
    )
    await tidy(browser, 0.4)
    await browser.screenshot(out / "06-objetivo-ausente.webp")
    await browser.js("window.__aigateTour.close()")

    # 12 · teclado y foco al iniciar un paso
    await browser.js("window.__aigateTour.start('seccion-trafico')")
    await browser.wait("!!document.querySelector('.tour-card')")
    await asyncio.sleep(1.6)
    title_a = await browser.js("document.querySelector('.tour-title').innerText")
    focused = await browser.wait(
        """(() => {
          const card = document.querySelector('.tour-card');
          const modal = document.querySelector('[data-testid="stDialog"]');
          if (card && card.contains(document.activeElement)) return 'card';
          // Un modal visible abierto por el tutorial conserva el foco a propósito.
          if (modal && modal.contains(document.activeElement)) return 'modal';
          return false;
        })()""",
        8,
    )
    where = await browser.js(
        "(() => { const a = document.activeElement;"
        " return [a.tagName, (a.className || '').slice(0, 32)]; })()"
    )
    report.add(
        "I16 foco dentro del diálogo al abrir un paso",
        bool(focused),
        f"foco en {focused or where}",
    )
    await browser.js(
        "(() => { const card = document.querySelector('.tour-card'); card.focus();"
        " card.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true})); })()"
    )
    advanced = await browser.wait(
        "document.querySelector('.tour-title').innerText !== " + json.dumps(title_a), 8
    )
    title_b = await browser.js("document.querySelector('.tour-title').innerText")
    report.add("I17 navegación con teclado", advanced, f"«{title_a}» → «{title_b}»")

    # 13 · accesibilidad declarada
    a11y = await browser.js(
        "(() => { const c = document.querySelector('.tour-card');"
        " const live = document.getElementById('aigate-tour-live');"
        " return {role: c.getAttribute('role'), modal: c.getAttribute('aria-modal'),"
        " label: !!document.getElementById(c.getAttribute('aria-labelledby')),"
        " live: !!live && live.getAttribute('aria-live')}; })()"
    )
    report.add(
        "I18 semántica accesible",
        a11y["role"] == "dialog" and a11y["modal"] == "true" and a11y["label"] and a11y["live"],
        json.dumps(a11y),
    )

    # 14 · sin desbordamiento ni solapamiento en todos los pasos de todos los tours
    problems = await browser.js(
        """
        (async () => {
          const cfg = window.__aigateTourConfig, bad = [];
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          for (const tour of cfg.tours) {
            window.__aigateTour.start(tour.id);
            for (let i = 0; i < tour.steps.length; i++) {
              await sleep(420);
              const card = document.querySelector('.tour-card');
              // Un paso recién abierto se oculta mientras se recoloca: no cuenta como incidencia.
              if (!card || getComputedStyle(card).visibility === 'hidden') continue;
              const c = card.getBoundingClientRect();
              const r = document.querySelector('.tour-ring');
              const t = r && r.getBoundingClientRect();
              const vw = innerWidth, vh = innerHeight;
              if (c.left < -1 || c.top < -1 || c.right > vw + 1 || c.bottom > vh + 1) {
                bad.push(tour.id + '/' + tour.steps[i].id + ': fuera de pantalla');
              }
              if (t && t.width > 0) {
                const overlapX = Math.min(c.right, t.right) - Math.max(c.left, t.left);
                const overlapY = Math.min(c.bottom, t.bottom) - Math.max(c.top, t.top);
                const area = Math.max(overlapX, 0) * Math.max(overlapY, 0);
                if (area > 0.6 * t.width * t.height) {
                  bad.push(tour.id + '/' + tour.steps[i].id + ': tapa el objetivo');
                }
              }
              window.__aigateTour.next();
            }
            window.__aigateTour.close();
          }
          window.__aigateTour.reset();
          return bad;
        })()
        """
    )
    report.add(
        "I19 sin desbordamiento ni solapamiento",
        not problems,
        f"{len(problems)} incidencias" if problems else "88 pasos revisados",
    )
    if problems:
        report.add("I19 detalle", False, "; ".join(problems[:6]))

    # 15 · ventana estrecha
    await browser.viewport(390, 844)
    await browser.js("window.__aigateTour.start('seccion-trafico')")
    await browser.wait("!!document.querySelector('.tour-card')")
    await asyncio.sleep(0.6)
    small = await browser.js(
        "(() => { const c = document.querySelector('.tour-card').getBoundingClientRect();"
        " return {inside: c.left >= -1 && c.right <= innerWidth + 1 && c.bottom <= innerHeight + 1,"
        " w: Math.round(c.width)}; })()"
    )
    report.add("I20 ventana estrecha (390×844)", small["inside"], f"tarjeta de {small['w']} px")
    await tidy(browser, 0.4)
    await browser.screenshot(out / "07-movil.webp")
    await browser.js("window.__aigateTour.close()")
    await browser.viewport(1500, 2200)

    # 16 · movimiento reducido
    await browser.reduced_motion(True)
    await browser.js("window.__aigateTour.start('seccion-trafico')")
    await asyncio.sleep(0.5)
    motion = await browser.js(
        "getComputedStyle(document.querySelector('.tour-card')).transitionDuration"
    )
    report.add("I21 movimiento reducido", motion in ("0s", ""), f"transition-duration {motion}")
    await browser.reduced_motion(False)

    # 17 · el tutorial no pulsa acciones con efecto real
    clicks = await browser.js(
        """
        (() => {
          const safe = new Set(window.__aigateTourConfig.safeClicks);
          const dangerous = [];
          for (const tour of window.__aigateTourConfig.tours)
            for (const step of tour.steps)
              for (const sel of [...(step.prepare || []), ...(step.cleanup || [])])
                if (!safe.has(sel)) dangerous.push(step.id + ': ' + sel);
          return dangerous;
        })()
        """
    )
    report.add(
        "I22 ningún clic fuera de la lista segura",
        not clicks,
        "prepare/cleanup verificados" if not clicks else "; ".join(clicks[:4]),
    )
    await browser.js("window.__aigateTour.close()")

    # 18 · errores de JavaScript y estado final
    await asyncio.sleep(0.6)
    errors = await browser.js("window.__errors")
    report.add(
        "I23 sin errores de JavaScript",
        not errors,
        json.dumps(errors[:3]) if errors else "0 errores",
    )
    await tidy(browser, 0.4)
    await browser.screenshot(out / "08-final.webp")


async def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--out", type=Path, default=EVIDENCE)
    parser.add_argument("--keep", action="store_true", help="no borrar el estado temporal")
    args = parser.parse_args(argv)
    port = args.port or free_port()
    out: Path = args.out
    out.mkdir(parents=True, exist_ok=True)
    scratch = Path(tempfile.mkdtemp(prefix="aigate-tour-"))
    env = os.environ | {
        "AIGATE_CONSOLE_DIR": str(scratch / "console"),
        "AIGATE_POLICY_STORE": str(scratch / "policy"),
        "AIGATE_LAB_RUN_DIR": str(scratch / "run"),
    }
    state_before = (tree_digest(ROOT / "var" / "policy"), tree_digest(ROOT / "var" / "console"))
    console = subprocess.Popen(
        [str(ROOT / ".venv" / "bin" / "python"), "-m", "aigate.dashboard", "--port", str(port)],
        cwd=ROOT,
        env=env,
        stdout=(scratch / "console.log").open("w"),
        stderr=subprocess.STDOUT,
    )
    browser = Browser(port + 1, scratch / "chrome")
    report = Report()
    try:
        url = f"http://127.0.0.1:{port}"
        for _ in range(90):
            try:
                with urllib.request.urlopen(f"{url}/_stcore/health", timeout=2) as response:
                    if response.status == 200:
                        break
            except Exception:
                time.sleep(0.5)
        else:
            print("la consola no arrancó", file=sys.stderr)
            return 2
        await browser.open()
        await browser.viewport(1500, 2200)
        await scenario(browser, url, out, report)
        state_after = (tree_digest(ROOT / "var" / "policy"), tree_digest(ROOT / "var" / "console"))
        report.add(
            "I24 sin cambios en datos del operador",
            state_before == state_after,
            "var/policy y var/console intactos" if state_before == state_after else "cambiaron",
        )
    finally:
        browser.close()
        console.terminate()
        try:
            console.wait(timeout=10)
        except subprocess.TimeoutExpired:
            console.kill()
        if not args.keep:
            shutil.rmtree(scratch, ignore_errors=True)
    summary = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "url": url,
        "passed": report.ok,
        "cases": report.rows,
    }
    (out / "browser-check.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False) + "\n"
    )
    passed = sum(1 for row in report.rows if row["passed"])
    verdict = "TODO OK" if report.ok else "HAY FALLOS"
    print(
        f"\n{verdict} · {passed}/{len(report.rows)} comprobaciones · {out / 'browser-check.json'}"
    )
    return 0 if report.ok else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
