import EventEmitter from "events";
import fs from "fs";

export type FileStat = fs.Stats | null | undefined;

export type FileChangeHandlerCallback = (event: FileChangeEvent) => Promise<void>;

export type FileChangeEvent = {
    currentStat: FileStat;
    prevStat: FileStat;
    filePath: string;
};

export class MultiFileWatcher extends EventEmitter {
    tag = "MultiFileWatcher";

    private readonly filePaths: string[];

    private watchers: fs.FSWatcher[] = [];

    /** Each watch and the file (path and inode) it was opened on. */
    private armed: { path: string; ino: number }[] = [];

    private previousStats: Record<string, FileStat> = {};

    constructor(filePaths: string[]) {
        super();
        this.filePaths = filePaths;
    }

    start() {
        for (const filePath of this.filePaths) {
            this.watchFile(filePath);
        }
    }

    private watchFile(filePath: string) {
        // Load the initial stats if the file exists
        if (fs.existsSync(filePath)) {
            this.previousStats[filePath] = fs.statSync(filePath);
        }

        // A file that isn't there yet (Messages removes the WAL when it closes
        // the database) can't be watched; the listener re-arms once it is.
        let watcher: fs.FSWatcher;
        try {
            watcher = fs.watch(filePath, { encoding: "utf8", persistent: false, recursive: false });
        } catch (error) {
            this.emit("error", error);
            return;
        }
        watcher.on("change", async (eventType, _) => {
            if (eventType !== "change") return;

            let currentStat: fs.Stats;
            try {
                currentStat = await fs.promises.stat(filePath);
            } catch {
                return; // gone between the event and the look
            }
            this.emit("change", {
                filePath,
                prevStat: { ...this.previousStats[filePath] },
                currentStat: { ...currentStat }
            });

            this.previousStats[filePath] = currentStat;
        });

        watcher.on("error", error => {
            this.emit("error", error);
        });

        this.watchers.push(watcher);
        try {
            this.armed.push({ path: filePath, ino: fs.statSync(filePath).ino });
        } catch {
            // gone already; the next re-arm will see it
        }
    }

    /** What's being watched: each file's path and the inode the watch is on. */
    watching(): { path: string; ino: number }[] {
        return [...this.armed];
    }

    stop() {
        for (const watcher of this.watchers) {
            try {
                watcher.close();
            } catch {
                // already closed
            }
        }
        this.watchers = [];
        this.armed = [];
    }

    /**
     * Watches afresh. A watch follows the file it was opened on, so when
     * SQLite replaces one (the WAL deleted and made again when Messages
     * closes and reopens the database) the old watch goes quiet for good.
     */
    restart() {
        this.stop();
        this.start();
    }
}
