import type { RemoteEntry } from "./sftp-client";
export interface ExplorerDeps {
    title: string;
    remoteRoot: string;
    localRoot: string;
    list(remoteDir: string): Promise<RemoteEntry[]>;
    isIgnored(localPath: string): boolean;
    localExists(localPath: string): boolean;
    download(localPath: string, isDirectory: boolean): Promise<void>;
    upload(localPath: string, isDirectory: boolean): Promise<void>;
    deleteRemote(localPath: string): Promise<void>;
    diff(localPath: string): Promise<void>;
    open(localPath: string): Promise<void>;
}
export interface Key {
    name?: string;
    sequence?: string;
    ctrl?: boolean;
}
interface Row {
    name: string;
    kind: "parent" | "dir" | "link" | "file";
    size: number;
    modifyTime: number;
}
export declare const HELP = "\u2191\u2193/jk move  Enter open  \u2190/h back  d diff  D download  u upload  x delete  r refresh  q quit";
export declare class Explorer {
    private readonly deps;
    cwd: string;
    rows: Row[];
    selected: number;
    message: string;
    busy: boolean;
    done: boolean;
    private pending?;
    constructor(deps: ExplorerDeps, startDir?: string);
    load(dir?: string, keepSelection?: boolean): Promise<void>;
    localPathFor(row: Row): string;
    handleKey(key: Key): Promise<void>;
    render(width: number, height: number): string[];
    private move;
    private run;
    private confirm;
    private goParent;
    private refuseIgnored;
    private open;
    private download;
    private upload;
    private diff;
    private delete;
}
export {};
//# sourceMappingURL=explorer.d.ts.map