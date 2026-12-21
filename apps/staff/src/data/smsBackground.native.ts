/**
 * The sender's two background doors, defined when the app's code loads (index.ts), so they work
 * with the app closed:
 * - the website's wake-up push (`sms_wake`, data only, nothing shown) right after it queues a text;
 * - Android's background round, at most every 15 minutes, which also keeps this phone checked in
 *   (the website stops queueing texts an hour after the last check-in).
 * Both only run a round when Me's switch is on (src/data/smsSender.ts).
 */
import * as BackgroundTask from "expo-background-task";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";

import { senderClinic, sendWaiting } from "./smsSender";

const PUSH_TASK = "alpha-sms-wake";
const ROUND_TASK = "alpha-sms-round";

TaskManager.defineTask(PUSH_TASK, async () => {
  // Any push wakes a round; one with nothing due costs one small read.
  if (await senderClinic()) await sendWaiting("push");
});

TaskManager.defineTask(ROUND_TASK, async () => {
  try {
    if (await senderClinic()) await sendWaiting("round");
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Called when the switch turns on, and at each app start while it is on. */
export async function startBackground(): Promise<void> {
  try {
    if (!(await TaskManager.isTaskRegisteredAsync(PUSH_TASK))) await Notifications.registerTaskAsync(PUSH_TASK);
  } catch {
    // no push on this phone: the 15-minute round still runs
  }
  try {
    if (!(await TaskManager.isTaskRegisteredAsync(ROUND_TASK))) await BackgroundTask.registerTaskAsync(ROUND_TASK, { minimumInterval: 15 });
  } catch {
    // the round only runs while the app is open
  }
}

export async function stopBackground(): Promise<void> {
  await Notifications.unregisterTaskAsync(PUSH_TASK).catch(() => undefined);
  await BackgroundTask.unregisterTaskAsync(ROUND_TASK).catch(() => undefined);
}
