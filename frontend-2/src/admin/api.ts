/**
 * Staff panel requests. Same CSRF and session handling as the reader
 * (lib/api.ts), with longer timeouts and a CSV download helper.
 */
import { ApiError, getCsrf, getJson, send, sendForm, type Raw } from '../lib/api';

export { ApiError, type Raw };

/** GET JSON from the admin API (15 s timeout). */
export function adminGet<T = Raw>(url: string): Promise<T> {
  return getJson<T>(url, 15_000);
}

/** POST/PUT/PATCH/DELETE JSON. Throws ApiError with the server's message. */
export function adminSend<T = Raw>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<T> {
  return send<T>(method, url, body);
}

/** Multipart upload (images, PDFs). */
export function adminForm<T = Raw>(method: 'POST' | 'PUT' | 'PATCH', url: string, form: FormData): Promise<T> {
  return sendForm<T>(method, url, form);
}

/** Build a query string from defined, non-empty values. */
export function qs(params: Record<string, string | number | boolean | null | undefined | (string | number)[]>): string {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    s.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const out = s.toString();
  return out ? `?${out}` : '';
}

/** Download a server-generated file (CSV exports) with the session cookie. */
export async function downloadFile(url: string, filename: string): Promise<void> {
  const token = await getCsrf().catch(() => '');
  let res: Response;
  try {
    res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'XMLHttpRequest', ...(token ? { 'X-CSRF-Token': token } : {}) },
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new ApiError('Could not reach the server.', 0);
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Raw;
    throw new ApiError(typeof data.message === 'string' ? data.message : `Export failed (${res.status})`, res.status, data);
  }
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/** The server's standard pagination block, normalised. */
export interface PageInfo {
  page: number;
  totalPages: number;
  total: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export function pageInfo(p: Raw | undefined, totalKey?: string): PageInfo {
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const page = Math.max(1, n(p?.currentPage ?? p?.page) || 1);
  const totalPages = Math.max(1, n(p?.totalPages) || 1);
  const total = n(
    (totalKey && p?.[totalKey]) ??
      p?.total ??
      p?.totalPosts ??
      p?.totalUsers ??
      p?.totalComments ??
      p?.totalActions ??
      p?.totalPunishments ??
      p?.totalLogs,
  );
  return {
    page,
    totalPages,
    total,
    hasNext: p?.hasNext != null ? !!p.hasNext : page < totalPages,
    hasPrev: p?.hasPrev != null ? !!p.hasPrev : page > 1,
  };
}
