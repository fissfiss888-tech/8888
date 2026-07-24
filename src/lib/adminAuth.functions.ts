import { createServerFn } from "@tanstack/react-start";

// Passwords are read inside the server handler only. The server-fn Vite plugin
// replaces handler bodies with RPC stubs in client bundles, so secrets never
// reach the browser.

export const verifyAdminPasswordFn = createServerFn({ method: "POST" })
  .validator((data: { password: string }) => {
    if (!data || typeof data.password !== "string") throw new Error("Invalid input");
    if (data.password.length > 200) throw new Error("Invalid input");
    return data;
  })
  .handler(async ({ data }) => {
    const { checkAndRecordAdminAttempt, constantTimeEqual, isAdminAttemptBlocked } =
      await import("./adminAuthRateLimit.server");
    const gate = isAdminAttemptBlocked();
    if (gate.blocked) {
      return {
        ok: false as const,
        status: 429,
        message: `Too many attempts. Try again in ${Math.ceil(gate.retryAfterSec / 60)} min.`,
      };
    }
    const ADMIN_PASSWORD_1 = process.env.ADMIN_PASSWORD_1 ?? "";
    if (!data.password) {
      checkAndRecordAdminAttempt(false);
      return { ok: false as const, status: 401, message: "Password required" };
    }
    if (!ADMIN_PASSWORD_1)
      return { ok: false as const, status: 500, message: "Server misconfigured" };
    if (!constantTimeEqual(data.password, ADMIN_PASSWORD_1)) {
      checkAndRecordAdminAttempt(false);
      return { ok: false as const, status: 401, message: "Invalid password" };
    }
    checkAndRecordAdminAttempt(true);
    const { setAdminSession } = await import("./adminSession.server");
    const adminToken = setAdminSession(1);
    return { ok: true as const, requireLayer2: true, adminToken };
  });

export const verifyAdminPassword2Fn = createServerFn({ method: "POST" })
  .validator((data: { password: string }) => {
    if (!data || typeof data.password !== "string") throw new Error("Invalid input");
    if (data.password.length > 200) throw new Error("Invalid input");
    return data;
  })
  .handler(async ({ data }) => {
    const { checkAndRecordAdminAttempt, constantTimeEqual, isAdminAttemptBlocked } =
      await import("./adminAuthRateLimit.server");
    const gate = isAdminAttemptBlocked();
    if (gate.blocked) {
      return {
        ok: false as const,
        status: 429,
        message: `Too many attempts. Try again in ${Math.ceil(gate.retryAfterSec / 60)} min.`,
      };
    }
    const ADMIN_PASSWORD_2 = process.env.ADMIN_PASSWORD_2 ?? "";
    if (!data.password) {
      checkAndRecordAdminAttempt(false);
      return { ok: false as const, status: 401, message: "Password required" };
    }
    if (!ADMIN_PASSWORD_2)
      return { ok: false as const, status: 500, message: "Server misconfigured" };
    if (!constantTimeEqual(data.password, ADMIN_PASSWORD_2)) {
      checkAndRecordAdminAttempt(false);
      return { ok: false as const, status: 401, message: "Invalid password" };
    }
    checkAndRecordAdminAttempt(true);
    const { setAdminSession } = await import("./adminSession.server");
    const adminToken = setAdminSession(2);
    return { ok: true as const, adminToken };
  });

export const getAdminSessionFn = createServerFn({ method: "GET" }).handler(async () => {
  const { getAdminSessionLevel } = await import("./adminSession.server");
  const level = getAdminSessionLevel();
  return { ok: true as const, level, adminToken: level ? undefined : null };
});

export const validateAdminSessionTokenFn = createServerFn({ method: "POST" })
  .validator((data: { adminToken?: string | null }) => ({
    adminToken: typeof data?.adminToken === "string" ? data.adminToken : null,
  }))
  .handler(async ({ data }) => {
    const { getAdminSessionLevelFromToken, setAdminSession } =
      await import("./adminSession.server");
    const level = getAdminSessionLevelFromToken(data.adminToken);
    if (level === 1 || level === 2) {
      const adminToken = setAdminSession(level);
      return { ok: true as const, level, adminToken };
    }
    return { ok: false as const, level: 0 as const, adminToken: null };
  });

export const logoutAdminSessionFn = createServerFn({ method: "POST" }).handler(async () => {
  const { clearAdminSession } = await import("./adminSession.server");
  clearAdminSession();
  return { ok: true as const };
});
