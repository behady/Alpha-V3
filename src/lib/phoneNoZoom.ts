/**
 * Stops the whole page zooming on PHONES (pinch with two fingers, or double-tap), so the app
 * stays put like an app instead of sliding around like a PDF. Owner ruling 2026-12-14: phones
 * only, tablets and computers keep normal browser zoom.
 *
 * A phone is a touch screen whose SHORT side is under 600 CSS pixels. Every phone is (the
 * biggest are ~440), every tablet is not (the smallest iPad mini is 744, Android tablets 600+),
 * and the short side does not change when the phone is turned sideways.
 *
 * Three locks, because no single one works on every phone:
 * 1. The viewport tag gains `maximum-scale=1, user-scalable=no`. Android Chrome obeys it.
 * 2. `data-phone` on <html> turns on `touch-action: pan-x pan-y` (globals.css): scrolling only,
 *    no pinch or double-tap zoom. Covers Android browsers that ignore the tag.
 * 3. iPhone Safari ignores both for pinch, so its own pinch event (`gesturestart`) is cancelled.
 *
 * The x-ray viewer has its own + / − zoom buttons; those zoom the picture, not the page, so
 * they keep working.
 *
 * This is a string run before React, like the theme boot script, so it may not reference
 * anything from a module. It must render inside <body> (see bootScript.ts for why).
 */
export const PHONE_NO_ZOOM_SCRIPT = `
(function () {
  try {
    var shortSide = Math.min(screen.width, screen.height);
    var touch = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    if (!touch || shortSide >= 600) return;
    document.documentElement.setAttribute("data-phone", "");
    // Next.js may write its own viewport tag AFTER this script runs (metadata streams in), and
    // the browser obeys the last one. So lock every tag now, again when the page has loaded, and
    // whenever a new one is added.
    var LOCKED = "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no";
    var lock = function () {
      var tags = document.querySelectorAll('meta[name="viewport"]');
      if (!tags.length) {
        var tag = document.createElement("meta");
        tag.setAttribute("name", "viewport");
        tag.setAttribute("content", LOCKED);
        document.head.appendChild(tag);
        return;
      }
      for (var i = 0; i < tags.length; i++) {
        if (tags[i].getAttribute("content") !== LOCKED) tags[i].setAttribute("content", LOCKED);
      }
    };
    lock();
    document.addEventListener("DOMContentLoaded", lock);
    window.addEventListener("load", lock);
    if (window.MutationObserver) {
      // Only the page head, and only for the first seconds: a cheap watch, never left running.
      var watch = new MutationObserver(lock);
      watch.observe(document.head, { childList: true });
      setTimeout(function () { watch.disconnect(); lock(); }, 10000);
    }
    var stop = function (e) { e.preventDefault(); };
    document.addEventListener("gesturestart", stop, { passive: false });
    document.addEventListener("gesturechange", stop, { passive: false });
  } catch (e) {}
})();
`;
