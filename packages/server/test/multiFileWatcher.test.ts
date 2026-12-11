import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MultiFileWatcher } from "../src/server/lib/MultiFileWatcher.ts";

const changed = (w: MultiFileWatcher, ms = 1500) =>
    new Promise<boolean>(resolve => {
        const t = setTimeout(() => resolve(false), ms);
        w.once("change", () => { clearTimeout(t); resolve(true); });
    });

test("a file replaced under the watcher is watched again after restart", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-watch-"));
    const wal = path.join(dir, "chat.db-wal");
    fs.writeFileSync(wal, "a");
    const w = new MultiFileWatcher([wal]);
    w.on("error", () => {});
    w.start();

    let saw = changed(w);
    fs.appendFileSync(wal, "b");
    assert.equal(await saw, true, "sees a write");

    // SQLite deletes the WAL and makes a new one: a different file at the same path.
    fs.unlinkSync(wal);
    fs.writeFileSync(wal, "c");
    w.restart();
    saw = changed(w);
    fs.appendFileSync(wal, "d");
    assert.equal(await saw, true, "sees writes to the new file once re-armed");
    w.stop();
    fs.rmSync(dir, { recursive: true, force: true });
});

test("a missing file doesn't stop the others being watched", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-watch-"));
    const db = path.join(dir, "chat.db");
    fs.writeFileSync(db, "a");
    const w = new MultiFileWatcher([path.join(dir, "chat.db-wal"), db]);
    w.on("error", () => {});
    w.start();
    const saw = changed(w);
    fs.appendFileSync(db, "b");
    assert.equal(await saw, true);
    w.stop();
    fs.rmSync(dir, { recursive: true, force: true });
});
