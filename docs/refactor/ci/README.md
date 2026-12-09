# CI — workflow completo pendiente de publicar (bloqueo de credencial)

`docs/refactor/ci/tests.yml.pending` es el workflow **completo** de la rama de trabajo
(`.github/workflows/tests.yml`) con todos los jobs del producto:

- `python` (ubuntu-latest y windows-latest): `ruff check`, `ruff format --check`, `pytest` completo, `pip check`,
  launcher Linux real sin Node + salud, launcher Windows `-WhatIf`.
- `frontend`: `npm ci`, lint, format:check, typecheck, tests, `check:api` (deriva de contrato), `build`, `check:bundle`.
- `architecture`: fronteras, ciclos y dependencias prohibidas.
- `coverage`: mapa de cobertura de las pruebas originales (falla si falta un módulo).
- `e2e`: instalación de navegador, build, arranque del servidor único, salud y arnés de navegador (artefactos 3 días).

## Por qué está pendiente y no aplicado

El token disponible (`/home/kali/Development/Firewall/git-token`) es un *personal access token* **sin el scope
`workflow`**. GitHub rechaza cualquier push que cree o modifique ficheros bajo `.github/workflows/**`:

```
! [remote rejected] ... (refusing to allow a Personal Access Token to create or update workflow
`.github/workflows/tests.yml` without `workflow` scope)
```

Por eso la rama publicada (`refactor/react-controlled-migration-pr`) mantiene el workflow **anterior** en
`.github/workflows/tests.yml` y este fichero queda aquí para aplicarlo cuando haya un token con `workflow`.

## Cómo aplicarlo (una vez, con permiso de workflow)

```bash
cp docs/refactor/ci/tests.yml.pending .github/workflows/tests.yml
git add .github/workflows/tests.yml && git commit -m 'ci: workflow completo del producto'
git push origin HEAD
```

Después, el run del SHA resultante debe quedar verde en `python`, `frontend`, `architecture`, `coverage` y `e2e`
en ambas plataformas. Hasta entonces, el CI publicado sólo acredita lo que ya ejecutaba el workflow anterior
(lint Python, pytest, `pip check` y los launchers) en ubuntu-latest y windows-latest, verde en el SHA de entrega.

Los jobs nuevos se ejecutaron localmente con los mismos comandos y salen verdes en el SHA de entrega
(`.aigate-evidence/T15/`); eso **no** sustituye la acreditación de CI y así queda declarado en `DEFERRED.md`.
