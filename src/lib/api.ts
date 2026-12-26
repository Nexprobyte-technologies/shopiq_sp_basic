export class ApiError extends Error {
  status: number;
  code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type UnauthorizedHandler = (error: ApiError) => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
    });
  } catch (err) {
    console.warn('[api] network request failed', {
      method: options.method ?? 'GET',
      path: url.split('?')[0],
      authenticated: Boolean(token),
    });
    throw err;
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = typeof data?.code === 'string' ? data.code : null;
    const message =
      typeof data?.error === 'string'
        ? data.error
        : `Request failed (${response.status})`;

    if (response.status === 401) {
      console.warn('[api] authentication failed', {
        method: options.method ?? 'GET',
        path: url.split('?')[0],
        status: response.status,
        code,
        authenticated: Boolean(token),
      });
      const error = new ApiError(message, response.status, code);
      // Only react to expired/invalid sessions on requests that carried a token;
      // failed sign-in attempts should stay on the login form.
      if (token && unauthorizedHandler) {
        unauthorizedHandler(error);
      }
      throw error;
    }

    throw new ApiError(message, response.status, code);
  }
  return data as T;
}
