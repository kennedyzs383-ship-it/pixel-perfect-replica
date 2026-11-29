import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};
function reply(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: cors }); }
function isRecord(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }
async function sha256(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const authorization = request.headers.get("authorization") || "";
  const match = /^Bearer ([A-Za-z0-9_-]{40,160})$/.exec(authorization);
  if (!match) return reply({ error: "Desktop agent authentication required" }, 401);
  const url = Deno.env.get("SUPABASE_URL"), serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return reply({ error: "Agent service is not configured" }, 503);
  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 32_000) return reply({ error: "Request too large" }, 413);
    body = JSON.parse(raw);
  } catch { return reply({ error: "Invalid JSON" }, 400); }
  if (!isRecord(body) || typeof body.action !== "string" || typeof body.agentId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.agentId)) {
    return reply({ error: "Invalid agent request" }, 400);
  }
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const tokenHash = await sha256(match[1]);
  if (body.action === "heartbeat") {
    if (typeof body.taskId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.taskId)) {
      return reply({ error: "Invalid running task ID" }, 400);
    }
    const { data, error } = await admin.rpc("heartbeat_cacador_desktop_agent", {
      p_agent_id: body.agentId, p_token_hash: tokenHash, p_task_id: body.taskId,
    });
    if (error || data !== true) return reply({ error: "Desktop agent or application was revoked" }, 401);
    return reply({ active: true });
  }
  if (body.action === "claim") {
    const { data, error } = await admin.rpc("claim_cacador_desktop_task", { p_agent_id: body.agentId, p_token_hash: tokenHash });
    if (error) return reply({ error: "Agent authentication or task claim failed" }, 401);
    const task = Array.isArray(data) ? data[0] : null;
    return reply({ task: task ? {
      id: task.id, applicationId: task.application_id, applicationTitleContains: task.application_title_contains,
      workspaceId: task.workspace_id, objective: task.objective, actions: task.actions,
    } : null });
  }
  if (body.action === "complete") {
    if (typeof body.taskId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.taskId) ||
        (body.result !== undefined && !isRecord(body.result)) ||
        (body.failureReason !== undefined && (typeof body.failureReason !== "string" || body.failureReason.length > 1000))) {
      return reply({ error: "Invalid task completion payload" }, 400);
    }
    const { data, error } = await admin.rpc("complete_cacador_desktop_task", {
      p_agent_id: body.agentId, p_token_hash: tokenHash, p_task_id: body.taskId,
      p_result: body.result ?? {}, p_failure_reason: body.failureReason ?? null,
    });
    if (error) return reply({ error: "Task completion was rejected" }, 409);
    return reply({ completed: data === true });
  }
  return reply({ error: "Unsupported agent action" }, 400);
});
