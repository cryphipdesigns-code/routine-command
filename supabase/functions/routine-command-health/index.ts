import { createClient } from "npm:@supabase/supabase-js@2.117.2";
import { BatchError, readPulsBatch, uuid } from "./puls.ts";

const base = Deno.env.get("SUPABASE_URL")!;
const db = createClient(base, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const origin = "https://cryphipdesigns-code.github.io";
const allowedOrigins = new Set([origin, "http://127.0.0.1:4175", "http://localhost:4175"]);
const pairingSecret = /^rch_[a-f0-9]{64}$/;
const hex = (bytes: Uint8Array) => Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
const hash = async (value: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));

Deno.serve(async req => {
  const from = req.headers.get("origin");
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin",
    "Access-Control-Allow-Origin": from && allowedOrigins.has(from) ? from : origin,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS" };
  const respond = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers });
  if (from && !allowedOrigins.has(from)) return respond({ error: "Origin not allowed" }, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const path = new URL(req.url).pathname;
  const token = /^Bearer (\S+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  try {
    if (path.endsWith("/v1/batches") || path.endsWith("/v1/capabilities")) {
      if (!token || !pairingSecret.test(token)) return respond({ error: "Pair again from Routine Command" }, 401);
      const tokenHash = await hash(token);
      const { data: connection, error } = await db.from("routine_health_connections").select("user_id").eq("token_hash", tokenHash).maybeSingle();
      if (error) throw error;
      if (!connection) return respond({ error: "Pair again from Routine Command" }, 401);
      const user = req.headers.get("x-user-id");
      if (user && !uuid.test(user)) return respond({ error: "Invalid pairing user" }, 400);
      if (user?.toLowerCase() !== connection.user_id) return respond({ error: "Use the pairing link from Routine Command" }, 403);
      const version = req.headers.get("x-puls-protocol");
      if (version !== null && version !== "1") return respond({ error: "unsupported protocol version", supportedVersions: [1] }, 400);
      if (req.method === "GET" && path.endsWith("/v1/capabilities")) return respond({ protocolVersions: [1], features: ["batches"], server: "Routine Command", version: "1" });
      if (req.method !== "POST" || !path.endsWith("/v1/batches")) return respond({ error: "Not found" }, 404);
      const { rows, deleted } = await readPulsBatch(req);
      if (!rows.length && !deleted.length) return respond({ accepted: 0, duplicates: 0 });
      const { data: count, error: saveError } = await db.rpc("routine_health_receive", { p_hash: tokenHash, p_user: connection.user_id, p_rows: rows, p_deleted: deleted });
      if (saveError) throw saveError;
      if (count === -1) return respond({ error: "Pair again from Routine Command" }, 401);
      return respond({ accepted: count, duplicates: rows.length - count });
    }

    if (!path.endsWith("/routine-command-health") || req.method !== "POST") return respond({ error: "Not found" }, 404);
    if (!token || pairingSecret.test(token) || token.length > 4096) return respond({ error: "Sign in to Routine Command first" }, 401);
    const { data: { user }, error: authError } = await db.auth.getUser(token);
    if (authError || !user) return respond({ error: "Sign in to Routine Command first" }, 401);
    const { action } = await req.json().catch(() => ({}));
    if (action === "pair") {
      const secret = "rch_" + hex(crypto.getRandomValues(new Uint8Array(32)));
      const { error } = await db.from("routine_health_connections").upsert({ user_id: user.id, token_hash: await hash(secret) });
      if (error) throw error;
      const server = `${base}/functions/v1/routine-command-health`;
      const link = new URL("puls://pair");
      link.searchParams.set("url", server);
      link.searchParams.set("user", user.id);
      link.searchParams.set("token", secret);
      return respond({ link: String(link) });
    }
    if (action === "disconnect") {
      const { error } = await db.from("routine_health_connections").delete().eq("user_id", user.id);
      if (error) throw error;
      return respond({ disconnected: true });
    }
    return respond({ error: "Unknown action" }, 400);
  } catch (error) {
    if (error instanceof BatchError) return respond({ error: error.message,
      ...(error.message === "unsupported protocol version" ? { supportedVersions: [1] } : {}) }, error.status);
    return respond({ error: "Could not save Apple Health data. Try again." }, 503);
  }
});
