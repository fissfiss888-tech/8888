// SERVER-ONLY. *.server.ts is hard-blocked from any client bundle.
// Uses the user's service_role key, which bypasses RLS. Never import this file
// from a route, component, or hook — only from inside createServerFn handlers.
//
// Important: do NOT use @supabase/supabase-js here. On the user's self-hosted
// Node 20 server, the SDK can throw a native WebSocket runtime error even for
// plain table writes. Direct PostgREST calls keep Register/Admin stable.

const getExternalSupabaseUrl = () => {
  // Prefer Lovable Cloud managed backend; fall back to legacy external project.
  const rawUrl = process.env.SUPABASE_URL || process.env.EXTERNAL_SUPABASE_URL;
  if (!rawUrl) throw new Error("SUPABASE_URL missing");
  const url = rawUrl.replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in|app)$/i.test(url)) {
    throw new Error("SUPABASE_URL must be a Supabase project URL");
  }
  return url;
};

const readJwtPayload = (key: string): { role?: unknown; ref?: unknown; iss?: unknown } | null => {
  try {
    return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")) as {
      role?: unknown;
      ref?: unknown;
      iss?: unknown;
    };
  } catch {
    return null;
  }
};

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE" | "HEAD";
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
};

export type ExternalResponse<T> = {
  data: T | null;
  error: { message: string; status: number; details?: unknown } | null;
  count?: number | null;
};

const getServiceKey = (): string => {
  // Prefer Lovable Cloud managed backend; fall back to legacy external project.
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.EXTERNAL_SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY missing");
  if (key.startsWith("sb_publishable_")) {
    throw new Error("Service key is publishable, not service-role/secret");
  }
  if (key.startsWith("sb_secret_")) return key;
  if (key.split(".").length === 3) {
    const payload = readJwtPayload(key);
    if (!payload) {
      throw new Error("Service key JWT is unreadable");
    }
    if (payload.role !== "service_role") {
      throw new Error("Service key JWT is not service_role");
    }
    return key;
  }
  throw new Error("Service key has invalid format");
};

const getAuthHeaders = (key: string): Record<string, string> => {
  // Legacy service_role JWTs authenticate via Authorization. New `sb_secret_*`
  // keys are opaque API keys; sending them as `Bearer` makes PostgREST parse
  // them as JWT and fail with "Expected 3 parts in JWT; got 1".
  if (key.startsWith("sb_")) {
    return { apikey: key };
  }
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
  };
};

const getSafeKeyInfo = (key: string) => {
  const kind = key.startsWith("sb_secret_")
    ? "sb_secret"
    : key.startsWith("sb_publishable_")
      ? "sb_publishable"
      : key.split(".").length === 3
        ? "jwt"
        : "unknown";

  if (kind !== "jwt") return { kind, length: key.length };

  try {
    const payload = readJwtPayload(key);
    if (!payload) return { kind, length: key.length, jwtPayload: "unreadable" };
    return {
      kind,
      length: key.length,
      role: typeof payload.role === "string" ? payload.role : undefined,
      ref: typeof payload.ref === "string" ? payload.ref : undefined,
      iss: typeof payload.iss === "string" ? payload.iss : undefined,
    };
  } catch {
    return { kind, length: key.length, jwtPayload: "unreadable" };
  }
};

const parseCount = (contentRange: string | null): number | null => {
  if (!contentRange) return null;
  const total = contentRange.split("/").pop();
  if (!total || total === "*") return null;
  const parsed = Number(total);
  return Number.isFinite(parsed) ? parsed : null;
};

const requestPath = async <T>(
  path: string,
  options: RequestOptions = {},
): Promise<ExternalResponse<T>> => {
  let key = "";
  let url: URL;
  try {
    key = getServiceKey();
    url = new URL(`${getExternalSupabaseUrl()}/rest/v1/${path}`);
    Object.entries(options.query ?? {}).forEach(([name, value]) => {
      if (value !== undefined) url.searchParams.set(name, String(value));
    });
  } catch (err) {
    const message = (err as Error)?.message || "External database misconfigured";
    console.error("[externalSupabase] configuration failed", {
      path,
      error: message,
    });
    return {
      data: null,
      error: { message: "External database misconfigured", status: 500, details: message },
      count: null,
    };
  }

  // Timeout hard 8s: PostgREST răspunde normal <500ms. Dacă upstream atârnă,
  // aruncăm AbortError → returnăm eroare structurată în loc să blocăm
  // server function-ul până când runtime-ul îl omoară cu 500 la user.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      headers: {
        ...getAuthHeaders(key),
        "Content-Type": "application/json",
        ...options.headers,
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    const aborted = (err as { name?: string })?.name === "AbortError";
    console.error("[externalSupabase] request failed (network)", {
      method: options.method ?? "GET",
      path,
      aborted,
      error: (err as Error)?.message,
      key: getSafeKeyInfo(key),
    });
    return {
      data: null,
      error: {
        message: aborted ? "External database timeout" : "External database unreachable",
        status: aborted ? 504 : 502,
        details: (err as Error)?.message,
      },
      count: null,
    };
  }
  clearTimeout(timeoutId);

  const count = parseCount(response.headers.get("content-range"));
  if (!response.ok) {
    let details: unknown = null;
    try {
      details = await response.json();
    } catch {
      details = await response.text().catch(() => null);
    }
    console.error("[externalSupabase] request failed", {
      method: options.method ?? "GET",
      path,
      status: response.status,
      statusText: response.statusText,
      url: `${url.origin}${url.pathname}`,
      key: getSafeKeyInfo(key),
      details,
    });
    const message =
      typeof details === "object" && details && "message" in details
        ? String((details as { message?: unknown }).message)
        : `External database request failed (${response.status})`;
    return { data: null, error: { message, status: response.status, details }, count };
  }

  if (response.status === 204 || options.method === "HEAD") {
    return { data: null, error: null, count };
  }

  const text = await response.text();
  return { data: text ? (JSON.parse(text) as T) : null, error: null, count };
};

const request = async <T>(
  table: string,
  options: RequestOptions = {},
): Promise<ExternalResponse<T>> => requestPath<T>(table, options);

export const externalInsert = <TBody extends Record<string, unknown>>(table: string, body: TBody) =>
  request<null>(table, {
    method: "POST",
    body,
    headers: { Prefer: "return=minimal" },
  });

export const externalUpsertById = <TBody extends Record<string, unknown>>(
  table: string,
  body: TBody,
) =>
  request<null>(table, {
    method: "POST",
    query: { on_conflict: "id" },
    body,
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
  });

export const externalUpsertOnConflict = <TBody extends Record<string, unknown>>(
  table: string,
  onConflict: string,
  body: TBody,
) =>
  request<null>(table, {
    method: "POST",
    query: { on_conflict: onConflict },
    body,
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
  });

export const externalUpdateById = <TRow, TBody extends Record<string, unknown>>(
  table: string,
  id: string,
  body: TBody,
) =>
  request<TRow[]>(table, {
    method: "PATCH",
    query: { id: `eq.${id}`, select: "id" },
    body,
    headers: { Prefer: "return=representation" },
  });

export const externalList = <TRow>(table: string, limit: number, offset: number) =>
  request<TRow[]>(table, {
    method: "GET",
    query: { select: "*", order: "created_at.desc,id.desc" },
    headers: { Prefer: "count=exact", Range: `${offset}-${offset + limit - 1}` },
  });

export const externalListBefore = <TRow>(
  table: string,
  limit: number,
  beforeCreatedAt?: string | null,
  beforeId?: string | null,
) =>
  request<TRow[]>(table, {
    method: "GET",
    query: {
      select: "*",
      order: "created_at.desc,id.desc",
      limit,
      created_at: beforeCreatedAt && !beforeId ? `lt.${beforeCreatedAt}` : undefined,
      or:
        beforeCreatedAt && beforeId
          ? `(created_at.lt.${beforeCreatedAt},and(created_at.eq.${beforeCreatedAt},id.lt.${beforeId}))`
          : undefined,
    },
    headers: { Prefer: "count=exact" },
  });

export const externalCount = (table: string) =>
  request<null>(table, {
    method: "HEAD",
    query: { select: "id" },
    headers: { Prefer: "count=exact" },
  });

export const externalColumnCheck = <TRow>(table: string, select: string) =>
  request<TRow[]>(table, {
    method: "GET",
    query: { select, limit: 1 },
  });

export const externalSelect = <TRow>(
  table: string,
  query: Record<string, string | number | boolean | undefined>,
) =>
  request<TRow[]>(table, {
    method: "GET",
    query,
  });

export const externalInsertReturning = <TRow, TBody extends Record<string, unknown>>(
  table: string,
  body: TBody,
) =>
  request<TRow[]>(table, {
    method: "POST",
    body,
    headers: { Prefer: "return=representation" },
  });

export const externalDeleteById = (table: string, id: string) =>
  request<null>(table, {
    method: "DELETE",
    query: { id: `eq.${id}` },
    headers: { Prefer: "return=minimal" },
  });

export const externalDeleteAll = (table: string) =>
  request<null>(table, {
    method: "DELETE",
    query: { id: "not.is.null" },
    headers: { Prefer: "return=minimal" },
  });

export type AdminActionLockClaim = {
  allowed: boolean;
  next_allowed_at: string | null;
  wait_ms: number | null;
};

export const externalClaimAdminActionLock = (action: string, minGapMs: number) =>
  requestPath<AdminActionLockClaim[]>("rpc/claim_admin_action_lock", {
    method: "POST",
    body: { p_action: action, p_min_gap_ms: minGapMs },
    headers: { Prefer: "return=representation" },
  });
