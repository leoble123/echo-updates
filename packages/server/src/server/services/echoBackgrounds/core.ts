/**
 * iOS/macOS 26 shared chat backgrounds, as Messages keeps them on the Mac.
 *
 * Each chat with one has, in its properties, a "backgroundProperties"
 * dictionary whose "trabaid" names a pair of files in
 * ~/Library/Messages/TranscriptBackgroundCache: "<id>" (the poster itself)
 * and "<id>-watchBackground", a property list holding the whole background
 * flattened into one image - the same rendition Apple's own watch shows.
 * That image is what Echo draws. "trabav" changes with every new background.
 *
 * Pure logic only (no Electron, no files): the service around it does the
 * reading, and this is what the tests cover.
 */

export type BackgroundRef = {
    /** "trabaid": the files' name in TranscriptBackgroundCache. */
    id: string;
    /** "trabav" (or "trabapv"): different for every background set. */
    version: string;
};

/** A chat's background, from its decoded properties; null when it has none. */
export function backgroundFrom(properties: any[] | any | null | undefined): BackgroundRef | null {
    const items = Array.isArray(properties) ? properties : properties ? [properties] : [];
    for (const item of items) {
        const bp = item?.backgroundProperties;
        if (!bp || typeof bp !== "object") continue;
        const id = typeof bp.trabaid === "string" ? bp.trabaid.trim() : "";
        // Only a plain file name: it's joined onto a folder path.
        if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) continue;
        const version = String(bp.trabav ?? bp.trabapv ?? "");
        return { id, version };
    }
    return null;
}

/** The flattened-image file for [id] among [names] (a directory listing). */
export function watchFileFor(id: string, names: string[]): string | null {
    const want = `${id}-watchBackground`.toLowerCase();
    return names.find(n => n.toLowerCase() === want) ?? null;
}

export type ImageKind = "jpeg" | "png" | "heic" | "webp";

/** What sort of image [buf] holds, by its first bytes; null if it isn't one. */
export function imageKind(buf: Uint8Array | null | undefined): ImageKind | null {
    if (!buf || buf.length < 12) return null;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
    const ascii = (from: number, to: number) => String.fromCharCode(...buf.subarray(from, to));
    if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
    if (ascii(4, 8) === "ftyp") {
        const brand = ascii(8, 12);
        if (["heic", "heix", "hevc", "hevx", "mif1", "msf1", "heim", "heis", "avif"].includes(brand)) return "heic";
    }
    return null;
}

/**
 * The background image inside a parsed watchBackground property list:
 * the largest piece of data in it that is an image. Found by what the bytes
 * are rather than by key name, so a renamed key in a later macOS still works.
 */
export function imageIn(parsed: any): { bytes: Uint8Array; kind: ImageKind } | null {
    let best: { bytes: Uint8Array; kind: ImageKind } | null = null;
    const seen = new Set<any>();
    const walk = (v: any, depth: number) => {
        if (v == null || depth > 12) return;
        if (v instanceof Uint8Array) {
            const kind = imageKind(v);
            if (kind && (!best || v.length > best.bytes.length)) best = { bytes: v, kind };
            return;
        }
        if (typeof v !== "object" || seen.has(v)) return;
        seen.add(v);
        for (const child of Array.isArray(v) ? v : Object.values(v)) walk(child, depth + 1);
    };
    walk(parsed, 0);
    return best;
}

/** A background was set, changed or removed: the chat row Messages writes for it. */
export function isBackgroundChange(itemType: number, groupActionType: number): boolean {
    return itemType === 3 && (groupActionType === 4 || groupActionType === 7);
}

/** What Echo is told about one chat's background. */
export type BackgroundInfo = {
    chatGuid: string;
    /** Null: no background (never set, or removed). */
    id: string | null;
    /** Changes whenever the picture does; Echo refetches when it differs. */
    tag: string | null;
};

export function infoFor(chatGuid: string, ref: BackgroundRef | null, fileMtimeMs: number | null): BackgroundInfo {
    if (!ref || fileMtimeMs == null) return { chatGuid, id: null, tag: null };
    return { chatGuid, id: ref.id, tag: `${ref.id}:${ref.version}:${Math.floor(fileMtimeMs)}` };
}
