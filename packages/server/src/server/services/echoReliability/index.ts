import { Server } from "@server";
import { FileSystem } from "@server/fileSystem";
import { EchoGuard } from "@server/services/echoGuard";
import { Readiness, SendTimes, readiness } from "./core";

/**
 * Echo's reliability report: how long sends are taking, and a read-only
 * check of the Mac settings that could take Echo offline. Shown on the
 * phone's Your Mac screen. It never changes anything on the Mac.
 */
export class EchoReliability {
    static sends = new SendTimes();

    private static cached: { at: number; items: Readiness[] } = null;

    static async readiness(): Promise<Readiness[]> {
        if (EchoReliability.cached && Date.now() - EchoReliability.cached.at < 10 * 60_000) return EchoReliability.cached.items;
        const run = (cmd: string) => FileSystem.execShellCommand(cmd).then(o => String(o ?? "")).catch((): string => "");
        const [pmset, battery, fileVault, autoLogin] = await Promise.all([
            run("/usr/bin/pmset -g"),
            run("/usr/bin/pmset -g batt"),
            run("/usr/bin/fdesetup status"),
            run("/usr/bin/defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser")
        ]);
        const items = readiness({
            pmset,
            battery,
            fileVault,
            autoLoginUser: autoLogin.trim() && !/does not exist/i.test(autoLogin) ? autoLogin.trim() : null,
            fullDisk: !!Server().hasDiskAccess,
            accessibility: !!Server().hasAccessibilityAccess,
            freeDiskGb: EchoGuard.lastReading?.freeDiskGb ?? null,
            helper: !!Server().privateApi?.helper,
            privateApiOn: !!Server().repo.getConfig("enable_private_api"),
            caffeinated: !!Server().caffeinate?.isCaffeinated
        });
        EchoReliability.cached = { at: Date.now(), items };
        return items;
    }
}
