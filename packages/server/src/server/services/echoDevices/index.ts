import { Server } from "@server";
import { LockBook, lockTargets } from "./locks";

export const PRESENCE_EVENT = "echo-presence";
export const SEEN_EVENT = "echo-seen";
/** "Lock Echo now": the devices to lock, and whether to hide messages too. */
export const LOCK_EVENT = "echo-device-lock";

/** One of your Echo devices, as it last told us. */
export type EchoDevice = {
    id: string;
    name: string;
    /** "phone" or "tablet". */
    kind: string;
    /** On screen right now. */
    foreground: boolean;
    /** When it was last being used. */
    activeAt: number;
    /** When it last checked in at all. */
    seenAt: number;
};

/**
 * Your phones and tablets, so they can share the work of alerting you: the
 * one you're using rings, the others stay quiet, and reading or swiping
 * away an alert on one clears it on the rest - read receipts or not. Kept
 * in memory; devices check in again within minutes of a restart.
 */
export class EchoDevices {
    static devices = new Map<string, EchoDevice>();

    static report(b: any): EchoDevice[] {
        const id = String(b?.id ?? "").slice(0, 64);
        if (!id) return EchoDevices.list();
        const now = Date.now();
        const old = EchoDevices.devices.get(id);
        const foreground = b?.foreground === true;
        const reportedActive = Number(b?.activeAt) || 0;
        EchoDevices.devices.set(id, {
            id,
            name: String(b?.name ?? "Android").slice(0, 60),
            kind: b?.kind === "tablet" ? "tablet" : "phone",
            foreground,
            // Clocks differ between devices: the Mac's own clock decides.
            activeAt: foreground ? now : Math.max(old?.activeAt ?? 0, Math.min(reportedActive, now)),
            seenAt: now
        });
        const list = EchoDevices.list();
        // Only worth telling everyone when who's in front changed.
        if (!old || old.foreground !== foreground) {
            Server().emitMessage(PRESENCE_EVENT, { devices: list }, "normal", false);
        }
        // A lock it missed (asleep or offline when it was sent) rides along on
        // its own entry; other devices, and older Echo versions, ignore it.
        const lock = EchoDevices.locks().pendingFor(id);
        return lock ? list.map(d => (d.id === id ? { ...d, lock } : d)) : list;
    }

    private static book: LockBook | null = null;

    private static locks(): LockBook {
        if (!EchoDevices.book) {
            EchoDevices.book = LockBook.restore(String(Server().repo?.getConfig("echo_device_locks") ?? ""));
        }
        return EchoDevices.book;
    }

    private static saveLocks() {
        Server().repo?.setConfig("echo_device_locks", EchoDevices.locks().toJSON()).catch(() => {});
    }

    /**
     * Lock Echo on one device, or on all of yours but the one asking: it
     * locks at once if it's connected (or woken by the push), and otherwise
     * the next time it checks in. Unlocking takes that device's own
     * fingerprint, face or PIN.
     */
    static lock(b: any): { locked: string[] } {
        const from = typeof b?.from === "string" ? b.from.slice(0, 64) : null;
        const target = String(b?.target ?? "");
        const ids = lockTargets(target, from, EchoDevices.list().map(d => d.id));
        if (ids.length === 0) return { locked: [] };
        const locks = EchoDevices.locks().lock(ids, b?.hide === true, from ?? "mac");
        EchoDevices.saveLocks();
        Server().emitMessage(LOCK_EVENT, { locks }, "high", true);
        Server().log(`Echo: locked ${ids.length} device(s)${b?.hide === true ? " and hid messages" : ""}`);
        return { locked: ids.map(id => EchoDevices.devices.get(id)?.name ?? id) };
    }

    /** A device applied its lock. */
    static lockApplied(b: any): { ok: boolean } {
        const ok = EchoDevices.locks().ack(String(b?.id ?? ""), String(b?.lockId ?? ""));
        if (ok) EchoDevices.saveLocks();
        return { ok };
    }

    static list(): EchoDevice[] {
        const cutoff = Date.now() - 30 * 24 * 3600_000;
        for (const [id, d] of EchoDevices.devices) if (d.seenAt < cutoff) EchoDevices.devices.delete(id);
        return [...EchoDevices.devices.values()];
    }

    /** Read (or swiped away) on one device: tell the others. */
    static seen(b: any): { ok: boolean } {
        const chatGuid = String(b?.chatGuid ?? "");
        if (!chatGuid) return { ok: false };
        Server().emitMessage(
            SEEN_EVENT,
            {
                chatGuid,
                upTo: Number(b?.upTo) || Date.now(),
                dismissed: b?.dismissed === true,
                from: String(b?.from ?? "").slice(0, 64)
            },
            "normal",
            false
        );
        return { ok: true };
    }
}
