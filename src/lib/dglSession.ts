export type DglDocumentKind = "draft" | "script" | "template";

export interface DglDocument {
    kind: DglDocumentKind;
    id: string;
}

export interface DglSession {
    document: DglDocument;
    source: string;
    cleanSource?: string;
    view: "form" | "script";
    formValues: [string, string | boolean | string[]][];
}

export function dglSessionKey(key: "open" | "workspace"): string {
    return `sdcpp-webui-dgl-${key}:${window.location.pathname.replace(/\/+$/, "")}`;
}

export function normalizeDglSession(value: unknown): DglSession | null {
    if (!value || typeof value !== "object") return null;
    const session = value as Partial<DglSession>;
    const document = session.document;
    if (!document || typeof document.id !== "string" || !document.id ||
        (document.kind !== "draft" && document.kind !== "script" && document.kind !== "template") ||
        typeof session.source !== "string" ||
        (session.cleanSource !== undefined && typeof session.cleanSource !== "string") ||
        (session.view !== "form" && session.view !== "script") ||
        !Array.isArray(session.formValues) ||
        !session.formValues.every((entry) => Array.isArray(entry) && entry.length === 2 &&
            typeof entry[0] === "string" && (typeof entry[1] === "string" || typeof entry[1] === "boolean" ||
                (Array.isArray(entry[1]) && entry[1].every((item: unknown) => typeof item === "string"))))) return null;
    return session as DglSession;
}
