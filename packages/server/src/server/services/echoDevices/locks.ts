import crypto from "crypto";

/** A lock waiting for a device to apply it. */
export type PendingLock = {
    lockId: string;
    device: string;
    /** Also clear its notifications and show nothing until unlocked. */
    hide: boolean;
    at: number;
    /** Who asked: "mac", or the id of the device it came from. */
    by: string;
};

/** A lock nobody picked up for this long is dropped: the device is gone. */
export const LOCK_KEEP_MS = 30 * 24 * 3600_000;

/**
 * Which devices "lock" means. "others": every device but the one asking;
 * "all": every device; otherwise the one device named, if it's known.
 */
export function lockTargets(target: string, from: string | null, known: string[]): string[] {
    if (target === "all") return [...known];
    if (target === "others") return known.filter(id => id !== from);
    return known.includes(target) ? [target] : [];
}

/**
 * Remote locks, one per device, until that device says it locked. Held
 * here so a device that was asleep or offline when you locked it still
 * locks the moment it checks in again - and saved, so a Mac restart in
 * between doesn't forget.
 */
export class LockBook {
    private pending = new Map<string, PendingLock>();

    private now: () => number;

    private newId: () => string;

    constructor(now: () => number = Date.now, newId: () => string = () => crypto.randomBytes(8).toString("hex")) {
        this.now = now;
        this.newId = newId;
    }

    /** Records a lock for each of [devices]; a newer lock replaces one still waiting. */
    lock(devices: string[], hide: boolean, by: string): PendingLock[] {
        const at = this.now();
        return devices.map(device => {
            const earlier = this.pending.get(device);
            // Hiding, once asked for, stays asked for until it's applied.
            const lock = { lockId: this.newId(), device, hide: hide || (earlier?.hide ?? false), at, by };
            this.pending.set(device, lock);
            return lock;
        });
    }

    /** The lock [device] still has to apply, if any. */
    pendingFor(device: string): PendingLock | null {
        const lock = this.pending.get(device);
        if (!lock) return null;
        if (this.now() - lock.at > LOCK_KEEP_MS) {
            this.pending.delete(device);
            return null;
        }
        return lock;
    }

    /** [device] locked: that lock is done. An older lock's ack doesn't clear a newer one. */
    ack(device: string, lockId: string): boolean {
        const lock = this.pending.get(device);
        if (!lock || lock.lockId !== lockId) return false;
        this.pending.delete(device);
        return true;
    }

    toJSON(): string {
        return JSON.stringify([...this.pending.values()]);
    }

    static restore(json: string | null | undefined, now?: () => number, newId?: () => string): LockBook {
        const book = new LockBook(now, newId);
        try {
            for (const l of JSON.parse(json || "[]")) {
                if (l && typeof l.device === "string" && typeof l.lockId === "string") {
                    book.pending.set(l.device, {
                        lockId: l.lockId,
                        device: l.device,
                        hide: l.hide === true,
                        at: Number(l.at) || 0,
                        by: String(l.by ?? "")
                    });
                }
            }
        } catch {
            // A damaged record: start clean rather than fail to start.
        }
        return book;
    }
}
