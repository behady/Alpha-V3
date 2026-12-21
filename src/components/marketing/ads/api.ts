import { auth } from "@/lib/firebase";

export type Reply = { status: number; json: Record<string, unknown> };

/** One authed call to the ads API. A signed-out person gets a 401 without a network trip. */
export async function adsApi(path: string, body?: unknown): Promise<Reply> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) return { status: 401, json: {} };
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, json: json ?? {} };
}
