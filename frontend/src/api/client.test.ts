import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiRequest, setApiBaseUrl } from './client';
import { ApiError } from './errors';
import { resetSession } from './session';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  setApiBaseUrl('/api/v1');
  resetSession();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSession();
});

describe('apiRequest', () => {
  it('lee un GET con cookies y sin cabecera CSRF', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'ok' }));
    const data = await apiRequest<{ status: string }>('/system/health');
    expect(data).toEqual({ status: 'ok' });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/system/health');
    expect(init.credentials).toBe('include');
    expect(init.headers).toEqual({ accept: 'application/json' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('adjunta la cabecera CSRF y el cuerpo JSON en una mutación', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          session_cookie: 'aigate_session',
          csrf_token: 'token-1',
          csrf_header: 'x-aigate-csrf',
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ id: 'rev-1' }, 201));

    const created = await apiRequest<{ id: string }>('/rules', {
      method: 'POST',
      body: { name: 'bloqueo de prueba' },
    });

    expect(created).toEqual({ id: 'rev-1' });
    const [sessionUrl] = fetchMock.mock.calls[0] as [string];
    expect(sessionUrl).toBe('/api/v1/session');

    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/v1/rules');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ name: 'bloqueo de prueba' }));
    expect(init.headers).toMatchObject({
      'content-type': 'application/json',
      'x-aigate-csrf': 'token-1',
    });
  });

  it('expone el código estable y los campos del error del contrato', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: 'validation_failed',
            message: 'La petición no cumple el contrato.',
            fields: { port: 'valor fuera de rango', proto: 'no admitido' },
          },
        },
        422,
      ),
    );

    const failure = await apiRequest('/system/health').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    const error = failure as ApiError;
    expect(error.code).toBe('validation_failed');
    expect(error.message).toBe('La petición no cumple el contrato.');
    expect(error.status).toBe(422);
    expect(error.fields).toEqual({ port: 'valor fuera de rango', proto: 'no admitido' });
    expect(error.hasFields()).toBe(true);
  });

  it('renueva la sesión una sola vez cuando el backend rechaza el token', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          session_cookie: 'aigate_session',
          csrf_token: 'viejo',
          csrf_header: 'x-aigate-csrf',
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: 'csrf_invalid', message: 'Falta la sesión local o su token.' } },
          403,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          session_cookie: 'aigate_session',
          csrf_token: 'nuevo',
          csrf_header: 'x-aigate-csrf',
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    const result = await apiRequest<{ ok: boolean }>('/rules', { method: 'POST', body: {} });
    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    const [, originalInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(originalInit.headers).toMatchObject({ 'x-aigate-csrf': 'viejo' });
    const [, retriedInit] = fetchMock.mock.calls[3] as [string, RequestInit];
    expect(retriedInit.headers).toMatchObject({ 'x-aigate-csrf': 'nuevo' });
  });

  it('traduce un fallo de red a un código estable', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const failure = await apiRequest('/system/health').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).code).toBe('network_error');
  });

  it('no acepta un cuerpo que no es JSON', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>502</html>', { status: 502 }));
    const failure = await apiRequest('/system/health').catch((error: unknown) => error);
    expect((failure as ApiError).code).toBe('invalid_response');
  });

  it('una respuesta sin cuerpo devuelve undefined', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          session_cookie: 'aigate_session',
          csrf_token: 'token',
          csrf_header: 'x-aigate-csrf',
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(apiRequest('/rules/1', { method: 'DELETE' })).resolves.toBeUndefined();
  });
});

describe('apiRequest con multipart', () => {
  it('envía FormData tal cual y deja que el navegador fije el tipo', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          session_cookie: 'aigate_session',
          csrf_token: 'token-1',
          csrf_header: 'x-aigate-csrf',
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ id: 'upload:abc.json' }, 201));
    const form = new FormData();
    form.append('file', new Blob(['[]'], { type: 'application/json' }), 'events.json');

    await apiRequest('/sources/upload', { method: 'POST', body: form });

    const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(init.body).toBe(form);
    expect(init.headers).not.toHaveProperty('content-type');
  });

  it('sigue serializando JSON cuando el cuerpo no es FormData', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          session_cookie: 'aigate_session',
          csrf_token: 'token-1',
          csrf_header: 'x-aigate-csrf',
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    await apiRequest('/simulation', { method: 'POST', body: { base: 'head' } });

    const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(init.body).toBe('{"base":"head"}');
  });
});
