import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

// Server-side phone detection from User-Agent. Used by the "/" loader so the
// initial SSR HTML already matches the device layout — eliminates the
// desktop→phone flash + hydration mismatch previously caused by
// `useState(false)` + post-mount `useEffect(setIsRealPhone(true))`.
export const getInitialDeviceFn = createServerFn({ method: "GET" }).handler(() => {
  try {
    const ua = getRequest().headers.get("user-agent") || "";
    const isPhone = /iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry|BB10|Opera Mini/i.test(
      ua,
    );
    return { isPhone };
  } catch {
    return { isPhone: false };
  }
});
