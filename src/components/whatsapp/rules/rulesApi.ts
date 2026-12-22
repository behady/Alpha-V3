import { auth } from "@/lib/firebase";

export type Api = { ok?: boolean; error?: string; [k: string]: unknown };

/** One call to the /api/whatsapp/rules routes, with the signed-in user's token. */
export async function rulesCall(url: string, method: "GET" | "POST" | "PUT" | "DELETE", body?: Record<string, unknown>): Promise<{ status: number; body: Api }> {
  const u = auth.currentUser;
  if (!u) return { status: 401, body: { ok: false, error: "auth" } };
  const token = await u.getIdToken();
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Api };
}
