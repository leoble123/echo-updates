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
