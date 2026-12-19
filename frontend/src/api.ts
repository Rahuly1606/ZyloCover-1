import axios, { type Method } from 'axios';

export interface FieldIssue {
  field: string;
  code: string;
}
export class ApiProblem extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: FieldIssue[] = [],
  ) {
    super(message);
    this.name = 'ApiProblem';
  }
}
export interface PageMeta {
  page?: number;
  limit?: number;
  total?: number;
  requestId?: string;
}
export interface ApiOptions {
  method?: Method;
  data?: unknown;
  params?: Record<string, string | number | boolean | undefined>;
  signal?: AbortSignal;
}
interface Envelope<T> {
  success: boolean;
  data: T;
  error?: { code: string; message: string; details?: FieldIssue[] };
  meta?: PageMeta;
}

/** Paths are relative to the same-origin /api/v1. Authentication stays in the HttpOnly cookie. */
export async function apiPage<T>(
  path: string,
  options: ApiOptions = {},
): Promise<{ data: T; meta: PageMeta }> {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\'))
    throw new Error('Expected a local API path');
  try {
    const res = await axios.request<Envelope<T>>({
      url: `/api/v1${path}`,
      method: options.method ?? 'GET',
      data: options.data,
      params: options.params,
      signal: options.signal,
      timeout: 15000,
      withCredentials: true,
      headers: { Accept: 'application/json' },
    }  );
    if (
      !res.data ||
      res.data.success !== true ||
      !Object.hasOwn(res.data, 'data')
    )
      throw new ApiProblem(
        0,
        'BAD_RESPONSE',
        'The service returned an unreadable response. Try again.',
      );
    return { data: res.data.data, meta: res.data.meta ?? {} };
  } catch (cause) {
    if (cause instanceof ApiProblem || axios.isCancel(cause)) throw cause;
    if (axios.isAxiosError<Envelope<null>>(cause)) {
      const status = cause.response?.status ?? 0;
      const error = cause.response?.data?.error;
      if (status === 401 && path !== '/me' && !path.startsWith('/auth/'))
        window.dispatchEvent(new Event('zylo:session-expired'));
      throw new ApiProblem(
        status,
        error?.code ?? 'UNAVAILABLE',
        error?.message ??
          (status
            ? 'The request could not be completed. Try again.'
            : 'Cannot reach ZyloCover. Check your connection and try again.'),
        Array.isArray(error?.details) ? error.details : [],
      );
    }
    throw new ApiProblem(
      0,
      'UNAVAILABLE',
      'Cannot reach ZyloCover. Try again.',
    );
  }
}
export async function api<T>(path: string, options?: ApiOptions): Promise<T> {
  return (await apiPage<T>(path, options)).data;
}
export function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'The request could not be completed. Try again.';
}
