import type { MediaOutput } from "./types";

export type DglMediaKind = "image" | "video" | "avi" | "audio";
export type DglMediaPath = { root: string; path: string; label: string; kind: DglMediaKind };

// A dropped script opens as a draft, so media inputs let it bubble past them.
export function droppedDglScript(event: DragEvent): File | undefined {
    const files = event.dataTransfer?.files;
    return files?.length === 1 && /\.dgl$/i.test(files[0].name) ? files[0] : undefined;
}

function outputRelativePath(value: string, output?: MediaOutput): string | undefined {
    for (const directory of output?.paths ?? ["output"]) {
        if (directory === ".") {
            if (!value.startsWith("/") && !/^[a-z]:/i.test(value)) return value;
            continue;
        }
        const prefix = directory.endsWith("/") ? directory : directory + "/";
        const start = value.slice(0, prefix.length);
        if (output?.case_insensitive ? start.toLowerCase() === prefix.toLowerCase() : start === prefix) {
            return value.slice(prefix.length);
        }
    }
}

export function parseDglMediaPath(value: string, output?: MediaOutput): DglMediaPath | undefined {
    const label = value.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
    let root = "output";
    let path = outputRelativePath(label, output);
    if (path === undefined) {
        const match = /^(input|assets)\/(.+)$/.exec(label);
        if (!match) return;
        [, root, path] = match;
    }
    if (path.split("/").some((part) => !part || /[. ]$/.test(part) || /[:*?"<>|\x00-\x1f\x7f]/.test(part))) return;
    if (/\.avi$/i.test(path)) return { root, path, label, kind: "avi" };
    if (/\.(mp4|webm)$/i.test(path)) return { root, path, label, kind: "video" };
    if (/\.(png|jpe?g|gif|webp)$/i.test(path)) return { root, path, label, kind: "image" };
    if (/\.(wav|mp3|flac|ogg)$/i.test(path)) return { root, path, label, kind: "audio" };
}
