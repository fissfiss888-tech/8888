import { createHmac, timingSafeEqual } from "node:crypto";
import { deleteCookie, getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";

const COOKIE_NAME = "ebt_admin_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const getSessionSecret = () => process.env.ADMIN_SESSION_SECRET || "";

const sign = (payload: string) =>
  createHmac("sha256", getSessionSecret()).update(payload).digest("hex");

const safeEqual = (a: string, b: string) => {
  try {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    return ab.length === bb.length && timingSafeEqual(ab, bb);
  } catch {
    return false;
  }
};

export const setAdminSession = (level: 1 | 2) => {
  const secret = getSessionSecret();
  if (!secret) throw new Error("Admin session secret missing");
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = `${level}.${expiresAt}`;
  const proto =
    getRequestHeader("x-forwarded-proto") || getRequestHeader("x-forwarded-protocol") || "";
  const secure = process.env.NODE_ENV === "production" || proto.toLowerCase().includes("https");
  setCookie(COOKIE_NAME, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
  return `${payload}.${sign(payload)}`;
};

export const getAdminSessionLevelFromToken = (raw?: string | null): 0 | 1 | 2 => {
  const secret = getSessionSecret();
  if (!secret) return 0;
  if (!raw) return 0;
  const parts = raw.split(".");
  if (parts.length !== 3) return 0;
  const [levelRaw, expiresRaw, signature] = parts;
  const payload = `${levelRaw}.${expiresRaw}`;
  if (!safeEqual(signature, sign(payload))) return 0;
  const level = Number(levelRaw);
  const expiresAt = Number(expiresRaw);
  if ((level !== 1 && level !== 2) || !Number.isFinite(expiresAt) || expiresAt <= Date.now())
    return 0;
  return level as 1 | 2;
};

export const getAdminSessionLevel = (): 0 | 1 | 2 =>
  getAdminSessionLevelFromToken(getCookie(COOKIE_NAME));

export const getAdminSessionToken = (): string | undefined => getCookie(COOKIE_NAME) || undefined;

export const getAdminSessionLevelWithFallback = (token?: string | null): 0 | 1 | 2 => {
  const cookieLevel = getAdminSessionLevel();
  if (cookieLevel) return cookieLevel;
  return getAdminSessionLevelFromToken(token);
};

export const clearAdminSession = () => {
  deleteCookie(COOKIE_NAME, { path: "/" });
};
