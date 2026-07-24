import { createFileRoute } from "@tanstack/react-router";

const JSON_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "X-Robots-Tag": "noindex, nofollow",
};

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: JSON_HEADERS });

export const Route = createFileRoute("/api/public/entry-write")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = (await request.json().catch(() => null)) as {
            action?: unknown;
            data?: unknown;
          } | null;
          const action = body?.action;
          const data = body?.data;
          const writer = await import("@/lib/entryWrite.server");

          if (action === "submit") return json(await writer.submitEntryWrite(data));
          if (action === "upsert") return json(await writer.upsertEntryWrite(data));
          if (action === "update") return json(await writer.updateEntryWrite(data));
          return json({ ok: false, code: "invalid-action", message: "Invalid action" }, 400);
        } catch (error) {
          const name = (error as { name?: string } | null)?.name;
          if (name === "ZodError")
            return json({ ok: false, code: "invalid-payload", message: "Invalid payload" }, 400);
          console.error("[api/public/entry-write]", error);
          return json({ ok: false, code: "db-error", message: "Could not save entry" }, 500);
        }
      },
    },
  },
});
