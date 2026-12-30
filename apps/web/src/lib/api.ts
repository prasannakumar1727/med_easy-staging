export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public requestId?: string,
  ) {
    super(message);
  }
}

let csrf = '';
export const setCsrf = (t: string) => {
  csrf = t;
  try {
    if (t) sessionStorage.setItem('csrf', t);
    else sessionStorage.removeItem('csrf');
  } catch {
    /* storage unavailable */
  }
};
export const clearCsrf = () => setCsrf('');
const getCsrf = () => {
  if (csrf) return csrf;
  try {
    csrf = sessionStorage.getItem('csrf') ?? '';
  } catch {
    /* ignore */
  }
  return csrf;
};

/** Thin typed client. Cookies are HttpOnly (never readable here); the CSRF token is sent as a header. */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const method = init.method ?? 'GET';
  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(method !== 'GET' ? { 'X-CSRF-Token': getCsrf() } : {}),
      ...init.headers,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ApiError(
      res.status,
      json?.error?.code ?? 'ERROR',
      json?.error?.message ?? 'Something went wrong',
      json?.error?.requestId,
    );
  return json.data as T;
}
export const rupees = (paise: string | number | bigint) => {
  const p = BigInt(paise);
  return `₹${p / 100n}.${(p % 100n).toString().padStart(2, '0')}`;
};

export interface Me {
  userId: string;
  roles: string[];
  csrfToken: string;
  /** Set for the staging demo admin, which can view but not change anything. */
  readOnly?: boolean;
}
export interface CartLine {
  listingId: string;
  name: string;
  pharmacy: string;
  pricePaise: string;
  mrpPaise: string;
  quantity: number;
  available: number;
  availableForSale: boolean;
  requiresRx: boolean;
}
