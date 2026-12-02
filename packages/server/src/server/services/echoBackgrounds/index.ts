import fs from "fs";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { app } from "electron";
import plist from "plist";
import { Server } from "@server";
import { Loggable } from "@server/lib/logging/Loggable";
import { ChatInterface } from "@server/api/interfaces/chatInterface";
import { BackgroundInfo, backgroundFrom, imageIn, infoFor, watchFileFor } from "./core";

const remove = (file: string) => {
    try {
        fs.unlinkSync(file);
    } catch {
        // Already gone.
    }
};

export const BACKGROUND_EVENT = "echo-chat-background";

const run = (cmd: string, args: string[], maxBuffer = 4 * 1024 * 1024, timeout = 20_000): Promise<string> =>
    new Promise((resolve, reject) => {
        execFile(cmd, args, { timeout, maxBuffer }, (err, stdout, stderr) => {
            if (err) reject(new Error(String(stderr || err.message).trim().split("\n").pop() || "Failed"));
            else resolve(String(stdout));
        });
    });

/**
 * Shared chat backgrounds (iOS/macOS 26), read from Messages on this Mac
 * and handed to Echo: which chats have one, the picture itself, and word
 * the moment one changes. Read-only - nothing in Messages is touched.
 */
export class EchoBackgrounds extends Loggable {
    tag = "EchoBackgrounds";

    private static instance: EchoBackgrounds;

    static get() {
        EchoBackgrounds.instance ??= new EchoBackgrounds();
        return EchoBackgrounds.instance;
    }

    private cacheDir = path.join(os.homedir(), "Library", "Messages", "TranscriptBackgroundCache");

    private outDir() {
        const dir = path.join(app.getPath("userData"), "echo-backgrounds");
        fs.mkdirSync(dir, { recursive: true });
        return dir;
    }

    /** Last tag sent per chat, so a change is announced once. */
    private announced = new Map<string, string | null>();

    private names(): string[] {
        try {
            return fs.readdirSync(this.cacheDir);
        } catch {
            return [];
        }
    }

    private watchPath(id: string, names = this.names()): string | null {
        const name = watchFileFor(id, names);
        return name ? path.join(this.cacheDir, name) : null;
    }

    private mtime(file: string | null): number | null {
        if (!file) return null;
        try {
            return fs.statSync(file).mtimeMs;
        } catch {
            return null;
        }
    }

    private async chat(chatGuid: string) {
        for (const guid of ChatInterface.guidSpellings(chatGuid)) {
            const [chats] = await Server().iMessageRepo.getChats({ chatGuid: guid, withParticipants: false });
            if (chats?.length) return chats[0];
        }
        return null;
    }

    /** One chat's background, as Echo sees it. */
    async info(chatGuid: string): Promise<BackgroundInfo> {
        const chat = await this.chat(chatGuid);
        const ref = backgroundFrom(chat?.properties);
        return infoFor(chatGuid, ref, ref ? this.mtime(this.watchPath(ref.id)) : null);
    }

    /** Every chat that has a background. A chat that isn't listed has none. */
    async list(): Promise<BackgroundInfo[]> {
        const [chats] = await Server().iMessageRepo.getChats({ withParticipants: false, withArchived: true });
        const names = this.names();
        const out: BackgroundInfo[] = [];
        for (const chat of chats ?? []) {
            const ref = backgroundFrom(chat.properties);
            if (!ref) continue;
            const info = infoFor(chat.guid, ref, this.mtime(this.watchPath(ref.id, names)));
            if (info.tag) out.push(info);
        }
        return out;
    }

    /**
     * The picture for a chat's background, as a JPEG or PNG file ready to
     * send. Pulled out of the -watchBackground property list once per
     * version and kept; HEIC is turned into JPEG with the Mac's own sips.
     */
    async image(chatGuid: string): Promise<{ file: string; contentType: string } | null> {
        const info = await this.info(chatGuid);
        if (!info.id || !info.tag) return null;
        const source = this.watchPath(info.id);
        if (!source) return null;

        const stem = info.tag.replace(/[^A-Za-z0-9-]/g, "_");
        for (const [ext, type] of [["jpg", "image/jpeg"], ["png", "image/png"]] as const) {
            const ready = path.join(this.outDir(), `${stem}.${ext}`);
            if (fs.existsSync(ready)) return { file: ready, contentType: type };
        }

        // Binary property list to XML (the plist package reads XML), then the largest image in it.
        const xml = await run("/usr/bin/plutil", ["-convert", "xml1", "-o", "-", source], 64 * 1024 * 1024);
        const found = imageIn(plist.parse(xml));
        if (!found) {
            this.log.warn(`No image inside the background for ${chatGuid}`);
            return null;
        }
        // Only the newest version of each chat's picture is kept.
        for (const old of fs.readdirSync(this.outDir())) {
            if (old.startsWith(`${info.id}_`)) remove(path.join(this.outDir(), old));
        }
        if (found.kind === "jpeg" || found.kind === "png") {
            const file = path.join(this.outDir(), `${stem}.${found.kind === "jpeg" ? "jpg" : "png"}`);
            fs.writeFileSync(file, found.bytes);
            return { file, contentType: found.kind === "jpeg" ? "image/jpeg" : "image/png" };
        }
        const raw = path.join(this.outDir(), `${stem}.${found.kind}`);
        const file = path.join(this.outDir(), `${stem}.jpg`);
        fs.writeFileSync(raw, found.bytes);
        try {
            await run("/usr/bin/sips", ["-s", "format", "jpeg", "-s", "formatOptions", "90", raw, "--out", file]);
        } finally {
            remove(raw);
        }
        return fs.existsSync(file) ? { file, contentType: "image/jpeg" } : null;
    }

    /**
     * Messages wrote a "changed the background" row. The new picture is
     * downloaded a moment later, so this waits (up to half a minute) for the
     * chat's background to actually differ, then tells Echo once.
     */
    async changed(chatGuid: string | null | undefined) {
        if (!chatGuid) return;
        const before = this.announced.has(chatGuid) ? this.announced.get(chatGuid) : undefined;
        let info: BackgroundInfo = { chatGuid, id: null, tag: null };
        for (let i = 0; i < 15; i++) {
            await new Promise(r => setTimeout(r, 2_000));
            try {
                info = await this.info(chatGuid);
            } catch (ex: any) {
                this.log.debug(`Background check failed: ${ex?.message ?? ex}`);
                continue;
            }
            if (before === undefined ? i >= 1 : info.tag !== before) break;
        }
        if (this.announced.get(chatGuid) === info.tag && before !== undefined) return;
        this.announced.set(chatGuid, info.tag);
        this.log.info(`Chat background ${info.tag ? "changed" : "removed"}`);
        await Server().emitMessage(BACKGROUND_EVENT, info, "normal", false, true);
    }
}
