import type { Capabilities, Job, Recipe, MediaFile, ModelFile, ModelStatus, CatalogError, DglJob, DglJobInput, DglSourceInspection, DglModelSourceCheck, DglDownloadJob, DglExportResult, ProgressJob } from "./types";

function withBase(baseUrl: string, path: string): string {
    const base = String(baseUrl || window.location.pathname).trim().replace(/\/+$/, "");
    return `${base}${path}`;
}

const sessionKeys = new Map<string, string>();

function serverKeyScope(baseUrl: string): string {
    const base = new URL(withBase(baseUrl, "/"), window.location.href);
    if ((base.protocol !== "http:" && base.protocol !== "https:") || base.username || base.password || base.search || base.hash) {
        throw new Error("Enter an HTTP or HTTPS server URL.");
    }
    return "sdcpp-webui-server-key:" + base.href;
}

export function readServerApiKey(baseUrl: string): string {
    try {
        const scope = serverKeyScope(baseUrl);
        return sessionKeys.get(scope) ?? window.sessionStorage.getItem(scope) ?? "";
    } catch {
        return "";
    }
}

export function saveServerApiKey(baseUrl: string, input: string): void {
    const scope = serverKeyScope(baseUrl);
    const key = input.trim();
    if (key) new Headers({ Authorization: "Bearer " + key });
    sessionKeys.set(scope, key);
    try {
        if (key) window.sessionStorage.setItem(scope, key);
        else window.sessionStorage.removeItem(scope);
    } catch {
        // In-memory settings also work when browser storage is unavailable.
    }
}

function fetchServer(baseUrl: string, url: string, init?: RequestInit): Promise<Response> {
    const key = readServerApiKey(baseUrl);
    if (!key) return fetch(url, init);
    const headers = new Headers(init?.headers);
    headers.set("Authorization", "Bearer " + key);
    return fetch(url, { ...init, headers, redirect: "error" });
}

export function fetchServerMedia(url: string, init?: RequestInit): Promise<Response> {
    const target = new URL(url, window.location.href);
    if (target.origin !== window.location.origin) throw new Error("Media view requires a same-origin URL.");
    return fetchServer("", target.href, init);
}

async function fetchJson<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
    const response = await fetchServer(baseUrl, withBase(baseUrl, path), init);
    let payload: any = null;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }
    if (!response.ok) {
        throw new Error(
            (typeof payload?.error === "string" ? payload.error : payload?.error?.message) ||
            payload?.message || `HTTP ${response.status}`
        );
    }
    return payload as T;
}

export function getCapabilities(baseUrl: string): Promise<Capabilities> {
    return fetchJson<Capabilities>(baseUrl, "/sdcpp/v1/capabilities");
}

export function mediaViewUrl(root: string, path: string, revision = 0): string {
    const params = new URLSearchParams({ root, path });
    if (revision) params.set("v", String(revision));
    return withBase("", "/sdcpp/v1/view?" + params);
}

const mediaMetadataPath = "/sdcpp/v1/media/metadata";

export function inspectDglFile(file: Blob, signal?: AbortSignal): Promise<DglSourceInspection> {
    if (file.size > 256 * 1024 * 1024) {
        return Promise.reject(new Error("The file exceeds the 256 MiB DGL import limit."));
    }
    return fetchJson("", mediaMetadataPath, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
        signal,
    });
}

export function uploadMediaFile(file: File, signal?: AbortSignal): Promise<MediaFile> {
    if (file.size > 256 * 1024 * 1024) {
        return Promise.reject(new Error("The file exceeds the 256 MiB upload limit."));
    }
    return fetchJson("", "/sdcpp/v1/media/upload?" + new URLSearchParams({ name: file.name }), {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
        signal,
    });
}

export function inspectSavedDglMedia(viewUrl: string, signal?: AbortSignal): Promise<DglSourceInspection> {
    const params = new URL(viewUrl, window.location.href).search;
    return fetchJson("", mediaMetadataPath + params, { cache: "no-store", signal });
}

export function submitImageJob(baseUrl: string, body: unknown): Promise<Job> {
    return fetchJson<Job>(baseUrl, "/sdcpp/v1/img_gen", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
    });
}

export function submitVideoJob(baseUrl: string, body: unknown): Promise<Job> {
    return fetchJson<Job>(baseUrl, "/sdcpp/v1/vid_gen", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
    });
}

export function getJob<T extends ProgressJob = Job>(baseUrl: string, id: string, signal?: AbortSignal): Promise<T> {
    return fetchJson<T>(baseUrl, `/sdcpp/v1/jobs/${encodeURIComponent(id)}`, { cache: "no-store", signal });
}

export function cancelJob(baseUrl: string, id: string): Promise<Job> {
    return fetchJson<Job>(baseUrl, `/sdcpp/v1/jobs/${id}/cancel`, {
        method: "POST",
    });
}

export function getRecipes(baseUrl: string): Promise<{ recipes: Recipe[]; errors: CatalogError[] }> {
    return fetchJson(baseUrl, "/sdcpp/v1/recipes");
}
export function getModelFiles(baseUrl: string): Promise<{ files: ModelFile[]; errors: CatalogError[] }> {
    return fetchJson(baseUrl, "/sdcpp/v1/model-files");
}
export function getMediaFiles(baseUrl: string): Promise<{ files: MediaFile[] }> {
    return fetchJson(baseUrl, "/sdcpp/v1/media-files");
}
export function getModelStatus(baseUrl: string): Promise<ModelStatus> {
    return fetchJson(baseUrl, "/sdcpp/v1/models/status");
}
export function refreshModels(baseUrl: string): Promise<{ errors: CatalogError[] }> {
    return fetchJson(baseUrl, "/sdcpp/v1/models/refresh", { method: "POST" });
}

const dglPath = "/sdcpp/v1/dgl";

export function listDglScripts(): Promise<{ directory: string; scripts: string[] }> {
    return fetchJson("", dglPath + "/scripts", { cache: "no-store" });
}

export function listDglTemplates(): Promise<{ templates: string[] }> {
    return fetchJson("", dglPath + "/templates");
}

export function loadDglScript(name: string): Promise<{ source: string }> {
    return fetchJson("", dglPath + "/script?" + new URLSearchParams({ name }), { cache: "no-store" });
}

export function loadDglTemplate(id: string): Promise<{ source: string }> {
    return fetchJson("", dglPath + "/template?" + new URLSearchParams({ id }));
}

export function saveDglScript(name: string, source: string, previousSource?: string): Promise<{ name: string }> {
    return fetchJson("", dglPath + "/script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, source, previous_source: previousSource }),
    });
}

export function checkDglModels(source: string, signal?: AbortSignal): Promise<DglModelSourceCheck> {
    return fetchJson("", dglPath + "/models/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source }),
        signal,
    });
}

export function downloadDglModels(source: string, paths: string[]): Promise<DglDownloadJob> {
    return fetchJson("", dglPath + "/downloads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source, paths }),
    });
}

export function exportDglScript(baseUrl: string, mode: "img_gen" | "vid_gen", request: unknown): Promise<DglExportResult> {
    return fetchJson<DglExportResult>(baseUrl, dglPath + "/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, request }),
    });
}

export function submitDglJob(source: string, signal: AbortSignal, inputs?: Record<string, DglJobInput>): Promise<DglJob> {
    return fetchJson("", dglPath + "/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source, inputs }),
        signal,
    });
}
