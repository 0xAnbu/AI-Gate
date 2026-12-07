/* Motor de tutoriales de la consola AIGate (E10).
 *
 * Se ejecuta en el documento de la consola (``st.html`` con ``unsafe_allow_javascript``) y
 * escribe su interfaz en el mismo documento, para poder resaltar elementos reales de
 * Streamlit. Nunca importa lógica de negocio: solo lee la configuración declarativa que publica
 * `aigate.dashboard.tour` y muestra u oculta nodos.
 *
 * Contrato con Python (`window.__aigateTourConfig`):
 *   {version, storageKey, views, targets, safeClicks, tours:[{id,level,title,section,summary,
 *    steps:[{id,title,body,note,target,position,view,interactive,await,prepare,cleanup,fallback}]}]}
 *
 * Reglas de seguridad que este archivo respeta:
 *   - Nunca pulsa botones salvo los declarados en `prepare`/`cleanup` y validados por Python
 *     contra `safeClicks` (abrir/cerrar desplegables y diálogos, nunca aplicar ni borrar nada).
 *   - No envía datos a ninguna parte: el progreso vive en localStorage del propio navegador.
 *   - No modifica el DOM de la aplicación más allá de `data-aigate-tour-target` (marca temporal
 *     para posicionar) y los nodos propios bajo `#aigate-tour-root`.
 */
(function () {
  "use strict";

  // `st.html(..., unsafe_allow_javascript=True)` ejecuta esto en el documento de la consola.
  // El fallback permite cargar el mismo runtime dentro de un iframe (pruebas aisladas).
  var win = window.parent !== window && window.parent.document ? window.parent : window;
  var doc = win.document;
  var cfg = window.__aigateTourConfig || win.__aigateTourConfig;
  if (!cfg || !doc) return;

  // Al cambiar de vista, Streamlit remonta el iframe: este contexto es nuevo y los
  // manejadores del anterior ya no existen. Se reconstruye la interfaz y se retoma el paso
  // que estaba activo, guardado en la ventana de la consola.
  var resume = win.__aigateTourState || null;

  var ROOT_ID = "aigate-tour-root";
  var LIVE_ID = "aigate-tour-live";
  var reduced =
    typeof win.matchMedia === "function" &&
    win.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var TOURS = {};
  for (var t = 0; t < cfg.tours.length; t++) TOURS[cfg.tours[t].id] = cfg.tours[t];
  var ORDER = cfg.tours.map(function (tour) {
    return tour.id;
  });

  // ---- progreso persistente ---------------------------------------------------------------
  var memory = { version: 1, tours: {} };
  function readStore() {
    try {
      var raw = win.localStorage.getItem(cfg.storageKey);
      if (!raw) return clone();
      var parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1 || typeof parsed.tours !== "object") return clone();
      return parsed;
    } catch (error) {
      return clone();
    }
  }
  function clone() {
    return JSON.parse(JSON.stringify(memory));
  }
  var store = readStore();
  function writeStore() {
    memory = store;
    try {
      win.localStorage.setItem(cfg.storageKey, JSON.stringify(store));
    } catch (error) {
      /* modo privado o almacenamiento lleno: el progreso sigue en memoria */
    }
  }
  function entry(tourId) {
    if (!store.tours[tourId]) {
      store.tours[tourId] = { status: "not_started", step: 0, offered: false, updated: null };
    }
    return store.tours[tourId];
  }
  function setState(tourId, status, step) {
    var item = entry(tourId);
    item.status = status;
    if (typeof step === "number") item.step = step;
    item.updated = new Date().toISOString();
    writeStore();
  }
  function isFresh(tourId) {
    var state = entry(tourId).status;
    return state === "not_started";
  }

  // ---- utilidades DOM ---------------------------------------------------------------------
  function el(tag, cls, text) {
    var node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function visible(node) {
    if (!node) return false;
    var box = node.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return false;
    var style = win.getComputedStyle(node);
    return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  }
  function resolve(targetKey) {
    if (!targetKey) return null;
    var stamped = doc.querySelector('[data-aigate-tour-target="' + targetKey + '"]');
    if (stamped && visible(stamped)) return stamped;
    var list = cfg.targets[targetKey] || [];
    for (var i = 0; i < list.length; i++) {
      var nodes = doc.querySelectorAll(list[i]);
      for (var j = 0; j < nodes.length; j++) {
        if (visible(nodes[j])) {
          nodes[j].setAttribute("data-aigate-tour-target", targetKey);
          return nodes[j];
        }
      }
    }
    return null;
  }
  function find(selector) {
    if (!selector) return null;
    var nodes = doc.querySelectorAll(selector);
    for (var i = 0; i < nodes.length; i++) if (visible(nodes[i])) return nodes[i];
    return null;
  }
  function clickSafe(selector) {
    if (cfg.safeClicks.indexOf(selector) === -1) return false;
    var node = find(selector) || doc.querySelector(selector);
    if (!node) return false;
    node.click();
    return true;
  }
  function currentView() {
    var here = win.location.pathname || "";
    var keys = Object.keys(cfg.views);
    for (var i = 0; i < keys.length; i++) {
      if (here.indexOf(cfg.views[keys[i]]) !== -1) return keys[i];
    }
    return cfg.defaultView;
  }
  function waitFor(check, timeout) {
    return new Promise(function (done) {
      var deadline = Date.now() + (timeout || 2500);
      (function poll() {
        var value = null;
        try {
          value = check();
        } catch (error) {
          value = null;
        }
        if (value) return done(value);
        if (Date.now() > deadline) return done(null);
        win.setTimeout(poll, 90);
      })();
    });
  }

  // ---- raíz e interfaz --------------------------------------------------------------------
  var root = doc.getElementById(ROOT_ID);
  if (root) root.parentNode.removeChild(root);
  root = el("div");
  root.id = ROOT_ID;
  doc.body.appendChild(root);

  var live = el("div");
  live.id = LIVE_ID;
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  live.style.cssText =
    "position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
  root.appendChild(live);

  var shades = [];
  for (var s = 0; s < 4; s++) {
    var shade = el("div", "tour-shade");
    root.appendChild(shade);
    shades.push(shade);
  }
  var ring = el("div", "tour-ring");
  ring.style.display = "none";
  root.appendChild(ring);

  var card = el("div", "tour-card");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  card.tabIndex = -1;
  card.style.display = "none";
  root.appendChild(card);

  var helpBtn = el("button", "tour-help", "?");
  helpBtn.type = "button";
  helpBtn.setAttribute("aria-label", "Ayuda y tutoriales");
  helpBtn.setAttribute("aria-haspopup", "menu");
  helpBtn.title = "Ayuda y tutoriales";
  root.appendChild(helpBtn);

  var menu = null;
  var dialog = null;
  var offer = null;
  var state = { tour: null, index: 0, target: null, awaiting: false, previousFocus: null };

  function announce(text) {
    live.textContent = text;
  }
  function remember() {
    win.__aigateTourState = state.tour ? { tour: state.tour, index: state.index } : null;
  }

  // ---- ofertas y centro de ayuda ----------------------------------------------------------
  function closeMenu() {
    if (menu) {
      menu.parentNode.removeChild(menu);
      menu = null;
      helpBtn.setAttribute("aria-expanded", "false");
    }
  }
  function openMenu() {
    closeMenu();
    menu = el("div", "tour-menu");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Tutoriales disponibles");
    helpBtn.setAttribute("aria-expanded", "true");

    var section = sectionTourFor(currentView());
    if (section) menuRow("Tutorial de esta sección", section.title, function () {
      closeMenu();
      start(section.id);
    });
    menuRow("Flujos de trabajo", "Tareas completas, de principio a fin", function () {
      closeMenu();
      openHelpCenter("workflows");
    });
    menuRow("Centro de ayuda", "Todos los tutoriales y su progreso", function () {
      closeMenu();
      openHelpCenter("all");
    });
    root.appendChild(menu);

    var buttons = menu.querySelectorAll("button");
    if (buttons.length) buttons[0].focus();
  }
  function menuRow(label, hint, action) {
    var button = el("button");
    button.type = "button";
    button.setAttribute("role", "menuitem");
    button.appendChild(el("span", null, label));
    if (hint) button.appendChild(el("small", null, hint));
    button.addEventListener("click", action);
    menu.appendChild(button);
  }
  function sectionTourFor(view) {
    for (var i = 0; i < cfg.tours.length; i++) {
      if (cfg.tours[i].level === 2 && cfg.tours[i].view === view) return cfg.tours[i];
    }
    return null;
  }
  function statusLabel(status) {
    return {
      not_started: "sin empezar",
      in_progress: "en curso",
      skipped: "omitido",
      completed: "completado",
    }[status] || status;
  }
  function statusPill(status) {
    return el("span", "tour-state tour-state-" + status, statusLabel(status));
  }

  function openHelpCenter(filter) {
    closeDialog();
    var backdrop = el("div", "tour-dialog-backdrop");
    var panel = el("div", "tour-dialog");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", "tour-help-title");
    backdrop.appendChild(panel);

    var head = el("div", "tour-dialog-head");
    var titles = {
      all: ["Centro de ayuda", "Tutoriales de la consola: puedes empezar, reanudar o repetir cualquiera."],
      workflows: ["Flujos de trabajo", "Tareas completas: algunas recorren más de una vista."],
    };
    var pair = titles[filter] || titles.all;
    var headText = el("div");
    var h2 = el("h2", null, pair[0]);
    h2.id = "tour-help-title";
    headText.appendChild(h2);
    headText.appendChild(el("p", null, pair[1]));
    head.appendChild(headText);
    var closeX = el("button", "tour-close", "×");
    closeX.type = "button";
    closeX.setAttribute("aria-label", "Cerrar el centro de ayuda");
    closeX.addEventListener("click", closeDialog);
    head.appendChild(closeX);
    panel.appendChild(head);

    var body = el("div", "tour-dialog-body");
    var groups = [
      [1, "Introducción general"],
      [2, "Tutoriales por sección"],
      [3, "Flujos de trabajo"],
    ];
    for (var g = 0; g < groups.length; g++) {
      if (filter === "workflows" && groups[g][0] !== 3) continue;
      var toursInGroup = cfg.tours.filter(function (tour) {
        return tour.level === groups[g][0];
      });
      if (!toursInGroup.length) continue;
      body.appendChild(el("div", "tour-group-label", groups[g][1]));
      for (var i = 0; i < toursInGroup.length; i++) body.appendChild(tourRow(toursInGroup[i]));
    }
    panel.appendChild(body);

    var foot = el("div", "tour-dialog-foot");
    var reset = el("button", "tour-linkbtn", "Reiniciar todo el progreso");
    reset.type = "button";
    var armed = false;
    reset.addEventListener("click", function () {
      if (!armed) {
        armed = true;
        reset.textContent = "¿Seguro? Pulsa otra vez para borrar el progreso";
        return;
      }
      store = clone();
      for (var i = 0; i < ORDER.length; i++) entry(ORDER[i]);
      writeStore();
      closeDialog();
      announce("Progreso de los tutoriales reiniciado.");
      maybeOffer();
    });
    foot.appendChild(reset);
    foot.appendChild(el("span", "tour-linkbtn", "El progreso se guarda en este navegador"));
    panel.appendChild(foot);

    backdrop.addEventListener("click", function (event) {
      if (event.target === backdrop) closeDialog();
    });
    root.appendChild(backdrop);
    dialog = backdrop;
    panel.tabIndex = -1;
    if (typeof panel.focus === "function") panel.focus();
    dialog.__panel = panel;
    trapFocus(dialog.__panel);
  }
  function tourRow(tour) {
    var item = entry(tour.id);
    var row = el("div", "tour-row");
    var main = el("div", "tour-row-main");
    var title = el("div", "tour-row-title");
    title.appendChild(el("span", null, tour.title));
    title.appendChild(statusPill(item.status));
    main.appendChild(title);
    var meta = tour.summary || tour.section || "";
    if (item.status === "in_progress") {
      meta += " · vas por el paso " + (item.step + 1) + " de " + tour.steps.length;
    }
    main.appendChild(el("small", null, meta));
    row.appendChild(main);

    var button = el("button", "tour-row-btn");
    button.type = "button";
    button.textContent =
      item.status === "completed" ? "Repetir" : item.status === "in_progress" ? "Reanudar" : "Empezar";
    button.addEventListener("click", function () {
      closeDialog();
      start(tour.id, item.status === "in_progress" ? item.step : 0);
    });
    row.appendChild(button);
    return row;
  }
  function closeDialog() {
    if (dialog) {
      dialog.parentNode.removeChild(dialog);
      dialog = null;
      releaseFocus();
    }
  }

  function maybeOffer() {
    if (state.tour || dialog) return;
    if (offer) return;
    var view = currentView();
    var intro = TOURS[cfg.introTour];
    if (intro && isFresh(intro.id) && !entry(intro.id).offered) {
      showOffer(
        "¿Primera vez en AIGate?",
        "Un recorrido de dos minutos por las vistas y las acciones principales. Puedes salir cuando quieras.",
        intro
      );
      return;
    }
    var section = sectionTourFor(view);
    if (section && isFresh(section.id) && !entry(section.id).offered) {
      var done = intro ? entry(intro.id).status : "completed";
      if (done === "completed" || done === "skipped") {
        showOffer(
          "Tutorial de " + section.title,
          "Te explico cada control de esta sección. Sin salir de aquí y sin tocar nada real.",
          section
        );
      }
    }
  }
  function showOffer(title, text, tour) {
    dismissOffer(true);
    offer = el("div", "tour-offer");
    offer.setAttribute("role", "dialog");
    offer.setAttribute("aria-label", title);
    offer.appendChild(el("h3", null, title));
    offer.appendChild(el("p", null, text));
    var actions = el("div", "tour-actions");
    var go = el("button", "tour-btn primary", "Empezar tutorial");
    go.type = "button";
    go.addEventListener("click", function () {
      dismissOffer(false);
      start(tour.id);
    });
    var later = el("button", "tour-btn ghost", "Ahora no");
    later.type = "button";
    later.addEventListener("click", function () {
      dismissOffer(false);
      setState(tour.id, "skipped", 0);
      announce("Tutorial descartado. Puedes abrirlo desde el botón de ayuda.");
    });
    actions.appendChild(go);
    actions.appendChild(later);
    offer.appendChild(actions);
    root.appendChild(offer);
    entry(tour.id).offered = true;
    writeStore();
  }
  function dismissOffer(markOffered) {
    if (!offer) return;
    offer.parentNode.removeChild(offer);
    offer = null;
    if (markOffered) writeStore();
  }

  // ---- foco accesible --------------------------------------------------------------------
  function trapFocus(container) {
    container.__trapKey = function (event) {
      if (event.key !== "Tab") return;
      var focusables = container.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (!focusables.length) return;
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (event.shiftKey && doc.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    container.addEventListener("keydown", container.__trapKey);
  }
  function releaseFocus() {
    if (state.previousFocus && typeof state.previousFocus.focus === "function") {
      try {
        state.previousFocus.focus();
      } catch (error) {
        /* el elemento ya no existe */
      }
    }
    state.previousFocus = null;
  }

  // ---- geometría --------------------------------------------------------------------------
  function place(target) {
    var pad = 10;
    var vw = win.innerWidth;
    var vh = win.innerHeight;
    var width = Math.min(384, vw - 24);
    card.style.width = width + "px";
    var box = target ? target.getBoundingClientRect() : null;
    if (!box || box.width < 2) {
      hideShades();
      ring.style.display = "none";
      card.classList.add("center");
      card.style.left = Math.round((vw - width) / 2) + "px";
      card.style.top = Math.round(vh * 0.28) + "px";
      return;
    }
    card.classList.remove("center");
    var x0 = Math.max(box.left - pad, 0);
    var y0 = Math.max(box.top - pad, 0);
    var x1 = Math.min(box.right + pad, vw);
    var y1 = Math.min(box.bottom + pad, vh);
    setShade(shades[0], 0, 0, vw, y0);
    setShade(shades[1], 0, y1, vw, Math.max(vh - y1, 0));
    setShade(shades[2], 0, y0, x0, Math.max(y1 - y0, 0));
    setShade(shades[3], x1, y0, Math.max(vw - x1, 0), Math.max(y1 - y0, 0));
    shades.forEach(function (node) {
      node.classList.add("on");
    });
    ring.style.display = "block";
    ring.style.left = x0 + "px";
    ring.style.top = y0 + "px";
    ring.style.width = Math.max(x1 - x0, 0) + "px";
    ring.style.height = Math.max(y1 - y0, 0) + "px";

    var height = card.offsetHeight || 200;
    var prefer = step().position || "auto";
    var spots = {
      right: [box.right + 16, box.top + box.height / 2 - height / 2],
      left: [box.left - width - 16, box.top + box.height / 2 - height / 2],
      bottom: [box.left + box.width / 2 - width / 2, box.bottom + 16],
      top: [box.left + box.width / 2 - width / 2, box.top - height - 16],
    };
    var order =
      prefer === "auto" ? ["right", "left", "bottom", "top"] : [prefer, "bottom", "top", "left", "right"];
    var chosen = null;
    for (var i = 0; i < order.length; i++) {
      var spot = spots[order[i]];
      if (!spot) continue;
      if (
        spot[0] >= 8 &&
        spot[0] + width <= vw - 8 &&
        spot[1] >= 8 &&
        spot[1] + height <= vh - 8
      ) {
        chosen = spot;
        break;
      }
    }
    if (!chosen) {
      chosen = [
        Math.min(Math.max(box.left, 8), Math.max(vw - width - 8, 8)),
        box.bottom + 16 + height > vh - 8 ? Math.max(box.top - height - 16, 8) : box.bottom + 16,
      ];
    }
    card.style.left = Math.round(chosen[0]) + "px";
    card.style.top = Math.round(chosen[1]) + "px";
  }
  function setShade(node, left, top, width, height) {
    node.style.left = Math.round(left) + "px";
    node.style.top = Math.round(top) + "px";
    node.style.width = Math.max(Math.round(width), 0) + "px";
    node.style.height = Math.max(Math.round(height), 0) + "px";
    node.style.display = width > 0 && height > 0 ? "block" : "none";
  }
  function hideShades() {
    shades.forEach(function (node) {
      node.classList.remove("on");
      node.style.display = "none";
    });
  }
  var layoutQueued = false;
  function relayout() {
    if (layoutQueued) return;
    layoutQueued = true;
    win.requestAnimationFrame(function () {
      layoutQueued = false;
      if (!state.tour) return;
      var target = state.target && doc.contains(state.target) ? state.target : null;
      if (!target && step() && step().target) {
        target = resolve(step().target);
        state.target = target;
      }
      place(target);
    });
  }

  // ---- máquina de estados -----------------------------------------------------------------
  function step() {
    return state.tour ? TOURS[state.tour].steps[state.index] : null;
  }
  function total() {
    return state.tour ? TOURS[state.tour].steps.length : 0;
  }
  function sectionName() {
    var current = step();
    return (current && current.section) || (state.tour && TOURS[state.tour].section) || "";
  }

  function start(tourId, from) {
    var tour = TOURS[tourId];
    if (!tour) return;
    dismissOffer(false);
    closeMenu();
    closeDialog();
    state.previousFocus = doc.activeElement;
    state.tour = tourId;
    state.index = Math.min(Math.max(from || 0, 0), tour.steps.length - 1);
    setState(tourId, "in_progress", state.index);
    remember();
    render();
  }

  function go(index) {
    if (!state.tour) return;
    if (index < 0) return;
    if (index >= total()) return finish();
    // Al abandonar un paso se ejecuta su limpieza: así un diálogo abierto por el tutorial se
    // cierra cuando el recorrido sigue y no queda nada abierto por su culpa.
    cleanupStep();
    state.index = index;
    setState(state.tour, "in_progress", index);
    remember();
    render();
  }
  function next() {
    if (!state.tour) return;
    go(state.index + 1);
  }
  function prev() {
    if (!state.tour) return;
    go(state.index - 1);
  }
  function skipSection() {
    if (!state.tour) return;
    var here = sectionName();
    for (var i = state.index + 1; i < total(); i++) {
      var candidate = TOURS[state.tour].steps[i];
      if ((candidate.section || TOURS[state.tour].section) !== here) return go(i);
    }
    finish();
  }
  function skipTour() {
    if (!state.tour) return;
    var id = state.tour;
    cleanupStep();
    teardown();
    setState(id, "skipped", 0);
    announce("Tutorial omitido. Puedes repetirlo desde el botón de ayuda.");
  }
  function finish() {
    if (!state.tour) return;
    var id = state.tour;
    cleanupStep();
    teardown();
    setState(id, "completed", 0);
    announce("Tutorial completado.");
  }
  function close() {
    if (!state.tour) return;
    var id = state.tour;
    cleanupStep();
    var keep = state.index;
    teardown();
    setState(id, "in_progress", keep);
    announce("Tutorial cerrado. Puedes reanudarlo desde el botón de ayuda.");
  }
  function teardown() {
    state.tour = null;
    card.style.visibility = "";
    win.__aigateTourState = null;
    state.target = null;
    state.awaiting = false;
    card.style.display = "none";
    hideShades();
    ring.style.display = "none";
    releaseFocus();
    maybeOffer();
  }
  function cleanupStep() {
    var current = step();
    if (!current || !current.cleanup) return;
    for (var i = 0; i < current.cleanup.length; i++) clickSafe(current.cleanup[i]);
  }

  function render() {
    var current = step();
    var tour = TOURS[state.tour];
    if (!current) return finish();
    closeMenu();
    card.style.display = "block";
    card.style.visibility = "hidden";  // se muestra cuando ya está colocada (sin saltos)
    card.innerHTML = "";

    var head = el("div", "tour-card-head");
    var eyebrow = el("div", "tour-eyebrow", sectionName());
    head.appendChild(eyebrow);
    var closeX = el("button", "tour-close", "×");
    closeX.type = "button";
    closeX.setAttribute("aria-label", "Cerrar el tutorial (Esc)");
    closeX.addEventListener("click", close);
    head.appendChild(closeX);
    card.appendChild(head);

    var titleId = "tour-step-title";
    var h = el("h3", "tour-title", current.title);
    h.id = titleId;
    card.appendChild(h);
    card.setAttribute("aria-labelledby", titleId);

    var bodyNode = el("div", "tour-body");
    bodyNode.innerHTML = current.body || "";
    card.appendChild(bodyNode);
    if (current.note) {
      var note = el("div", "tour-note");
      note.textContent = current.note;
      card.appendChild(note);
    }

    var progress = el("div", "tour-progress");
    var bar = el("div", "tour-progress-bar");
    var fill = el("i");
    var pct = Math.round(((state.index + 1) / total()) * 100);
    fill.style.width = pct + "%";
    bar.appendChild(fill);
    progress.appendChild(bar);
    var text = el("div", "tour-progress-text");
    text.appendChild(el("span", null, "Paso " + (state.index + 1) + " de " + total()));
    text.appendChild(el("span", null, tour.title + " · " + pct + " %"));
    progress.appendChild(text);
    card.appendChild(progress);

    var actions = el("div", "tour-actions");
    var back = el("button", "tour-btn ghost", "Anterior");
    back.type = "button";
    back.disabled = state.index === 0;
    back.addEventListener("click", prev);
    actions.appendChild(back);

    var forward = el("button", "tour-btn primary", state.index === total() - 1 ? "Finalizar" : "Siguiente");
    forward.type = "button";
    forward.addEventListener("click", next);
    actions.appendChild(forward);

    actions.appendChild(el("span", "tour-actions-spacer"));

    var skipSectionBtn = el("button", "tour-linkbtn", "Saltar sección");
    skipSectionBtn.type = "button";
    skipSectionBtn.addEventListener("click", skipSection);
    actions.appendChild(skipSectionBtn);

    var skipAll = el("button", "tour-linkbtn", "Omitir tutorial");
    skipAll.type = "button";
    skipAll.addEventListener("click", skipTour);
    actions.appendChild(skipAll);
    card.appendChild(actions);

    announce("Paso " + (state.index + 1) + " de " + total() + ": " + current.title);
    card.classList.add("enter");
    if (!reduced) win.setTimeout(function () {
      card.classList.remove("enter");
    }, 20);
    else card.classList.remove("enter");

    prepareAndPlace(current);
    // Intento síncrono: deja el foco en la tarjeta en el mismo turno en que se pinta el paso.
    try {
      card.focus({ preventScroll: true });
    } catch (error) {
      card.focus();
    }
    // Y se reintenta: al reescribir `card.innerHTML` y al remontarse el iframe del motor, el
    // navegador devuelve el foco al documento y hay que recuperarlo.
    [40, 180, 420, 800, 1200].forEach(function (delay) {
      win.setTimeout(function () {
        if (card.contains(doc.activeElement)) return;
        // Nunca se roba el foco a un diálogo **visible** de Streamlit. Un modal ya cerrado
        // deja el nodo oculto en el DOM y no debe impedir que el foco entre en la tarjeta.
        var modal = doc.querySelector("[data-testid='stDialog'], section[role='dialog']");
        if (modal && modal.getBoundingClientRect().width > 0) return;
        try {
          card.focus({ preventScroll: true });
        } catch (error) {
          card.focus();
        }
      }, delay);
    });
    trapFocus(card);
  }

  function ensureView(view, done) {
    if (!view || currentView() === view) return done();
    var link = doc.querySelector("[class*='st-key-nav-idle-" + view + "'] a");
    if (!link) return done();
    link.click();
    waitFor(function () {
      return currentView() === view;
    }, 15000).then(function () {
      win.setTimeout(done, 600);
    });
  }

  function ensureTab(index, done) {
    if (typeof index !== "number") return done();
    var tabs = function () {
      return doc.querySelectorAll("[data-testid='stTabs'] [role='tab']");
    };
    var selected = function () {
      var found = tabs();
      return found[index] && found[index].getAttribute("aria-selected") === "true";
    };
    // Las pestañas pueden no estar pintadas aún tras una navegación: se esperan.
    var attempt = 0;
    var trySwitch = function () {
      if (selected()) {
        win.setTimeout(done, 500);
        return;
      }
      var available = tabs();
      if (!available[index]) {
        // La barra de pestañas aún no existe (rerun en curso): se espera y se reintenta.
        if (attempt++ < 3) return win.setTimeout(trySwitch, 1200);
        return done();
      }
      available[index].click();
      waitFor(selected, 8000).then(function (ok) {
        if (ok) return win.setTimeout(done, 500);
        // Streamlit puede repintar la barra y descartar el clic: se reintenta una vez más.
        if (attempt++ < 3) return win.setTimeout(trySwitch, 900);
        relayout();
        done();
      });
    };
    waitFor(function () {
      return tabs().length > index;
    }, 8000).then(trySwitch);
  }

  function prepareAndPlace(current) {
    var run = function () {
      if (current.await) return awaitAction(current);
      var target = resolve(current.target);
      state.target = target;
      if (target) {
        target.scrollIntoView({ block: "center", inline: "nearest", behavior: reduced ? "auto" : "smooth" });
        win.setTimeout(function () {
          place(target);
        }, reduced ? 0 : 220);
        // Las franjas oscurecidas nunca cubren el objetivo: el elemento resaltado siempre es
        // usable (el tutorial no atrapa al usuario). `interactive` solo añade una pista.
        shades.forEach(function (node) {
          node.style.pointerEvents = "auto";
        });
        if (current.interactive) {
          var hint = el("div", "tour-note", "Puedes probarlo aquí mismo: el tutorial espera.");
          card.appendChild(hint);
        }
        place(target);
        card.style.visibility = "visible";
        return;
      }
      if (current.fallback === "skip") return next();
      place(null);
      card.style.visibility = "visible";
    };
    var prepared = function () {
      if (!current.prepare || !current.prepare.length) return run();
      var index = 0;
      (function stepPrepare() {
        if (index >= current.prepare.length) return run();
        clickSafe(current.prepare[index]);
        index += 1;
        win.setTimeout(stepPrepare, 260);
      })();
    };
    ensureView(current.view, function () {
      ensureTab(current.tab, prepared);
    });
  }

  function awaitAction(current) {
    var selector = current.await;
    state.awaiting = true;
    var target = resolve(current.target) || find(selector);
    place(target);
    announce("Esperando tu acción para continuar.");
    waitFor(function () {
      return find(selector);
    }, 120000).then(function (found) {
      if (!state.tour || state.tour !== current.__tour) return;
      state.awaiting = false;
      if (found) {
        current.__found = true;
        announce("Acción realizada. Continúa cuando quieras.");
        next();
      }
    });
    current.__tour = state.tour;
  }

  // ---- eventos globales -------------------------------------------------------------------
  helpBtn.addEventListener("click", function () {
    if (menu) closeMenu();
    else openMenu();
  });

  function onKeydown(event) {
      if (dialog) {
        if (event.key === "Escape") {
          event.preventDefault();
          closeDialog();
        }
        return;
      }
      if (!state.tour) {
        if (event.key === "Escape" && menu) closeMenu();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      // Flechas solo dentro de la tarjeta (foco en ella o en sus botones), nunca mientras el
      // usuario escribe en un campo de la aplicación.
      var inside =
        card.contains(event.target) ||
        card.contains(doc.activeElement) ||
        event.target === card ||
        doc.activeElement === card;
      var editing =
        event.target instanceof win.Element && event.target.closest("input, textarea, select");
      if (!inside || editing) return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        next();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        prev();
      }
  }

  doc.addEventListener("keydown", onKeydown, true);
  // El motor vive en un iframe: si el navegador le da el foco, las teclas llegan a su documento.
  document.addEventListener("keydown", onKeydown, true);

  doc.addEventListener(
    "click",
    function (event) {
      if (menu && !menu.contains(event.target) && event.target !== helpBtn) closeMenu();
    },
    true
  );

  win.addEventListener("resize", relayout);
  win.addEventListener("scroll", relayout, true);
  doc.addEventListener("click", function () {
    if (state.tour) win.setTimeout(relayout, 120);
  });

  // Los reruns de Streamlit reconstruyen la vista: se recoloca sin perder el tutorial.
  var observer = new win.MutationObserver(function () {
    if (!state.tour) return;
    if (!doc.getElementById(ROOT_ID)) {
      // Streamlit no borra nuestro nodo, pero si algo lo quitara, se restaura al recargar.
      return;
    }
    state.target = null;
    win.setTimeout(relayout, 180);
  });
  observer.observe(doc.body, { childList: true, subtree: true });

  // Los reruns de Streamlit (y los fragmentos con `run_every`) devuelven el foco al body. Si el
  // tutorial está activo y el usuario no lo movió a otro control, se recupera el foco en la
  // tarjeta para no dejar a un lector de pantalla sin contexto.
  var focusGuard = null;
  function keepFocus() {
    if (!state.tour || focusGuard) return;
    focusGuard = win.setTimeout(function () {
      focusGuard = null;
      if (!state.tour) return;
      var active = doc.activeElement;
      if (active && active !== doc.body && active !== doc.documentElement) return;
      var modal = doc.querySelector("[data-testid='stDialog'], section[role='dialog']");
      if (modal && modal.getBoundingClientRect().width > 0) return;
      try {
        card.focus({ preventScroll: true });
      } catch (error) {
        card.focus();
      }
    }, 260);
  }
  new win.MutationObserver(function () {
    if (state.tour) keepFocus();
  }).observe(doc.body, { childList: true, subtree: true });

  var api = {
    alive: true,
    version: cfg.version,
    start: start,
    next: next,
    prev: prev,
    close: close,
    finish: finish,
    skipSection: skipSection,
    skipTour: skipTour,
    help: openHelpCenter,
    reset: function () {
      store = clone();
      writeStore();
    },
    status: function () {
      var out = {};
      ORDER.forEach(function (id) {
        out[id] = entry(id).status;
      });
      return out;
    },
    current: function () {
      return state.tour ? { tour: state.tour, index: state.index, step: step() && step().id } : null;
    },
    refresh: function (nextCfg) {
      if (nextCfg) {
        cfg = nextCfg;
        win.__aigateTourConfig = cfg;
        TOURS = {};
        nextCfg.tours.forEach(function (tour) {
          TOURS[tour.id] = tour;
        });
      }
      relayout();
    },
  };
  win.__aigateTour = api;
  // La configuración vive en el iframe; se publica también en la página para depuración y
  // para las comprobaciones automatizadas (es información estática, sin datos del operador).
  win.__aigateTourConfig = cfg;

  if (resume && TOURS[resume.tour]) {
    // Reanudación tras navegar: mismo paso, manejadores nuevos.
    state.tour = resume.tour;
    state.index = Math.min(resume.index, TOURS[resume.tour].steps.length - 1);
    render();
  } else {
    win.setTimeout(maybeOffer, 700);
  }
  relayout();
})();
