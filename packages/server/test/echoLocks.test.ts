// Run: node --experimental-sqlite --experimental-strip-types --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { LOCK_KEEP_MS, LockBook, lockTargets } from "../src/server/services/echoDevices/locks.ts";
import { ownerOnly } from "../src/server/services/echoAuth/core.ts";

const ids = () => { let n = 0; return () => `L${++n}`; };

test("targets: one device, all, or every device but the one asking", () => {
    const known = ["phone", "pad", "old"];
    assert.deepEqual(lockTargets("pad", "phone", known), ["pad"]);
    assert.deepEqual(lockTargets("others", "phone", known), ["pad", "old"]);
    assert.deepEqual(lockTargets("others", null, known), known, "from the Mac: every device");
    assert.deepEqual(lockTargets("all", "phone", known), known);
    assert.deepEqual(lockTargets("nobody", "phone", known), [], "an unknown device locks nothing");
});

test("a lock waits for its device and is cleared by that device's ack", () => {
    const book = new LockBook(() => 1000, ids());
    const [lock] = book.lock(["pad"], false, "mac");
    assert.equal(book.pendingFor("pad")?.lockId, lock.lockId);
    assert.equal(book.pendingFor("phone"), null);
    assert.equal(book.ack("pad", "wrong"), false);
    assert.equal(book.ack("pad", lock.lockId), true);
    assert.equal(book.pendingFor("pad"), null);
});

test("a newer lock replaces a waiting one, an old ack can't clear it, and hiding sticks", () => {
    const book = new LockBook(() => 1000, ids());
    const [first] = book.lock(["pad"], true, "mac");
    const [second] = book.lock(["pad"], false, "phone");
    assert.notEqual(first.lockId, second.lockId);
    assert.equal(book.ack("pad", first.lockId), false);
    assert.equal(book.pendingFor("pad")?.hide, true, "asked to hide once: still hides");
    assert.equal(book.pendingFor("pad")?.by, "phone");
});

test("a lock nobody picks up for a month is dropped", () => {
    const clock = { now: 1000 };
    const book = new LockBook(() => clock.now, ids());
    book.lock(["gone"], false, "mac");
    clock.now += LOCK_KEEP_MS;
    assert.ok(book.pendingFor("gone"));
    clock.now += 1;
    assert.equal(book.pendingFor("gone"), null);
});

test("waiting locks survive a Mac restart", () => {
    const book = new LockBook(() => 5000, ids());
    book.lock(["pad", "phone"], true, "mac");
    const back = LockBook.restore(book.toJSON(), () => 6000);
    assert.equal(back.pendingFor("pad")?.hide, true);
    assert.equal(back.pendingFor("phone")?.at, 5000);
    assert.equal(LockBook.restore("{not json").pendingFor("pad"), null, "a damaged record starts clean");
    assert.equal(LockBook.restore(null).pendingFor("pad"), null);
});

test("only the owner can lock devices, not a linked browser", () => {
    assert.equal(ownerOnly("POST", "/api/v1/echo/devices/lock"), true);
    assert.equal(ownerOnly("POST", "/api/v1/echo/devices/lock/"), true);
    // Applying a lock, and checking in, stay open to every device.
    assert.equal(ownerOnly("POST", "/api/v1/echo/devices/lock/applied"), false);
    assert.equal(ownerOnly("POST", "/api/v1/echo/devices"), false);
});
