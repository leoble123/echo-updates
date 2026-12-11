import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MultiFileWatcher } from "../src/server/lib/MultiFileWatcher.ts";

// What's checked is which file each watch is on - not whether an event
// arrives in time: macOS doesn't promise that (which is why the listener
// also looks at the files once a second).

test("a file replaced under the watcher is watched again after restart", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-watch-"));
    const wal = path.join(dir, "chat.db-wal");
    fs.writeFileSync(wal, "a");
    const w = new MultiFileWatcher([wal]);
    w.on("error", () => {});
    w.start();

    // SQLite deletes the WAL and makes a new one: a different file at the same path.
    fs.unlinkSync(wal);
    fs.writeFileSync(wal, "c");
    const now = fs.statSync(wal).ino;

    w.restart();
    assert.deepEqual(w.watching(), [{ path: wal, ino: now }], "watching the new file, and only it");
    w.stop();
    assert.deepEqual(w.watching(), []);
    fs.rmSync(dir, { recursive: true, force: true });
});

test("a missing file doesn't stop the others being watched, and is picked up once it exists", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-watch-"));
    const db = path.join(dir, "chat.db");
    const wal = path.join(dir, "chat.db-wal");
    fs.writeFileSync(db, "a");
    const w = new MultiFileWatcher([wal, db]);
    const errors: unknown[] = [];
    w.on("error", e => errors.push(e));
    assert.doesNotThrow(() => w.start());
    assert.deepEqual(w.watching().map(x => x.path), [db]);
    assert.equal(errors.length, 1, "the missing one is reported, not thrown");

    fs.writeFileSync(wal, "b");
    w.restart();
    assert.deepEqual(w.watching().map(x => x.path).sort(), [db, wal].sort());
    w.stop();
    fs.rmSync(dir, { recursive: true, force: true });
});
