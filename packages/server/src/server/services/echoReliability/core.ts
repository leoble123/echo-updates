// Dependency-free, so test/echoReliability.test.ts can load it on its own.

/** One send, timed: when it arrived, how long until Messages had it, which way it went, whether it worked. */
export type SendTiming = { at: number; ms: number; method: string; ok: boolean };

/**
 * How long sends take, from the request reaching the Mac to Messages having
 * the message - so a slow spell shows up as numbers, not a feeling.
 */
export class SendTimes {
    private recent: SendTiming[] = [];

    private readonly keep: number;

    constructor(keep = 200) {
        this.keep = keep;
    }

    record(t: SendTiming) {
        this.recent.push(t);
        if (this.recent.length > this.keep) this.recent.splice(0, this.recent.length - this.keep);
    }

    summary(now = Date.now()) {
        const day = this.recent.filter(t => now - t.at < 24 * 3600_000);
        const ok = day.filter(t => t.ok).map(t => t.ms).sort((a, b) => a - b);
        const pct = (p: number) => (ok.length ? ok[Math.min(ok.length - 1, Math.floor((p / 100) * ok.length))] : null);
        return {
            count: day.length,
            failed: day.filter(t => !t.ok).length,
            medianMs: pct(50),
            p90Ms: pct(90),
            slowestMs: ok.length ? ok[ok.length - 1] : null,
            // How many went the slow way (AppleScript) - the helper was missing, or a message was kept from it.
            plain: day.filter(t => t.method !== "private-api").length,
            last: this.recent.slice(-10).reverse()
        };
    }
}

/** Something about this Mac that could take Echo offline. Read only: nothing here changes a setting. */
export type Readiness = { key: string; ok: boolean; title: string; detail: string };

/** `pmset -g` output -> the settings that matter, by name. */
export function parsePmset(out: string): Record<string, string> {
    const settings: Record<string, string> = {};
    for (const line of (out ?? "").split("\n")) {
        const m = line.trim().match(/^([A-Za-z]+)\s+(\S+)/);
        if (m) settings[m[1]] = m[2];
    }
    return settings;
}

export type MacFacts = {
    pmset: string;
    battery: string;
    fileVault: string;
    autoLoginUser: string | null;
    fullDisk: boolean;
    accessibility: boolean;
    freeDiskGb: number | null;
    helper: boolean;
    privateApiOn: boolean;
    caffeinated: boolean;
};

/**
 * The checks, from what was read off the Mac. Each says plainly what it
 * means for Echo and what you could do - and nothing is ever changed here.
 */
export function readiness(f: MacFacts): Readiness[] {
    const pm = parsePmset(f.pmset);
    const out: Readiness[] = [];
    const sleepMin = Number(pm.sleep ?? "0");
    out.push({
        key: "sleep",
        ok: sleepMin === 0 || f.caffeinated,
        title: "Mac stays awake",
        detail: sleepMin === 0
            ? "System sleep is off."
            : f.caffeinated
                ? `System sleep is set to ${sleepMin} min, but Echo keeps the Mac awake while it runs.`
                : `The Mac sleeps after ${sleepMin} min idle, and Echo goes quiet with it. System Settings > Energy: prevent automatic sleeping.`
    });
    if (pm.autorestart !== undefined) {
        out.push({
            key: "autorestart",
            ok: pm.autorestart === "1",
            title: "Starts again after a power cut",
            detail: pm.autorestart === "1"
                ? "It turns itself back on."
                : "After a power cut it stays off until someone presses the button. System Settings > Energy: Start up automatically after a power failure."
        });
    }
    const onBattery = /Battery Power/i.test(f.battery);
    if (/Battery|AC Power/i.test(f.battery)) {
        out.push({
            key: "power",
            ok: !onBattery,
            title: "Plugged in",
            detail: onBattery ? "Running on battery: when it runs low the Mac sleeps, and Echo with it." : "On power."
        });
    }
    const fv = /FileVault is On/i.test(f.fileVault);
    out.push({
        key: "login",
        ok: !!f.autoLoginUser && !fv,
        title: "Comes back after a restart",
        detail: f.autoLoginUser && !fv
            ? `Logs in as ${f.autoLoginUser} by itself, so Messages and Echo start again.`
            : fv
                ? "FileVault is on, so after a restart the Mac waits at the login screen and Echo stays off until someone signs in. (Turning FileVault off to fix that is your call - it protects the disk.)"
                : "Automatic login is off: after a restart Echo stays off until someone signs in. System Settings > Users & Groups > Automatically log in."
    });
    out.push({
        key: "permissions",
        ok: f.fullDisk && f.accessibility,
        title: "Permissions",
        detail: f.fullDisk && f.accessibility
            ? "Full Disk Access and Accessibility are granted."
            : `Missing ${[!f.fullDisk && "Full Disk Access", !f.accessibility && "Accessibility"].filter(Boolean).join(" and ")} for Echo Server (System Settings > Privacy & Security).`
    });
    if (f.freeDiskGb != null) {
        out.push({
            key: "disk",
            ok: f.freeDiskGb >= 5,
            title: "Disk space",
            detail: f.freeDiskGb >= 5
                ? `${Math.round(f.freeDiskGb)} GB free.`
                : `Only ${f.freeDiskGb.toFixed(1)} GB free: Messages can stop saving new messages when it runs out.`
        });
    }
    if (f.privateApiOn) {
        out.push({
            key: "helper",
            ok: f.helper,
            title: "Instant sending",
            detail: f.helper
                ? "The Private API helper is connected."
                : "The Private API helper isn't connected, so sends go the slow way. Echo Guard reconnects it within a few minutes."
        });
    }
    return out;
}
