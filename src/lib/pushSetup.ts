/**
 * What stands between this device and its alerts, in words the person holding it can act on.
 *
 * iPhones and iPads allow web notifications only from a site opened by its Home Screen icon
 * (iOS 16.4+). In a normal Safari or Chrome tab there is no Notification API at all, so the bell
 * used to hide its button there and say nothing.
 *
 * Pure: the caller reads the browser, so the rules can be tested without one.
 */

export type IosPushStep = "add-to-home" | "update-ios" | null;

export function iosPushStep(env: {
  userAgent: string;
  maxTouchPoints: number;
  standalone: boolean;
  hasNotificationApi: boolean;
}): IosPushStep {
  if (env.hasNotificationApi || !isAppleMobile(env)) return null;
  return env.standalone ? "update-ios" : "add-to-home";
}

/** An iPad says it is a Mac; no real Mac has a touch screen. */
export function isAppleMobile(env: { userAgent: string; maxTouchPoints: number }): boolean {
  if (/iPhone|iPad|iPod/.test(env.userAgent)) return true;
  return /Macintosh/.test(env.userAgent) && env.maxTouchPoints > 1;
}

/** Read the browser for the two functions above. Browser only. */
export function readPushEnv() {
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints || 0,
    standalone:
      (navigator as Navigator & { standalone?: boolean }).standalone === true ||
      window.matchMedia("(display-mode: standalone)").matches,
    hasNotificationApi: "Notification" in window,
  };
}

/** Why turning notifications on failed. `reason` is what enableFcmPushForUser returned. */
export function pushFailureText(reason: string | undefined, isAr: boolean): string {
  switch (reason) {
    case "default":
      return isAr ? "لازم تدوس «سماح» لما الموبايل يسألك. جرّب تاني." : "You need to tap Allow when asked. Try again.";
    case "unsupported":
      return isAr
        ? "المتصفح ده مش بيدعم الإشعارات. حدّثه أو جرّب متصفح تاني."
        : "This browser does not support notifications. Update it or try another one.";
    case "auth":
      return isAr ? "سجّل دخولك تاني وبعدين جرّب." : "Sign in again, then retry.";
    case "service_worker":
    case "messaging":
    case "token":
    case "empty_token":
      return isAr
        ? "الجهاز معرفش يسجّل للإشعارات. اتأكد من النت وجرّب تاني."
        : "This device could not register for notifications. Check the internet and try again.";
    default:
      return isAr
        ? "الإشعارات ماتفعّلتش. جرّب تاني، ولو فضلت كده كلّم الدعم."
        : "Notifications were not turned on. Try again, and contact support if it keeps happening.";
  }
}
