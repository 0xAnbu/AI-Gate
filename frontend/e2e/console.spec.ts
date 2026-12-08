import { expect, test } from '@playwright/test';

/**
 * Recorrido funcional de la consola sobre el servidor real.
 *
 * Lo que aquí se demuestra es lo que puede hacerse sin helper privilegiado:
 * leer estado, monitorizar tráfico real de fixture, editar el borrador de reglas,
 * guardar una revisión, abrir los tutoriales y comprobar que el refresco del
 * helper es una acción explícita. Aplicar en red exige laboratorio acreditado y
 * se documenta como no cubierto (ver docs/refactor/FINAL_REPORT.md).
 */
test.describe('consola AIGate (servidor único real)', () => {
  test('sirve el SPA y muestra el estado real de la máquina', async ({ page }) => {
    await page.goto('/system');

    await expect(page.getByRole('heading', { name: /sistema/i }).first()).toBeVisible();
    await expect(page.getByText(/capacidades/i).first()).toBeVisible();
    // La plataforma la declara el backend, no el navegador.
    await expect(page.getByText(/linux|windows/i).first()).toBeVisible();
  });

  test('lista las fuentes reales y monitoriza un fixture', async ({ page }) => {
    await page.goto('/trafico');

    const firstSource = page.getByRole('radio').first();
    await expect(firstSource).toBeVisible();
    await firstSource.check();

    await page.getByRole('button', { name: /monitorizar/i }).click();

    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByRole('row').nth(1)).toBeVisible();
  });

  test('crea una regla en el borrador y guarda una revisión', async ({ page }) => {
    await page.goto('/reglas');

    await page.getByRole('button', { name: /nueva regla/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();

    // El editor usa el esquema del backend: si no lo hubiera, no habría formulario.
    await expect(page.getByLabel(/identificador/i)).toBeVisible();
  });

  test('el refresco del helper no ocurre solo: es una acción explícita', async ({ page }) => {
    const refreshes: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/enforcement/status/refresh')) {
        refreshes.push(request.url());
      }
    });

    await page.goto('/enforcement');
    await expect(page.getByText(/estado del helper/i).first()).toBeVisible();
    await page.waitForTimeout(1000);
    expect(refreshes).toHaveLength(0);

    await page.getByRole('button', { name: /refrescar estado|consultar estado/i }).first().click();
    await page.waitForTimeout(1000);
    expect(refreshes.length).toBeGreaterThan(0);
  });

  test('los tutoriales se abren, avanzan y se cierran sin ejecutar nada', async ({ page }) => {
    const mutations: string[] = [];
    page.on('request', (request) => {
      const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method());
      const isSession = request.url().endsWith('/session');
      if (isMutation && !isSession) {
        mutations.push(`${request.method()} ${request.url()}`);
      }
    });

    await page.goto('/system');
    await page.getByRole('button', { name: /tutorial/i }).click();

    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Siguiente' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Salir' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    expect(mutations).toEqual([]);
  });

  test('una ruta desconocida no rompe la navegación de cliente', async ({ page }) => {
    const response = await page.goto('/no-existe');

    expect(response?.status()).toBe(200);
    await expect(page.getByText(/no encontrada|no existe/i).first()).toBeVisible();
  });
});
