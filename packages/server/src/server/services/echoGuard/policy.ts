/**
 * Echo Guard's decisions about the Private API helper, without the server
 * around them, so they can be tested on their own (test/echoGuard.test.ts).
 */

/** At most one relaunch over the helper in this long. */
export const HELPER_RELAUNCH_GAP_MS = 2 * 3600_000;

/** Helper reconnects tried before a relaunch is considered. */
export const HELPER_REPAIRS = 2;

export type HelperStep = "repair" | "relaunch" | "wait";

/**
 * What to do once the helper has been gone long enough to act: reconnect just
 * the helper (twice), then relaunch the server - unless that happened in the
 * last two hours or a message is on its way out.
 */
export function helperStep(repairsSoFar: number, lastRelaunchAt: number, now: number, sending: boolean): HelperStep {
    if (repairsSoFar < HELPER_REPAIRS) return "repair";
    if (now - lastRelaunchAt > HELPER_RELAUNCH_GAP_MS && !sending) return "relaunch";
    return "wait";
}

/** When the server was last relaunched over the helper, from Guard's saved history. */
export function lastRelaunch(events: { at: number; text: string }[], marker: string): number {
    for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].text.startsWith(marker)) return events[i].at;
    }
    return 0;
}

/**
 * How long the helper has to have been gone before each reconnect: a minute,
 * then three. (Messages restarting takes the helper with it for ten or twenty
 * seconds, and it comes back by itself - that isn't worth touching.)
 */
export const HELPER_REPAIR_AT_MS = [60_000, 180_000];

/** Gone this long, after both reconnects: a relaunch is considered. */
export const HELPER_RELAUNCH_AT_MS = 360_000;

/**
 * What to do about a helper that has been gone [goneForMs]: wait, reconnect
 * it, or relaunch the server - the last at most every two hours, never mid-send.
 * It used to be five minutes before anything was tried, and every send in
 * that time crawled through AppleScript or failed.
 */
export function helperAction(goneForMs: number, repairsSoFar: number, lastRelaunchAt: number, now: number, sending: boolean): HelperStep {
    if (repairsSoFar < HELPER_REPAIR_AT_MS.length) return goneForMs >= HELPER_REPAIR_AT_MS[repairsSoFar] ? "repair" : "wait";
    if (goneForMs < HELPER_RELAUNCH_AT_MS) return "wait";
    return helperStep(repairsSoFar, lastRelaunchAt, now, sending);
}
