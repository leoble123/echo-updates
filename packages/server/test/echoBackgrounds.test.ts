// Run: node --experimental-sqlite --experimental-strip-types --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { backgroundFrom, watchFileFor, imageKind, imageIn, isBackgroundChange, infoFor } from "../src/server/services/echoBackgrounds/core.ts";

const props = [{
    LSMD: 1,
    backgroundProperties: {
        trabaid: "C8DB434B-C03A-49BC-BE8B-3D59D1B469F1",
        trabav: 800225180906877056n,
        trabapv: 1,
        trabar: "https://p165-content.icloud.com/x"
    },
    backgroundChannelGUID: "ABC"
}];

test("a chat's background is named by trabaid, versioned by trabav", () => {
    assert.deepEqual(backgroundFrom(props), { id: "C8DB434B-C03A-49BC-BE8B-3D59D1B469F1", version: "800225180906877056" });
    assert.deepEqual(backgroundFrom(props[0]), backgroundFrom(props), "a single dict as well as a list");
    assert.equal(backgroundFrom([{ LSMD: 1 }]), null, "no background");
    assert.equal(backgroundFrom(null), null);
    assert.equal(backgroundFrom([{ backgroundProperties: { trabaid: "../../etc/passwd" } }]), null, "never a path");
    assert.equal(backgroundFrom([{ backgroundProperties: { trabaid: "" } }]), null);
});

test("the flattened image is the -watchBackground file", () => {
    const names = ["C8DB434B-C03A-49BC-BE8B-3D59D1B469F1", "C8DB434B-C03A-49BC-BE8B-3D59D1B469F1-watchBackground", "other-watchBackground"];
    assert.equal(watchFileFor("C8DB434B-C03A-49BC-BE8B-3D59D1B469F1", names), "C8DB434B-C03A-49BC-BE8B-3D59D1B469F1-watchBackground");
    assert.equal(watchFileFor("c8db434b-c03a-49bc-be8b-3d59d1b469f1", names), "C8DB434B-C03A-49BC-BE8B-3D59D1B469F1-watchBackground");
    assert.equal(watchFileFor("MISSING", names), null);
});

const jpeg = (n: number) => { const b = new Uint8Array(n); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
const png = (n: number) => { const b = new Uint8Array(n); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return b; };
const heic = (n: number) => { const b = new Uint8Array(n); b.set([0, 0, 0, 0x18, ...Buffer.from("ftypheic")]); return b; };

test("images are told apart by their first bytes", () => {
    assert.equal(imageKind(jpeg(20)), "jpeg");
    assert.equal(imageKind(png(20)), "png");
    assert.equal(imageKind(heic(20)), "heic");
    assert.equal(imageKind(Buffer.from("bplist00 not an image")), null);
    assert.equal(imageKind(new Uint8Array(3)), null);
});

test("the background is the largest image in the property list, wherever it sits", () => {
    // Shaped like an NSKeyedArchiver archive: objects in a list, some data, some not.
    const parsed = {
        $archiver: "NSKeyedArchiver",
        $objects: ["$null", { thumb: jpeg(100) }, Buffer.from("some other data, not an image"), heic(5000), { nested: [png(800)] }],
        $top: { root: 1 }
    };
    const found = imageIn(parsed);
    assert.equal(found?.kind, "heic");
    assert.equal(found?.bytes.length, 5000);
    assert.equal(imageIn({ a: Buffer.from("nothing here at all") }), null);
    const loop: any = { a: jpeg(50) }; loop.self = loop;
    assert.equal(imageIn(loop)?.kind, "jpeg", "a self-referencing object doesn't hang");
});

test("set and removed rows are background changes; group photo rows aren't", () => {
    assert.equal(isBackgroundChange(3, 4), true);
    assert.equal(isBackgroundChange(3, 7), true);
    assert.equal(isBackgroundChange(3, 1), false, "group photo changed");
    assert.equal(isBackgroundChange(3, 2), false, "group photo removed");
    assert.equal(isBackgroundChange(0, 4), false);
});

test("Echo's tag changes when the picture does", () => {
    const ref = { id: "A1B2C3D4-0000", version: "7" };
    assert.deepEqual(infoFor("any;-;+1", null, null), { chatGuid: "any;-;+1", id: null, tag: null });
    assert.deepEqual(infoFor("any;-;+1", ref, null), { chatGuid: "any;-;+1", id: null, tag: null }, "not downloaded yet");
    const a = infoFor("any;-;+1", ref, 1000).tag;
    assert.notEqual(a, infoFor("any;-;+1", { ...ref, version: "8" }, 1000).tag);
    assert.notEqual(a, infoFor("any;-;+1", ref, 2000).tag);
});

test("an image in plutil's XML comes out as bytes the finder recognises", async t => {
    // These tests run before npm install in CI; this one needs the plist package.
    let plist: any;
    try {
        plist = (await import("plist")).default;
    } catch {
        t.skip("plist isn't installed here");
        return;
    }
    const jpg = Buffer.alloc(3000);
    jpg.set([0xff, 0xd8, 0xff, 0xe0]);
    // plutil wraps base64 across lines with tabs, as here.
    const b64 = jpg.toString("base64").replace(/(.{68})/g, "$1\n\t");
    const xml = `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>$archiver</key><string>NSKeyedArchiver</string>` +
        `<key>$objects</key><array><string>$null</string><dict><key>backgroundImageData</key><dict><key>CF$UID</key><integer>2</integer></dict></dict>` +
        `<data>\n\t${b64}\n\t</data></array></dict></plist>`;
    const found = imageIn(plist.parse(xml));
    assert.equal(found?.kind, "jpeg");
    assert.equal(found?.bytes.length, 3000);
});
