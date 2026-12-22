/* eslint-disable @typescript-eslint/no-explicit-any -- a hand-made service worker scope */
// Web notifications on iPhone: the bell explains what is missing, and the worker always shows an
// alert. Runs the REAL generated service worker in a sandbox. npm run test:push-setup
import assert from "node:assert/strict";
import vm from "node:vm";
import { iosPushStep, pushFailureText } from "../src/lib/pushSetup";
import { GET } from "../src/app/firebase-messaging-sw.js/route";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15";
const base = { userAgent: IPHONE, maxTouchPoints: 5, standalone: false, hasNotificationApi: false };

assert.equal(iosPushStep(base), "add-to-home");
assert.equal(iosPushStep({ ...base, standalone: true }), "update-ios");
assert.equal(iosPushStep({ ...base, standalone: true, hasNotificationApi: true }), null);
assert.equal(iosPushStep({ ...base, userAgent: MAC }), "add-to-home", "an iPad calls itself a Mac");
assert.equal(iosPushStep({ ...base, userAgent: MAC, maxTouchPoints: 0 }), null, "a real Mac");
for (const r of ["default", "unsupported", "auth", "token", "whatever", undefined]) {
  assert.ok(pushFailureText(r, false) && /[\u0600-\u06FF]/.test(pushFailureText(r, true)));
}

type Shown = { title: string; options: Record<string, any> };
async function worker(windows: { url: string; visibilityState: string }[]) {
  const listeners: Record<string, ((e: any) => void)[]> = {};
  const shown: Shown[] = [];
  const opened: string[] = [];
  const self: any = {
    addEventListener: (t: string, f: (e: any) => void) => (listeners[t] ||= []).push(f),
    location: { origin: "https://alphadental.app" },
    registration: { showNotification: async (title: string, options: any) => void shown.push({ title, options }) },
  };
  const clients = { matchAll: async () => windows, openWindow: async (u: string) => void opened.push(u) };
  self.clients = clients;
  const firebase = { initializeApp() {}, messaging: () => ({ onBackgroundMessage() {} }) };
  vm.runInNewContext(await (await GET()).text(), { self, clients, firebase, importScripts() {}, URL });
  const fire = async (type: string, event: any) => {
    const waits: Promise<unknown>[] = [];
    let stopped = false;
    for (const f of listeners[type] || []) {
      f({ waitUntil: (p: Promise<unknown>) => waits.push(p), stopImmediatePropagation: () => { stopped = true; }, ...event });
    }
    await Promise.all(waits);
    return stopped;
  };
  return { fire, shown, opened };
}
const push = (payload: unknown) => ({ data: { json: () => payload } });
const alert = {
  notification: { title: "A patient has arrived", body: "Mona", icon: "/icons/icon-192.png", requireInteraction: true },
  data: { url: "/appointments?clinic=c1" },
};

{
  const w = await worker([{ url: "https://alphadental.app/", visibilityState: "visible" }]);
  const stopped = await w.fire("push", push(alert));
  assert.equal(w.shown.length, 1, "Alpha open on screen: the alert must still be shown");
  assert.equal(w.shown[0].title, alert.notification.title);
  assert.equal(w.shown[0].options.body, "Mona");
  assert.equal(w.shown[0].options.requireInteraction, false);
  assert.equal(stopped, false, "the Firebase SDK must still pass the message to the open page");
  // Tapping it goes where the same alert goes when Firebase draws it.
  const closed = await worker([]);
  await closed.fire("notificationclick", { notification: { data: w.shown[0].options.data, close() {} } });
  assert.deepEqual(closed.opened, ["https://alphadental.app/appointments?clinic=c1"]);
}
for (const windows of [[], [{ url: "https://alphadental.app/", visibilityState: "hidden" }]]) {
  const w = await worker(windows);
  await w.fire("push", push(alert));
  assert.equal(w.shown.length, 0, "in the background Firebase shows it; ours would be a second copy");
}
{
  const w = await worker([{ url: "https://alphadental.app/", visibilityState: "visible" }]);
  await w.fire("push", { data: null });
  await w.fire("push", { data: { json() { throw new Error("not json"); } } });
  await w.fire("push", push({ data: { type: "x" } }));
  assert.equal(w.shown.length, 0);
}
console.log("push setup: all checks passed");
