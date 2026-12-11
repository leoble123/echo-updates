import { test } from "node:test";
import assert from "node:assert/strict";
import { SendTimes, parsePmset, readiness } from "../src/server/services/echoReliability/core.ts";

test("send times: median, 90th, slowest, and the slow way counted", () => {
    const t = new SendTimes();
    const now = Date.now();
    [300, 400, 500, 600, 9000].forEach((ms, i) => t.record({ at: now - i * 1000, ms, method: "private-api", ok: true }));
    t.record({ at: now, ms: 40000, method: "apple-script", ok: false });
    const s = t.summary(now);
    assert.equal(s.count, 6);
    assert.equal(s.failed, 1);
    assert.equal(s.medianMs, 500);
    assert.equal(s.slowestMs, 9000);
    assert.equal(s.plain, 1);
    assert.equal(s.last[0].ms, 40000);
});

test("send times: only the last day counts, and it doesn't grow forever", () => {
    const t = new SendTimes(3);
    const now = Date.now();
    t.record({ at: now - 2 * 86400_000, ms: 1, method: "private-api", ok: true });
    for (let i = 0; i < 5; i++) t.record({ at: now, ms: 100, method: "private-api", ok: true });
    assert.equal(t.summary(now).count, 3);
});

const pmset = `System-wide power settings:
Currently in use:
 standby              1
 sleep                0 (sleep prevented by caffeinate)
 autorestart          0
 displaysleep         10
`;

test("pmset is read as name and value", () => {
    const p = parsePmset(pmset);
    assert.equal(p.sleep, "0");
    assert.equal(p.autorestart, "0");
    assert.equal(p.displaysleep, "10");
});

const base = {
    pmset, battery: "Now drawing from 'AC Power'", fileVault: "FileVault is Off.", autoLoginUser: "leo",
    fullDisk: true, accessibility: true, freeDiskGb: 80, helper: true, privateApiOn: true, caffeinated: true
};

test("readiness: a well set-up Mac passes, except a power cut", () => {
    const r = readiness(base);
    assert.deepEqual(r.filter(x => !x.ok).map(x => x.key), ["autorestart"]);
});

test("readiness: FileVault means it waits at the login screen after a restart", () => {
    const r = readiness({ ...base, fileVault: "FileVault is On." });
    const login = r.find(x => x.key === "login");
    assert.equal(login.ok, false);
    assert.match(login.detail, /login screen/);
});

test("readiness: sleep set but Echo keeping it awake is fine; without that it isn't", () => {
    const sleepy = pmset.replace("sleep                0 (sleep prevented by caffeinate)", "sleep                10");
    assert.equal(readiness({ ...base, pmset: sleepy }).find(x => x.key === "sleep").ok, true);
    assert.equal(readiness({ ...base, pmset: sleepy, caffeinated: false }).find(x => x.key === "sleep").ok, false);
});

test("readiness: battery, permissions, disk and the helper are each flagged", () => {
    const r = readiness({ ...base, battery: "Now drawing from 'Battery Power'", accessibility: false, freeDiskGb: 2, helper: false });
    assert.deepEqual(r.filter(x => !x.ok).map(x => x.key).sort(), ["autorestart", "disk", "helper", "permissions", "power"]);
    assert.match(r.find(x => x.key === "permissions").detail, /Accessibility/);
});
