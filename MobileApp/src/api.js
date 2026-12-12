/**
 * Tiny API client. In production the backend serves this app, so the base URL
 * defaults to same-origin; in dev set VITE_BACKEND_URL=http://localhost:5000.
 */
export const API_BASE = (import.meta.env.VITE_BACKEND_URL || '').replace(/\/$/, '');

export const apiUrl = (path) => `${API_BASE}/api${path}`;

export async function api(path, { method = 'GET', body, signal } = {}) {
    const res = await fetch(apiUrl(path), {
        method,
        signal,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || data.error || `Request failed (${res.status})`);
    return data;
}

export const inr = (n, digits = 0) =>
    `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

export const num = (n, digits = 1) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: digits });

export const kw = (watts) => `${(Number(watts || 0) / 1000).toFixed(2)} kW`;

/** Signed percentage label, e.g. "+4.2%" / "-3.1%" / "—" */
export const pct = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v}%`);
