<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { cancelJob, getCapabilities, getJob, getMediaFiles, getModelFiles, inspectDglFile, mediaViewUrl, listDglScripts, listDglTemplates, loadDglScript, loadDglTemplate, saveDglScript, submitDglJob } from "../lib/api";
import { canWriteDglFormValue, dglInputKey, hasDglNumberSpecifier, isDglFormValueStale, isDglListInput, isDglNumberListInput, parseDglForm, writeDglFormValue, prepareDglFormRun, readDglStringVariable, type DglForm, type DglFormInput, type DglMediaInput, type DglListInput, type DglModelInput, type DglNumberInput, type DglNumberListInput, type DglFormOutput, type DglFormValue } from "../lib/dglForm";
import { droppedDglScript, parseDglMediaPath, type DglMediaKind } from "../lib/dglMedia";
import { describeDglNumberRules, validateDglNumber } from "../lib/dglNumbers";
import { dglSessionKey, normalizeDglSession, type DglDocument, type DglDocumentKind, type DglSession } from "../lib/dglSession";
import { createStoredRef } from "../lib/settings";
import type { DglJob, DglSource, MediaFile, MediaOutput, ModelFile } from "../lib/types";
import AutosizeTextarea from "./AutosizeTextarea.vue";
import ChevronIcon from "./ChevronIcon.vue";
import DglFileTree from "./DglFileTree.vue";
import DglEditor from "./DglEditor.vue";
import DglNumberField from "./DglNumberField.vue";
import DglListField from "./DglListField.vue";
import DglMediaUpload from "./DglMediaUpload.vue";
import DglMediaFile from "./DglMediaFile.vue";
import DglModelSources from "./DglModelSources.vue";
import GeneratingCanvas from "./GeneratingCanvas.vue";
import DglResult from "./DglResult.vue";
import GenerationProgress from "./GenerationProgress.vue";
import GenerationScriptDialog from "./GenerationScriptDialog.vue";
import SearchableSelect from "./SearchableSelect.vue";
import UploadCard from "./UploadCard.vue";

const props = defineProps<{ active: boolean; pollIntervalMs: number; serverAuthRevision: number }>();
const emit = defineEmits<{ (event: "expand-image", src: string, alt: string): void }>();

const starter = '# version: 0.0.0\n\nfn main() {\n    return "Hello, DGL"\n}\n';
const session = createStoredRef<DglSession | null>(dglSessionKey("workspace"), null, normalizeDglSession, "sessionStorage");
const restored = session.value;
let reloadOpened = !!restored && restored.cleanSource === undefined && restored.document.kind !== "draft";
const directory = ref("");
const files = ref<string[]>([]);
const templates = ref<string[]>([]);
const templateError = ref("");
const fileSearch = ref("");
const source = ref(restored?.source ?? starter);
type LastDocument = { kind: "script" | "template"; id: string } | null;
// Older versions stored only a script name.
const lastOpened = createStoredRef<LastDocument>("sdcpp-webui-dgl-last-script", null, (value: unknown) => {
    if (typeof value === "string") return value ? { kind: "script", id: value } : null;
    const last = value as { kind?: unknown; id?: unknown } | null;
    return last && (last.kind === "script" || last.kind === "template") && typeof last.id === "string" && last.id ? { kind: last.kind, id: last.id } : null;
});
const opened = ref<DglDocument>(restored?.document ?? { kind: "draft", id: "untitled.dgl" });
const openedName = computed(() => opened.value.kind === "script" ? opened.value.id : "");
const openedTemplate = computed(() => opened.value.kind === "template" ? opened.value.id : "");
const cleanSource = ref(restored?.cleanSource ?? source.value);
const busy = ref(false);
const fileError = ref("");
const saveNameDialog = ref<HTMLDialogElement>();
const saveNameInput = ref<HTMLInputElement>();
const saveName = ref("");
const namingFile = ref(false);
const running = ref(false);
const cancelling = ref(false);
const runError = ref("");
const job = ref<DglJob | null>(null);
const resultDialog = ref<HTMLDialogElement>();
const resultDialogOpen = ref(false);
const editor = ref<InstanceType<typeof DglEditor>>();
const documentRevision = ref(0);
const preferredView = createStoredRef<DglSession["view"]>("sdcpp-webui-dgl-view", "form", (value: unknown) => value === "script" ? "script" : "form");
const view = ref<DglSession["view"]>(restored?.view ?? preferredView.value);
const formValues = ref(new Map<string, DglFormValue>(restored?.formValues));
type DglRunOutput = DglFormOutput & { before?: { file?: File; path?: string; label: string } };
const submittedRun = ref<{ revision: number; source: string; outputs?: DglRunOutput[] }>();
const runFileUrls = new Map<File, string>();
const modelFiles = ref<ModelFile[]>();
const modelFilesError = ref("");
let runAbort: AbortController | undefined;
const previewFiles = new Map<string, { file: File; url: string }>();

const mediaAllowed = ref(false);
const mediaOutput = ref<MediaOutput>();
const mediaEnabled = createStoredRef("sdcpp-webui-dgl-media-view", true, (value: unknown) => value !== false);
const canViewMedia = computed(() => props.active && mediaAllowed.value && mediaEnabled.value);
const outputRevision = ref(0);
const sectionOpen = createStoredRef("sdcpp-webui-dgl-sections", { scripts: true, templates: true }, (value: unknown) => {
    const state = value as { scripts?: unknown; templates?: unknown } | null;
    return { scripts: state?.scripts !== false, templates: state?.templates !== false };
});
const sidebarWidthLimits = { min: 200, max: 520 };
const sidebar = createStoredRef("sdcpp-webui-dgl-sidebar", { collapsed: false, width: 280 }, (value: unknown) => {
    const state = value as { collapsed?: unknown; width?: unknown } | null;
    const width = Number(state?.width);
    return {
        collapsed: state?.collapsed === true,
        width: Number.isFinite(width) ? Math.min(sidebarWidthLimits.max, Math.max(sidebarWidthLimits.min, Math.round(width))) : 280,
    };
});
const openFolderList = createStoredRef<string[]>("sdcpp-webui-dgl-folders", [], (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const openFolders = computed(() => new Set(openFolderList.value));
const sidebarResizing = ref(false);
const scriptsExpanded = computed(() => sectionOpen.value.scripts || !!searchTerm.value);
const templatesExpanded = computed(() => sectionOpen.value.templates || !!searchTerm.value);
const uploadPreviews = ref(new Map<string, string>());
const searchTerm = computed(() => fileSearch.value.trim().toLowerCase());
const visibleFiles = computed(() => files.value.filter((file) => file.toLowerCase().includes(searchTerm.value)));
const visibleTemplates = computed(() => templates.value.filter((template) => template.toLowerCase().includes(searchTerm.value)));
const modified = computed(() => source.value !== cleanSource.value);
const formState = computed<{ form?: DglForm; error?: string }>(() => {
    try {
        return { form: parseDglForm(source.value) ?? undefined };
    } catch (error) {
        return { error: describeError(error) };
    }
});
const form = computed(() => formState.value.form);
const showForm = computed(() => view.value === "form" && !!form.value);
const currentRun = computed(() => submittedRun.value?.revision === documentRevision.value ? submittedRun.value : undefined);
const showRun = computed(() => !showForm.value || !!currentRun.value);
const mediaUploads = ref(0);
const canRun = computed(() => !busy.value && !running.value && !mediaUploads.value && !!source.value.trim());
const modelInputs = computed(() => form.value?.inputs.filter((input): input is DglModelInput | DglListInput => input.type === "model") ?? []);
const modelInputPaths = computed(() => modelInputs.value.flatMap((input) => isDglListInput(input) ? listValue(input) : [String(fieldValue(input))]));
const knownModelPaths = computed(() => modelFiles.value?.flatMap((file) => file.path ? [file.path] : []));
const modelSources = ref<InstanceType<typeof DglModelSources>>();
const textInputs = computed(() => form.value?.inputs.filter((input) => input.type === "text" || input.type === "textarea" || input.type === "file"
    || isMediaInput(input) || (isDglListInput(input) && input.type !== "model")) ?? []);
const hasMediaInputs = computed(() => textInputs.value.some((input) => isMediaInput(input) || isDglListInput(input)));
const mediaFiles = ref<MediaFile[]>();
const mediaFilesError = ref("");
const paramInputs = computed(() => form.value?.inputs.filter((input) => ((input.type === "integer" || input.type === "number") && !isDglNumberListInput(input)) || input.type === "checkbox"
    || input.type === "select" || input.type === "sampler" || input.type === "scheduler") ?? []);
const samplerNames = ref<string[]>([]);
const schedulerNames = ref<string[]>([]);
const firstTextarea = computed(() => textInputs.value.find((input) => input.type === "textarea"));
const fieldErrors = computed(() => {
    const errors = new Map<string, string>();
    for (const input of paramInputs.value) {
        if (input.type !== "integer" && input.type !== "number") continue;
        try {
            validateDglNumber(input.type, String(fieldValue(input)), input.rules, input.label);
        } catch (error) {
            errors.set(dglInputKey(input), describeError(error));
        }
    }
    return errors;
});
const canRunForm = computed(() => canRun.value && !fieldErrors.value.size);
const canCancelRun = computed(() => running.value && !cancelling.value && !!job.value?.id && !job.value.cancel_requested
    && (job.value.status === "queued" || job.value.status === "generating"));
const formResult = computed(() => {
    const result = currentRun.value?.outputs && job.value?.status === "completed" ? job.value.result : null;
    return result && (currentRun.value!.outputs!.length || runResult.value) ? result : null;
});
const savedPaths = computed(() => {
    const run = currentRun.value;
    const result = run && job.value?.status === "completed" ? job.value.result : null;
    const paths: Record<string, string> = {};
    if (!run || !result) return paths;
    const values = new Map<string, string>();
    for (const output of result.outputs) {
        if (typeof output.value === "string") values.set(output.name, output.value);
    }
    const fields = new Map<string, string>();
    for (const output of run.outputs ?? []) {
        if (output.binding === "file") fields.set(output.name, output.result ?? output.name);
    }
    for (const name of values.keys()) {
        if (!fields.has(name)) fields.set(name, name);
    }
    for (const [variable, field] of fields) {
        const value = values.get(field);
        const literal = readDglStringVariable(run.source, variable);
        if (value !== undefined && literal !== undefined) paths[literal] = value;
    }
    return paths;
});
const resultFields = computed(() => currentRun.value?.outputs?.map((output) =>
    output.binding === "file" ? { ...output, path: savedPaths.value[output.path] ?? output.path } : output));
const outputFiles = computed(() => {
    const files: Record<string, { url: string; kind: DglMediaKind; compareUrl?: string; compareKind?: DglMediaKind; compareLabel?: string }> = {};
    if (!mediaAllowed.value) return files;
    const visual = (kind: DglMediaKind) => kind === "avi" ? "video" : kind;
    for (const output of currentRun.value?.outputs ?? []) {
        if (output.binding !== "file") continue;
        const path = savedPaths.value[output.path] ?? (hasDglNumberSpecifier(output.path) ? undefined : output.path);
        const file = path === undefined ? undefined : parseDglMediaPath(path, mediaOutput.value);
        if (!file) continue;
        const before = output.before;
        let compareUrl: string | undefined;
        let compareKind: DglMediaKind | undefined;
        if (before?.file) {
            compareUrl = runFileUrls.get(before.file);
            compareKind = runFileKind(before.file);
        } else if (before?.path) {
            const source = parseDglMediaPath(before.path, mediaOutput.value);
            if (source && (source.kind === "image" || source.kind === "video" || source.kind === "avi")) {
                compareUrl = mediaViewUrl(source.root, source.path, source.root === "output" ? outputRevision.value : 0);
                compareKind = source.kind;
            }
        }
        if (!compareKind || file.kind === "audio" || visual(compareKind) !== visual(file.kind)) compareUrl = compareKind = undefined;
        files[output.name] = { url: mediaViewUrl(file.root, file.path, outputRevision.value), kind: file.kind, compareUrl, compareKind, compareLabel: before?.label };
    }
    return files;
});
// The AVI preview reads byte ranges from the server, so local AVI files cannot be compared.
function runFileKind(file: File): DglMediaKind | undefined {
    if (file.type.startsWith("image/")) return "image";
    if (file.type.startsWith("video/") && file.type !== "video/x-msvideo" && file.type !== "video/avi") return "video";
}
function savedMediaUrl(path: string): string | undefined {
    if (!mediaAllowed.value) return;
    const file = parseDglMediaPath(path, mediaOutput.value);
    return file && file.kind !== "audio" ? mediaViewUrl(file.root, file.path, outputRevision.value) : undefined;
}

const outputPlaceholder = computed(() => {
    const labels = form.value?.outputs.map((output) => output.label) ?? [];
    return labels.length ? labels.join(", ") : "Results";
});
const generatingLabel = computed(() => {
    if (job.value?.status === "queued") return "Waiting in queue";
    const output = form.value?.outputs.find((item) => item.binding === "file");
    const kind = output?.binding === "file" ? parseDglMediaPath(output.path, mediaOutput.value)?.kind : undefined;
    return kind === "image" ? "Creating image" : kind === "video" || kind === "avi" ? "Creating video" : "Running script";
});
const generatingRatio = computed(() => {
    const size = (name: string) => {
        const input = form.value?.inputs.find((item) => item.name === name && item.type === "integer");
        return input && input.type === "integer" ? Number(fieldValue(input)) : NaN;
    };
    const ratio = size("width") / size("height");
    return Number.isFinite(ratio) && ratio > 0 ? Math.min(Math.max(ratio, 0.25), 4) : 1;
});
const runResult = computed(() => {
    const result = job.value?.status === "completed" ? job.value.result : null;
    return result && (result.outputs.length || result.media.length) ? result : null;
});

function describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

async function fileAction(action: () => Promise<void>): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    fileError.value = "";
    try {
        await action();
    } catch (error) {
        fileError.value = describeError(error);
    } finally {
        busy.value = false;
    }
}

function setDocument(id: string, text: string, kind: DglDocumentKind, replaceEditor = true): void {
    reloadOpened = false;
    source.value = text;
    cleanSource.value = text;
    opened.value = { kind, id };
    if (kind === "script" || kind === "template") lastOpened.value = { kind, id };
    if (replaceEditor) {
        documentRevision.value += 1;
        formValues.value.clear();
        // A script without a form opens in Script view, so adding its first annotation does not hide the editor.
        view.value = form.value ? preferredView.value : "script";
    }
}

function setView(next: DglSession["view"]): void {
    view.value = next;
    preferredView.value = next;
}

function setField(input: DglFormInput, value: DglFormValue): void {
    formValues.value.set(dglInputKey(input), value);
    const next = writeDglFormValue(source.value, input, value);
    if (next !== source.value) source.value = next;
}

function fieldValue(input: Exclude<DglFormInput, { type: "file" }>): string | boolean {
    const value = formValues.value.get(dglInputKey(input));
    if (typeof value === "string" || typeof value === "boolean") return value;
    return typeof input.defaultValue === "string" || typeof input.defaultValue === "boolean" ? input.defaultValue : "";
}

function listValue(input: DglListInput | DglNumberListInput): string[] {
    const value = formValues.value.get(dglInputKey(input));
    return Array.isArray(value) ? value : input.defaultValue;
}

function listPair(input: DglListInput): DglNumberListInput | undefined {
    const pair = input.pair && form.value?.inputs.find((field) => field.name === input.pair);
    return pair && isDglNumberListInput(pair) ? pair : undefined;
}

function setList(input: DglListInput, items: string[], values: string[] | undefined): void {
    // Both lists go into one source edit, and only when both serialize: the script must never hold mismatched counts.
    const pair = values ? listPair(input) : undefined;
    formValues.value.set(dglInputKey(input), items);
    if (pair && values) formValues.value.set(dglInputKey(pair), values);
    if (!canWriteDglFormValue(input, items) || (pair && values && !canWriteDglFormValue(pair, values))) return;
    let next = writeDglFormValue(source.value, input, items);
    if (pair && values) next = writeDglFormValue(next, pair, values);
    if (next !== source.value) source.value = next;
}

function listOptions(input: DglListInput): (current: string) => { value: string; label: string }[] {
    return input.type === "model" ? (current) => modelOptions(input, current) : (current) => mediaOptions(input.type as DglMediaInput["type"], current);
}

function listPreview(input: DglListInput) {
    return input.type === "model" ? undefined : (path: string, label: string) => mediaPreview(input.type as DglMediaInput["type"], path, label);
}

function numberHint(input: DglFormInput): string {
    return input.type === "integer" || input.type === "number" ? describeDglNumberRules(input.type, input.rules) : "";
}

function setSidebarCollapsed(collapsed: boolean): void {
    sidebar.value = { ...sidebar.value, collapsed };
}

function folderKeys(scope: string, items: string[]): string[] {
    const keys = new Set<string>();
    for (const item of items) {
        const slash = item.lastIndexOf("/");
        if (slash >= 0) keys.add(scope + ":" + item.slice(0, slash));
    }
    return [...keys];
}

function setAllExpanded(expanded: boolean): void {
    sectionOpen.value = { scripts: expanded, templates: expanded };
    openFolderList.value = expanded ? [...folderKeys("scripts", files.value), ...folderKeys("templates", templates.value)] : [];
}

function toggleFolder(key: string): void {
    const list = openFolderList.value;
    openFolderList.value = list.includes(key) ? list.filter((item) => item !== key) : [...list, key];
}

function revealFolder(scope: string, id: string): void {
    const slash = id.lastIndexOf("/");
    const key = scope + ":" + id.slice(0, slash);
    if (slash >= 0 && !openFolderList.value.includes(key)) openFolderList.value = [...openFolderList.value, key];
}

function startSidebarResize(event: PointerEvent): void {
    const handle = event.currentTarget as HTMLElement;
    const startX = event.clientX;
    const startWidth = sidebar.value.width;
    handle.setPointerCapture(event.pointerId);
    sidebarResizing.value = true;
    const move = (moved: PointerEvent) => {
        const width = Math.min(sidebarWidthLimits.max, Math.max(sidebarWidthLimits.min, startWidth + moved.clientX - startX));
        sidebar.value = { ...sidebar.value, width: Math.round(width) };
    };
    const stop = () => {
        sidebarResizing.value = false;
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", stop);
        handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
}

function resizeSidebarByKey(event: KeyboardEvent): void {
    const step = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0;
    if (!step) return;
    event.preventDefault();
    const width = Math.min(sidebarWidthLimits.max, Math.max(sidebarWidthLimits.min, sidebar.value.width + step));
    sidebar.value = { ...sidebar.value, width };
}

function uploadedFile(input: DglFormInput): File | undefined {
    const value = formValues.value.get(dglInputKey(input));
    return value instanceof File ? value : undefined;
}

function selectFormFile(input: DglFormInput, files: FileList): void {
    const file = files[0];
    if (file) formValues.value.set(dglInputKey(input), file);
}

function nextName(stem: string): string {
    let next = stem + ".dgl";
    for (let count = 2; files.value.some((file) => file.toLowerCase() === next.toLowerCase()); ++count) {
        next = stem + "-" + count + ".dgl";
    }
    return next;
}

function refreshFiles(restoreLast = false): Promise<void> {
    return fileAction(async () => {
        const [scripts, catalog] = await Promise.allSettled([listDglScripts(), listDglTemplates()]);
        templates.value = catalog.status === "fulfilled" ? catalog.value.templates : [];
        templateError.value = catalog.status === "rejected" ? describeError(catalog.reason) : "";
        if (scripts.status === "rejected") throw scripts.reason;
        directory.value = scripts.value.directory;
        files.value = scripts.value.scripts;
        if (reloadOpened && !modified.value && opened.value.kind !== "draft") {
            const { id, kind } = opened.value;
            const revision = documentRevision.value;
            const response = await (kind === "script" ? loadDglScript(id) : loadDglTemplate(id));
            if (documentRevision.value === revision) setDocument(id, response.source, kind, false);
            return;
        }
        const last = lastOpened.value;
        if (restoreLast && !session.value && last && opened.value.kind === "draft" && !modified.value) {
            if ((last.kind === "script" ? files.value : templates.value).includes(last.id)) {
                const revision = documentRevision.value;
                const response = await (last.kind === "script" ? loadDglScript(last.id) : loadDglTemplate(last.id));
                if (documentRevision.value === revision) setDocument(last.id, response.source, last.kind);
                return;
            }
            lastOpened.value = null;
        }
        if (!session.value && opened.value.kind === "draft" && !modified.value && opened.value.id === "untitled.dgl") {
            setDocument(nextName("untitled"), source.value, "draft");
        }
    });
}

function mayReplaceDocument(): boolean {
    return !modified.value || window.confirm("Discard unsaved changes?");
}

function openImportedDraft(script: DglSource, name: string): boolean {
    if (!mayReplaceDocument()) return false;
    const stem = name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[.-]+|[.-]+$/g, "");
    fileError.value = "";
    resultDialog.value?.close();
    setDocument(nextName(stem || "imported"), script.source, "draft");
    cleanSource.value = "";
    void nextTick(() => editor.value?.focus());
    return true;
}

defineExpose({ openImportedDraft });

const scriptDialog = ref<InstanceType<typeof GenerationScriptDialog>>();
const dropMessage = ref("");
const dropFailed = ref(false);
let dropRequest: AbortController | undefined;

function onFileDragover(event: DragEvent): void {
    if (!event.defaultPrevented && event.dataTransfer?.types.includes("Files")) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
    }
}

async function onFileDrop(event: DragEvent): Promise<void> {
    const files = event.dataTransfer?.files;
    if (event.defaultPrevented || !files?.length) return;
    event.preventDefault();
    dropRequest?.abort();
    dropFailed.value = false;
    if (files.length !== 1) {
        dropMessage.value = "Drop a single file to open its DGL script.";
        dropFailed.value = true;
        return;
    }
    const file = files[0];
    const request = new AbortController();
    dropRequest = request;
    dropMessage.value = "Reading the DGL script…";
    try {
        const report = droppedDglScript(event)
            ? { status: "found" as const, source: await file.text() }
            : await inspectDglFile(file, request.signal);
        if (request.signal.aborted) return;
        dropMessage.value = report.status === "found" ? ""
            : report.status === "invalid" ? "The embedded DGL script in this file is damaged."
                : report.status === "unsupported" ? "Drop a .dgl file or an image or video that contains a DGL script."
                    : "This file has no embedded DGL script.";
        dropFailed.value = report.status !== "found";
        if (report.status === "found") openImportedDraft(report, file.name);
    } catch (error) {
        if (request.signal.aborted) return;
        dropMessage.value = error instanceof Error ? error.message : String(error);
        dropFailed.value = true;
    }
}

function newScript(): void {
    if (!mayReplaceDocument()) return;
    fileError.value = "";
    setDocument(nextName("untitled"), starter, "draft");
    void nextTick(() => editor.value?.focus());
}

function openScript(file: string): Promise<void> | undefined {
    if (file === openedName.value || !mayReplaceDocument()) return;
    return fileAction(async () => {
        const revision = documentRevision.value;
        const response = await loadDglScript(file);
        if (documentRevision.value === revision) setDocument(file, response.source, "script");
    });
}

function openTemplate(id: string): Promise<void> | undefined {
    if (id === openedTemplate.value || !mayReplaceDocument()) return;
    return fileAction(async () => {
        const revision = documentRevision.value;
        const response = await loadDglTemplate(id);
        if (documentRevision.value === revision) setDocument(id, response.source, "template");
    });
}

function showSaveAs(): void {
    if (busy.value || !saveNameDialog.value) return;
    fileError.value = "";
    const path = opened.value.id;
    const stem = path.slice(0, -".dgl".length);
    saveName.value = openedName.value ? nextName(stem + "-copy") : openedTemplate.value ? nextName(stem) : path;
    saveNameDialog.value.showModal();
    namingFile.value = true;
    void nextTick(() => saveNameInput.value?.select());
}

function saveScript(requested: string): Promise<void> | undefined {
    const path = requested === openedName.value ? requested : requested.trim();
    if (!path) return;
    const target = path.endsWith(".dgl") ? path : path + ".dgl";
    return fileAction(async () => {
        const text = source.value;
        const revision = documentRevision.value;
        const saved = await saveDglScript(target, text, target === openedName.value ? cleanSource.value : undefined);
        if (!files.value.includes(saved.name)) files.value = [...files.value, saved.name].sort();
        if (documentRevision.value === revision) setDocument(saved.name, text, "script", false);
        saveNameDialog.value?.close();
    });
}

function saveCurrentScript(): void {
    if (openedName.value) void saveScript(openedName.value);
    else showSaveAs();
}

function editKeydown(event: KeyboardEvent): void {
    if (!(event.ctrlKey || event.metaKey)) return;
    if (event.key === "Enter") {
        event.preventDefault();
        void runScript();
    }
    if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (event.shiftKey) showSaveAs();
        else saveCurrentScript();
    }
}

function showRunResult(): void {
    if (!resultDialog.value) return;
    resultDialog.value.showModal();
    resultDialogOpen.value = true;
}

async function runScript(): Promise<void> {
    if (!canRun.value || (showForm.value && !canRunForm.value)) return;
    resultDialog.value?.close();
    const abort = new AbortController();
    const currentForm = showForm.value ? form.value : undefined;
    const script = source.value;
    for (const url of runFileUrls.values()) URL.revokeObjectURL(url);
    runFileUrls.clear();
    submittedRun.value = {
        revision: documentRevision.value,
        source: script,
        outputs: currentForm?.outputs.map((output): DglRunOutput => {
            if (output.binding !== "file") return output;
            const submitted = (name: string) => {
                const input = currentForm.inputs.find((field) => field.name === name);
                const value = input && formValues.value.get(dglInputKey(input));
                return { input, value: value ?? (input && "defaultValue" in input ? input.defaultValue : undefined) };
            };
            const path = submitted(output.name).value;
            const result: DglRunOutput = typeof path === "string" ? { ...output, path } : { ...output };
            if (output.compare) {
                const { input, value } = submitted(output.compare);
                const label = input?.label ?? output.compare;
                if (value instanceof File) {
                    if (runFileKind(value) && !runFileUrls.has(value)) runFileUrls.set(value, URL.createObjectURL(value));
                    result.before = { file: value, label };
                } else {
                    const beforePath = typeof value === "string" ? value : Array.isArray(value) ? value[0] : readDglStringVariable(script, output.compare);
                    if (beforePath) result.before = { path: beforePath, label };
                }
            }
            return result;
        }),
    };
    runAbort = abort;
    running.value = true;
    job.value = null;
    runError.value = "";
    try {
        const request = currentForm ? await prepareDglFormRun(script, currentForm, formValues.value) : { source: script };
        let status = await submitDglJob(request.source, abort.signal, request.inputs);
        while (!abort.signal.aborted) {
            job.value = status;
            if (status.status !== "queued" && status.status !== "generating") break;
            await new Promise((resolve) => window.setTimeout(resolve, props.pollIntervalMs));
            if (!abort.signal.aborted) status = await getJob<DglJob>("", status.id, abort.signal);
        }
        if (!abort.signal.aborted && status.status === "completed") outputRevision.value += 1;
    } catch (error) {
        if (!abort.signal.aborted) runError.value = describeError(error);
    } finally {
        running.value = false;
        // A run can download declared models when the server enables automatic downloads.
        reloadModelFiles();
        void modelSources.value?.refresh();
    }
}

async function cancelRun(): Promise<void> {
    const id = job.value?.id;
    if (!id || !canCancelRun.value) return;
    cancelling.value = true;
    try {
        const status = await cancelJob("", id) as DglJob;
        if (job.value?.id === id) job.value = status;
    } catch (error) {
        if (job.value?.id === id) runError.value = describeError(error);
    } finally {
        cancelling.value = false;
    }
}

watch(formValues, (values) => {
    const next = new Map<string, string>();
    for (const [key, value] of values) {
        if (!(value instanceof File) || !value.type.startsWith("image/")) continue;
        const current = previewFiles.get(key);
        next.set(key, current?.file === value ? current.url : URL.createObjectURL(value));
    }
    for (const [key, { url }] of previewFiles) {
        if (next.get(key) !== url) URL.revokeObjectURL(url);
    }
    previewFiles.clear();
    for (const [key, url] of next) previewFiles.set(key, { file: values.get(key) as File, url });
    uploadPreviews.value = next;
}, { deep: true });

watch(form, (current) => {
    const inputs = new Map(current?.inputs.map((input) => [dglInputKey(input), input]));
    for (const [key, value] of formValues.value) {
        const input = inputs.get(key);
        if (!input || isDglFormValueStale(input, value)) formValues.value.delete(key);
    }
});

watch([opened, source, cleanSource, view, formValues], () => {
    session.value = {
        document: opened.value,
        source: source.value,
        cleanSource: modified.value ? cleanSource.value : undefined,
        view: view.value,
        formValues: Array.from(formValues.value).filter((entry): entry is [string, string | boolean | string[]] =>
            typeof entry[1] === "string" || typeof entry[1] === "boolean" || Array.isArray(entry[1])),
    };
}, { deep: true, flush: "post" });

watch(() => props.serverAuthRevision, (revision) => {
    mediaAllowed.value = false;
    mediaOutput.value = undefined;
    void refreshFiles(true);
    void getCapabilities("").then((response) => {
        if (props.serverAuthRevision !== revision) return;
        mediaAllowed.value = response.media_view === true;
        samplerNames.value = (response.samplers ?? []).filter((name) => name !== "default");
        schedulerNames.value = (response.schedulers ?? []).filter((name) => name !== "default");
        mediaOutput.value = response.media_output;
    }, () => {});
}, { immediate: true });
onBeforeUnmount(() => {
    runAbort?.abort();
    dropRequest?.abort();
    for (const { url } of previewFiles.values()) URL.revokeObjectURL(url);
    for (const url of runFileUrls.values()) URL.revokeObjectURL(url);
});

function choiceOptions(input: DglFormInput): string[] {
    if (input.type !== "select" && input.type !== "sampler" && input.type !== "scheduler") return [];
    const options = input.type === "select" ? input.options ?? [] : input.type === "sampler" ? samplerNames.value : schedulerNames.value;
    const current = String(fieldValue(input));
    return options.includes(current) ? options : [current, ...options];
}

function isMediaInput(input: DglFormInput): input is DglMediaInput {
    return input.binding === "variable" && (input.type === "image" || input.type === "video" || input.type === "audio") && !isDglListInput(input);
}

function mediaOptions(kind: DglMediaInput["type"], current: string): { value: string; label: string }[] {
    const options = (mediaFiles.value ?? [])
        .filter((file) => file.kind === kind)
        .map((file) => ({ value: `${file.root}/${file.path}`, label: `${file.root}/${file.path}` }));
    if (current && !options.some((option) => option.value === current)) options.unshift({ value: current, label: current });
    return options;
}

function trackMediaUpload(active: boolean): void {
    mediaUploads.value = Math.max(0, mediaUploads.value + (active ? 1 : -1));
}

function mediaFilePath(file: MediaFile): string {
    return `${file.root}/${file.path}`;
}

function addMediaFiles(files: MediaFile[]): void {
    const known = new Set((mediaFiles.value ?? []).map(mediaFilePath));
    const added = files.filter((file) => !known.has(mediaFilePath(file)));
    if (added.length) mediaFiles.value = [...(mediaFiles.value ?? []), ...added];
}

function setUploadedMedia(input: DglMediaInput, files: MediaFile[]): void {
    addMediaFiles(files);
    if (files[0]) setField(input, mediaFilePath(files[0]));
}

function listUploadLimit(input: DglListInput): number | undefined {
    return input.max === undefined ? undefined : Math.max(0, input.max - listValue(input).length);
}

function appendUploadedMedia(input: DglListInput, files: MediaFile[]): void {
    addMediaFiles(files);
    const pair = listPair(input);
    const items = [...listValue(input), ...files.map(mediaFilePath)];
    if (input.max !== undefined) items.length = Math.min(items.length, input.max);
    const values = pair && listValue(pair).slice(0, listValue(input).length);
    while (values && values.length < items.length) values.push(pair!.itemDefault);
    setList(input, items, values);
}

function mediaPreview(kind: DglMediaInput["type"], path: string, label: string) {
    if (!mediaAllowed.value) return;
    const file = parseDglMediaPath(path, mediaOutput.value);
    if (!file || (file.kind === "avi" ? "video" : file.kind) !== kind) return;
    return { url: mediaViewUrl(file.root, file.path, file.root === "output" ? outputRevision.value : 0), kind: file.kind, label, path: file.label };
}

function modelOptions(input: DglFormInput, current = String(fieldValue(input as Exclude<DglFormInput, { type: "file" }>))): { value: string; label: string }[] {
    const categories = input.type === "model" ? input.categories : undefined;
    const options = (modelFiles.value ?? [])
        .filter((file) => file.path && (!categories || categories.includes(file.category)))
        .map((file) => ({ value: file.path!, label: file.name || file.id }));
    if (current && !options.some((option) => option.value === current)) options.unshift({ value: current, label: current });
    return options;
}

watch(opened, (current) => {
    if (current.kind === "template") revealFolder("templates", current.id);
    else if (current.kind === "script") revealFolder("scripts", current.id);
}, { immediate: true });

watch([hasMediaInputs, mediaAllowed, () => props.serverAuthRevision], ([needed, allowed]) => {
    if (!needed || !allowed) return;
    mediaFilesError.value = "";
    void getMediaFiles("").then((response) => { mediaFiles.value = response.files; },
        (error) => { mediaFilesError.value = describeError(error); });
}, { immediate: true });

function reloadModelFiles(): void {
    if (!modelInputs.value.length) return;
    modelFilesError.value = "";
    void getModelFiles("").then((response) => { modelFiles.value = response.files; },
        (error) => { modelFilesError.value = describeError(error); });
}

watch([modelInputs, () => props.serverAuthRevision], reloadModelFiles, { immediate: true });
</script>

<template>
    <main class="dgl-workspace" :class="{ 'dgl-workspace--resizing': sidebarResizing }" :style="{ '--dgl-sidebar-width': sidebar.collapsed ? '48px' : sidebar.width + 'px' }" aria-label="DGL workspace" @dragover="onFileDragover" @drop="onFileDrop">
        <aside class="panel dgl-files" :class="{ 'dgl-files--collapsed': sidebar.collapsed }" aria-label="Scripts and templates">
            <div v-if="sidebar.collapsed" class="dgl-rail">
                <button class="btn-ghost dgl-icon-btn" type="button" title="Show scripts" aria-label="Show scripts" :aria-expanded="false" @click="setSidebarCollapsed(false)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                        <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /><path d="m13 10 2 2-2 2" />
                    </svg>
                </button>
                <button class="btn-ghost dgl-icon-btn" type="button" :disabled="busy" title="New script" aria-label="New script" @click="newScript">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false">
                        <path d="M12 5v14" /><path d="M5 12h14" />
                    </svg>
                </button>
            </div>
            <template v-else>
                <div class="dgl-files__head">
                    <div class="dgl-heading">
                        <h1>DGL scripts</h1>
                        <div class="dgl-heading__actions">
                            <button class="btn-ghost dgl-icon-btn" type="button" :disabled="busy" title="Reload the script list" aria-label="Reload the script list" @click="refreshFiles()">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                                    <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" /><path d="M21 3v5h-5" />
                                </svg>
                            </button>
                            <button class="btn-secondary dgl-btn-sm" type="button" :disabled="busy" @click="newScript">New</button>
                            <button class="btn-ghost dgl-icon-btn" type="button" title="Hide scripts" aria-label="Hide scripts" :aria-expanded="true" @click="setSidebarCollapsed(true)">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                                    <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /><path d="m15 10-2 2 2 2" />
                                </svg>
                            </button>
                        </div>
                    </div>
                    <code class="dgl-directory" :title="directory">{{ directory }}</code>
                    <div v-if="files.length || templates.length" class="dgl-file-tools">
                        <input v-model="fileSearch" class="dgl-file-search" type="search"
                            placeholder="Search scripts and templates" aria-label="Search scripts and templates" @keydown.esc="fileSearch = ''" />
                        <button class="btn-ghost dgl-icon-btn" type="button" title="Expand all" aria-label="Expand all" @click="setAllExpanded(true)">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                                <path d="m7 15 5 5 5-5" /><path d="m7 9 5-5 5 5" />
                            </svg>
                        </button>
                        <button class="btn-ghost dgl-icon-btn" type="button" title="Collapse all" aria-label="Collapse all" @click="setAllExpanded(false)">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                                <path d="m7 20 5-5 5 5" /><path d="m7 4 5 5 5-5" />
                            </svg>
                        </button>
                    </div>
                </div>
                <div class="dgl-files__lists">
                    <section class="dgl-file-group">
                        <button class="dgl-file-group__toggle" type="button" :aria-expanded="scriptsExpanded" @click="sectionOpen = { ...sectionOpen, scripts: !sectionOpen.scripts }">
                            <ChevronIcon class="dgl-file-group__chevron" />
                            <h2>My scripts</h2>
                            <span class="dgl-file-group__count">{{ searchTerm ? visibleFiles.length + ' / ' : '' }}{{ files.length }}</span>
                        </button>
                        <template v-if="scriptsExpanded">
                            <DglFileTree v-if="visibleFiles.length" :items="visibleFiles" :current="openedName" :open-folders="openFolders" scope="scripts"
                                :expand-all="!!searchTerm" :disabled="busy" @open="openScript" @toggle-folder="toggleFolder" />
                            <p v-else-if="!busy && !fileError" class="dgl-files__empty">{{ files.length ? 'No matching scripts.' : 'No saved scripts.' }}</p>
                        </template>
                    </section>
                    <section v-if="templates.length || templateError" class="dgl-file-group">
                        <button class="dgl-file-group__toggle" type="button" :aria-expanded="templatesExpanded" @click="sectionOpen = { ...sectionOpen, templates: !sectionOpen.templates }">
                            <ChevronIcon class="dgl-file-group__chevron" />
                            <h2>Templates</h2>
                            <span class="dgl-file-group__count">{{ searchTerm ? visibleTemplates.length + ' / ' : '' }}{{ templates.length }}</span>
                        </button>
                        <template v-if="templatesExpanded">
                            <p v-if="templateError" class="status-message status-message--error" role="alert">{{ templateError }}</p>
                            <DglFileTree v-else-if="visibleTemplates.length" :items="visibleTemplates" :current="openedTemplate" :open-folders="openFolders" scope="templates"
                                :expand-all="!!searchTerm" :disabled="busy" @open="openTemplate" @toggle-folder="toggleFolder" />
                            <p v-else class="dgl-files__empty">No matching templates.</p>
                        </template>
                    </section>
                </div>
                <div class="dgl-files__resize" role="separator" aria-orientation="vertical" aria-label="Resize the script list" tabindex="0"
                    :aria-valuenow="sidebar.width" :aria-valuemin="sidebarWidthLimits.min" :aria-valuemax="sidebarWidthLimits.max"
                    @pointerdown.prevent="startSidebarResize" @keydown="resizeSidebarByKey" @dblclick="sidebar = { ...sidebar, width: 280 }"></div>
            </template>
        </aside>

        <section class="panel dgl-editor" aria-label="DGL script" @keydown="editKeydown">
            <div class="dgl-toolbar">
                <div class="dgl-document">
                    <h2 :title="opened.id">{{ opened.id }}</h2>
                    <span v-if="openedTemplate" class="dgl-badge">Template</span>
                    <span v-if="modified || opened.kind === 'draft'" class="dgl-dirty" role="img" aria-label="Unsaved changes" title="Unsaved changes"></span>
                    <div v-if="form" class="segmented dgl-view-switch" role="group" aria-label="Script view">
                        <button type="button" :aria-pressed="showForm" @click="setView('form')">Form</button>
                        <button type="button" :aria-pressed="!showForm" @click="setView('script')">Script</button>
                    </div>
                </div>
                <div class="dgl-toolbar__actions">
                    <label v-if="mediaAllowed && !showForm" class="dgl-media-toggle"><input v-model="mediaEnabled" type="checkbox" /> Media view</label>
                    <button v-if="openedName" class="btn-ghost dgl-btn-sm" type="button" :disabled="busy" aria-haspopup="dialog" @click="showSaveAs">Save as…</button>
                    <button class="btn-secondary dgl-btn-sm" type="button" :disabled="busy" title="Save the script source (Ctrl / ⌘ + S)" @click="saveCurrentScript">Save</button>
                    <button v-if="running" class="btn-danger dgl-btn-sm dgl-run" type="button" :disabled="!canCancelRun" @click="cancelRun">{{ cancelling || job?.cancel_requested ? 'Cancelling…' : 'Cancel' }}</button>
                    <button v-else class="btn dgl-btn-sm dgl-run" type="button" :disabled="showForm ? !canRunForm : !canRun" title="Ctrl / ⌘ + Enter" @click="runScript">Run</button>
                </div>
            </div>
            <p v-if="dropMessage" class="status-message" :class="{ 'status-message--error': dropFailed }" role="status">{{ dropMessage }}</p>
            <p v-if="fileError && !namingFile" class="status-message status-message--error" role="alert">{{ fileError }}</p>
            <p v-if="formState.error" class="status-message status-message--error" role="alert">{{ formState.error }}</p>
            <p v-if="!showForm && (runError || job?.error)" class="status-message status-message--error" role="alert">{{ runError || job?.error?.message }}</p>
            <DglModelSources ref="modelSources" :source="source" :poll-interval-ms="pollIntervalMs" :server-auth-revision="serverAuthRevision"
                :model-paths="modelInputPaths" :known-models="knownModelPaths" @downloaded="reloadModelFiles" />
            <div v-show="!showForm" class="dgl-editor__source">
                <DglEditor ref="editor" v-model="source" :document-revision="documentRevision" :read-only="busy"
                    :media-view="canViewMedia && !showForm" :media-output="mediaOutput" :output-revision="outputRevision" :saved-paths="savedPaths"
                    @save="saveCurrentScript" @save-as="showSaveAs" @run="runScript" @drop-file="onFileDrop"
                    @expand-image="(src, alt) => emit('expand-image', src, alt)"
                    @view-saved-script="(url, name) => scriptDialog?.showSaved(url, name)" />
            </div>
            <GenerationProgress v-if="active && job && !showForm" class="dgl-progress" :job="job" show-finished-progress>
                <template #actions>
                    <div v-if="runResult" class="stage-actions">
                        <button class="btn-ghost" type="button" aria-haspopup="dialog" @click="showRunResult">View result</button>
                    </div>
                </template>
            </GenerationProgress>

            <div v-if="form" v-show="showForm" :key="documentRevision" class="dgl-form-layout">
                <fieldset class="dgl-form" aria-label="Inputs" :disabled="running || busy">
                    <p v-if="!form.inputs.length" class="dgl-form__empty">This script has no inputs. Choose Run to execute it.</p>
                    <div v-if="modelInputs.length" class="dgl-params dgl-params--models">
                        <h3 class="panel-title">Models</h3>
                        <p v-if="modelFilesError" class="status-message status-message--error">{{ modelFilesError }}</p>
                        <div class="dgl-models">
                            <div v-for="input in modelInputs" :key="dglInputKey(input)" class="field" :class="{ 'dgl-models__list': isDglListInput(input) }">
                                <label :for="'dgl-input-' + input.name">{{ input.label }}</label>
                                <DglListField v-if="isDglListInput(input)" :id="'dgl-input-' + input.name" :input="input" :items="listValue(input)"
                                    :pair="listPair(input)" :values="listPair(input) && listValue(listPair(input)!)" :options="listOptions(input)"
                                    @change="(items, values) => setList(input, items, values)" />
                                <SearchableSelect v-else :id="'dgl-input-' + input.name" :model-value="String(fieldValue(input))"
                                    :options="modelOptions(input)" :placeholder="modelFiles ? 'Search model files' : 'Loading model files…'"
                                    :aria-label="input.label" @update:model-value="setField(input, $event)" />
                            </div>
                        </div>
                    </div>
                    <div v-for="input in textInputs" :key="dglInputKey(input)" class="field">
                        <label :for="'dgl-input-' + input.name">{{ input.label }}</label>
                        <UploadCard v-if="input.type === 'file'" :input-id="'dgl-input-' + input.name" :label="input.label"
                            :accept="input.accept" :selected="!!uploadedFile(input)" :disabled="running || busy"
                            @select="selectFormFile(input, $event)" @clear="formValues.delete(dglInputKey(input))">
                            <template v-if="uploadedFile(input)">
                                <img v-if="uploadPreviews.get(dglInputKey(input))" class="dgl-upload__preview" :src="uploadPreviews.get(dglInputKey(input))" :alt="input.label" />
                                <div class="media-input__name">{{ uploadedFile(input)?.name }}</div>
                            </template>
                            <template v-else>
                                <div>Drop a file here or select one.</div>
                                <div v-if="input.accept" class="hint">{{ input.accept }}</div>
                            </template>
                        </UploadCard>
                        <AutosizeTextarea v-else-if="input.type === 'textarea'" :id="'dgl-input-' + input.name" class="dgl-textarea" resizable
                            :model-value="String(fieldValue(input))" :min-height="input === firstTextarea ? 112 : 64" :max-height="360"
                            :visible="active && showForm" @update:model-value="setField(input, $event)" />
                        <DglMediaUpload v-else-if="isMediaInput(input) && mediaFiles" v-slot="{ open, uploading }" :kind="input.type" :label="input.label" :disabled="running"
                            @uploading="trackMediaUpload" @uploaded="setUploadedMedia(input, $event)">
                            <div class="dgl-media-row">
                                <SearchableSelect :id="'dgl-input-' + input.name" class="dgl-media-row__select" :model-value="String(fieldValue(input))"
                                    :options="mediaOptions(input.type, String(fieldValue(input)))" :placeholder="'Search ' + input.type + ' files'"
                                    :aria-label="input.label" @update:model-value="setField(input, $event)" />
                                <button class="btn-ghost dgl-icon-btn" type="button" :disabled="running || uploading" :aria-busy="uploading"
                                    :title="uploading ? 'Uploading…' : `Upload ${input.type} (or drop a file here)`" :aria-label="'Upload ' + input.label" @click="open">
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
                                        <path d="M12 15V4" /><path d="m7 9 5-5 5 5" /><path d="M5 15v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4" />
                                    </svg>
                                </button>
                            </div>
                            <div v-if="mediaPreview(input.type, String(fieldValue(input)), input.label)" class="dgl-media-input">
                                <DglMediaFile v-bind="mediaPreview(input.type, String(fieldValue(input)), input.label)!" @expand-image="(src, alt) => emit('expand-image', src, alt)" />
                            </div>
                        </DglMediaUpload>
                        <DglMediaUpload v-else-if="isDglListInput(input) && input.type !== 'model' && mediaFiles" v-slot="{ open, uploading }" :kind="input.type" :label="input.label"
                            multiple :limit="listUploadLimit(input)" :disabled="running || listUploadLimit(input) === 0"
                            @uploading="trackMediaUpload" @uploaded="appendUploadedMedia(input, $event)">
                            <DglListField :id="'dgl-input-' + input.name" :input="input" :items="listValue(input)"
                                :pair="listPair(input)" :values="listPair(input) && listValue(listPair(input)!)" :options="listOptions(input)" :preview="listPreview(input)"
                                uploadable :uploading="uploading" :upload-disabled="running || listUploadLimit(input) === 0"
                                @change="(items, values) => setList(input, items, values)" @expand-image="(src, alt) => emit('expand-image', src, alt)" @upload="open" />
                        </DglMediaUpload>
                        <DglListField v-else-if="isDglListInput(input)" :id="'dgl-input-' + input.name" :input="input" :items="listValue(input)"
                            :pair="listPair(input)" :values="listPair(input) && listValue(listPair(input)!)" :options="listOptions(input)" :preview="listPreview(input)"
                            @change="(items, values) => setList(input, items, values)" @expand-image="(src, alt) => emit('expand-image', src, alt)" />
                        <input v-else :id="'dgl-input-' + input.name" type="text"
                            :value="String(fieldValue(input))" @input="setField(input, ($event.target as HTMLInputElement).value)" />
                    </div>
                    <div v-if="paramInputs.length" class="dgl-params">
                        <h3 class="panel-title">Parameters</h3>
                        <div class="dgl-params__grid">
                            <template v-for="input in paramInputs" :key="dglInputKey(input)">
                                <label v-if="input.type === 'checkbox'" class="dgl-check">
                                    <input :id="'dgl-input-' + input.name" type="checkbox" :checked="fieldValue(input) === true"
                                        @change="setField(input, ($event.target as HTMLInputElement).checked)" />
                                    <span>{{ input.label }}</span>
                                </label>
                                <div v-else-if="input.type === 'select' || input.type === 'sampler' || input.type === 'scheduler'" class="field dgl-param">
                                    <label :for="'dgl-input-' + input.name">{{ input.label }}</label>
                                    <select :id="'dgl-input-' + input.name" :value="String(fieldValue(input))"
                                        @change="setField(input, ($event.target as HTMLSelectElement).value)">
                                        <option v-for="option in choiceOptions(input)" :key="option" :value="option">{{ option }}</option>
                                    </select>
                                </div>
                                <div v-else-if="input.type === 'integer' || input.type === 'number'" class="field dgl-param">
                                    <div class="dgl-param__label">
                                        <label :for="'dgl-input-' + input.name">{{ input.label }}</label>
                                        <span v-if="numberHint(input)" class="dgl-param__hint">{{ numberHint(input) }}</span>
                                    </div>
                                    <DglNumberField :id="'dgl-input-' + input.name" :input="input as DglNumberInput" :model-value="String(fieldValue(input))"
                                        :error="fieldErrors.get(dglInputKey(input))" :random="input.type === 'integer' && /seed/i.test(input.name)"
                                        @update:model-value="setField(input, $event)" />
                                </div>
                            </template>
                        </div>
                    </div>
                </fieldset>

                <aside class="dgl-output" aria-label="Outputs">
                    <div class="dgl-output__header">
                        <h3 class="panel-title">Output</h3>
                        <button v-if="formResult && runResult" class="btn-ghost dgl-btn-sm" type="button" aria-haspopup="dialog" @click="showRunResult">Details</button>
                    </div>
                    <GenerationProgress v-if="active && job && currentRun" :job="job" show-finished-progress />
                    <p v-if="currentRun && (runError || job?.error)" class="status-message status-message--error" role="alert">{{ runError || job?.error?.message }}</p>
                    <div v-if="formResult" class="dgl-output__results">
                        <DglResult :result="formResult" :fields="resultFields?.length ? resultFields : undefined" :files="outputFiles" :saved-media-url="savedMediaUrl"
                            @expand-image="(src, alt) => emit('expand-image', src, alt)" @view-script="(script, name) => scriptDialog?.show(script, name)"
                            @view-saved-script="(url, name) => scriptDialog?.showSaved(url, name)" />
                    </div>
                    <div v-else-if="running" class="dgl-output__generating"
                        :style="{ aspectRatio: String(generatingRatio), width: `min(100%, ${Math.round(480 * generatingRatio)}px)` }">
                        <GeneratingCanvas :label="generatingLabel" />
                    </div>
                    <div v-else class="dgl-output__empty">
                        <span>{{ outputPlaceholder + ' will appear here.' }}</span>
                        <small>Choose Run or press Ctrl / ⌘ + Enter.</small>
                    </div>
                </aside>
            </div>
        </section>

        <dialog ref="saveNameDialog" class="generation-details dgl-save-dialog" aria-labelledby="dgl-save-title"
            @cancel="busy && $event.preventDefault()" @close="namingFile = false; fileError = ''">
            <div class="generation-details__header">
                <h2 id="dgl-save-title">{{ openedTemplate ? 'Save as personal script' : 'Save script as' }}</h2>
            </div>
            <form class="generation-details__body dgl-save-form" @submit.prevent="saveScript(saveName)">
                <p v-if="directory" class="dgl-save-directory">Save to <code>{{ directory }}</code></p>
                <div class="field">
                    <label for="dgl-save-name">Script path</label>
                    <input id="dgl-save-name" ref="saveNameInput" v-model="saveName" :disabled="busy" placeholder="folder/example.dgl" autocomplete="off" required autofocus />
                </div>
                <p v-if="fileError" class="status-message status-message--error" role="alert">{{ fileError }}</p>
                <div class="dgl-save-actions">
                    <button class="btn-ghost" type="button" :disabled="busy" @click="saveNameDialog?.close()">Cancel</button>
                    <button class="btn" type="submit" :disabled="busy || !saveName.trim()">Save</button>
                </div>
            </form>
        </dialog>

        <dialog v-if="runResult" ref="resultDialog" class="generation-details"
            aria-labelledby="dgl-run-result-title" @close="resultDialogOpen = false">
            <div class="generation-details__header">
                <h2 id="dgl-run-result-title">Run result</h2>
                <form method="dialog"><button class="btn-ghost" type="submit" autofocus>Close</button></form>
            </div>
            <div v-if="resultDialogOpen" class="generation-details__body">
                <span class="dgl-unsaved">{{ runResult.type }}</span>
                <DglResult :result="runResult" :saved-media-url="savedMediaUrl" @expand-image="(src, alt) => emit('expand-image', src, alt)"
                    @view-script="(script, name) => scriptDialog?.show(script, name)"
                    @view-saved-script="(url, name) => scriptDialog?.showSaved(url, name)" />
            </div>
        </dialog>
        <GenerationScriptDialog ref="scriptDialog" open-label="Open as draft" :open-draft="openImportedDraft" />
    </main>
</template>

<style scoped>
.dgl-workspace {
    display: grid;
    grid-template-columns: var(--dgl-sidebar-width, 280px) minmax(0, 1fr);
    align-items: start;
    gap: 16px;
    margin: 22px 0 0;
}
.dgl-workspace > .panel { min-width: 0; }
.dgl-workspace p { font-size: 13px; }
.dgl-btn-sm { padding: 6px 12px; font-size: 13px; line-height: 18px; }

.dgl-files {
    position: sticky;
    top: 16px;
    display: flex;
    flex-direction: column;
    height: calc(100dvh - 110px);
    min-height: 320px;
    overflow: visible;
}
.dgl-workspace--resizing { cursor: col-resize; user-select: none; }
.dgl-files--collapsed { align-items: center; }
.dgl-rail { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 10px 0; }
.dgl-files__resize {
    position: absolute;
    top: 0;
    right: -9px;
    bottom: 0;
    width: 10px;
    cursor: col-resize;
    touch-action: none;
}
.dgl-files__resize::after {
    content: "";
    position: absolute;
    top: 12px;
    bottom: 12px;
    left: 4px;
    width: 2px;
    border-radius: 2px;
    background: transparent;
    transition: background 120ms ease;
}
.dgl-files__resize:hover::after, .dgl-files__resize:focus-visible::after, .dgl-workspace--resizing .dgl-files__resize::after { background: var(--focus-border); }
.dgl-files__resize:focus-visible { outline: none; }
.dgl-files__head { flex: none; padding: 16px 12px 10px; border-bottom: 1px solid var(--border); }
.dgl-files__lists { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 6px 6px 12px; }
.dgl-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dgl-heading h1 { margin: 0; font-size: 15px; white-space: nowrap; }
.dgl-icon-btn { display: inline-grid; place-items: center; width: 30px; height: 30px; padding: 0; }
.dgl-heading__actions { display: flex; gap: 6px; }
.dgl-directory { display: block; margin: 4px 0 10px; overflow: hidden; font-size: 11px; color: var(--muted); text-overflow: ellipsis; white-space: nowrap; }
.dgl-file-tools { display: flex; align-items: center; gap: 2px; }
.dgl-file-tools .dgl-icon-btn { flex: none; }
.dgl-file-search {
    flex: 1;
    min-width: 0;
    width: 100%;
    padding: 7px 12px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--input-bg);
    color: var(--text);
    font-size: 13px;
    outline: none;
}
.dgl-file-search:focus { border-color: var(--focus-border); box-shadow: 0 0 0 3px var(--focus-ring); }
.dgl-file-group + .dgl-file-group { margin-top: 6px; }
.dgl-file-group__toggle {
    position: sticky;
    top: -6px;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 8px 8px 6px;
    border: 0;
    background: var(--panel);
    color: var(--muted);
    text-align: left;
}
.dgl-file-group__toggle h2 { flex: 1; margin: 0; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.dgl-file-group__toggle:hover { color: var(--text); }
.dgl-file-group__chevron { flex: none; transform: rotate(-90deg); transition: transform 120ms ease; }
.dgl-file-group__toggle[aria-expanded="true"] .dgl-file-group__chevron { transform: none; }
.dgl-file-group__count { font-size: 11px; font-variant-numeric: tabular-nums; }
.dgl-files__empty { margin: 4px 8px; color: var(--muted); }

.dgl-editor { padding: 0 20px 20px; }
.dgl-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    position: sticky;
    top: 0;
    z-index: 2;
    margin-inline: -20px;
    padding: 12px 16px 12px 20px;
    border-bottom: 1px solid var(--border);
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    background: var(--panel);
}
.dgl-document { display: flex; align-items: center; gap: 8px; flex: 1 1 150px; min-width: 0; }
.dgl-document h2 { margin: 0; overflow: hidden; font: 600 14px var(--font-mono); text-overflow: ellipsis; white-space: nowrap; }
.dgl-badge { padding: 2px 8px; border-radius: 999px; background: var(--chip-bg); color: var(--muted); font-size: 11px; font-weight: 600; }
.dgl-dirty { width: 7px; height: 7px; flex: 0 0 auto; border-radius: 50%; background: var(--warning); }
.dgl-toolbar__actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-left: auto; }
.dgl-view-switch { flex: none; margin-left: 8px; }
.dgl-view-switch button { padding: 3px 14px; }
.dgl-run { min-width: 76px; }
.dgl-media-toggle { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--muted); white-space: nowrap; }
.dgl-editor__source, .dgl-editor > .status-message { margin-top: 16px; }
.dgl-progress { margin-top: 8px; }

.dgl-form-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(320px, 0.85fr);
    align-items: start;
    gap: 24px;
    margin-top: 20px;
}
.dgl-form { display: grid; gap: 18px; min-width: 0; margin: 0; padding: 0; border: 0; }
.dgl-form__empty { margin: 0; color: var(--muted); }
.dgl-form :deep(.upload-card__drop) { min-height: 120px; }
.dgl-form :deep(.upload-card__actions) { padding: 8px 10px; }
.dgl-form :deep(.upload-card__actions button) { padding: 5px 12px; font-size: 13px; }
.dgl-media-input { margin-top: 10px; }
.dgl-media-row { display: flex; gap: 6px; align-items: flex-start; }
.dgl-media-row__select { flex: 1; min-width: 0; }
.dgl-media-row .dgl-icon-btn { flex: none; }
.dgl-media-input :deep(:is(.dgl-media-file__image, .dgl-media-file__image > img, .dgl-media-file__video)) { margin-inline: 0; }
.dgl-media-input :deep(.dgl-media-file__note) { text-align: start; }
.dgl-media-input :deep(:is(.dgl-media-file__image > img, .dgl-media-file__video)) { max-height: 220px; }
.dgl-media-input :deep(.dgl-playback-picture :is(img, video)) { max-height: 220px; }
.dgl-upload__preview { display: block; max-width: 100%; max-height: 220px; margin: 0 auto; border-radius: 6px; object-fit: contain; }
.dgl-form .dgl-textarea { min-height: 64px; resize: vertical; line-height: 1.55; }
.dgl-params { display: grid; gap: 12px; padding-top: 16px; border-top: 1px solid var(--border); }
.dgl-params:first-child { padding-top: 0; border-top: 0; }
.dgl-params--models:not(:last-child) { padding-bottom: 18px; border-bottom: 1px solid var(--border); }
.dgl-params--models + .dgl-params { padding-top: 0; border-top: 0; }
.dgl-models { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px 12px; }
.dgl-models__list { grid-column: 1 / -1; }
.dgl-params .panel-title { font-size: 11px; }
.dgl-params__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 14px 12px; align-items: end; }
.dgl-param { gap: 6px; min-width: 0; }
.dgl-param__label { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; min-width: 0; }
.dgl-param__label label { overflow-wrap: anywhere; }
.dgl-param__hint {
    flex-shrink: 0;
    max-width: 50%;
    overflow: hidden;
    color: var(--muted);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    text-overflow: ellipsis;
    white-space: nowrap;
    opacity: 0;
    transition: opacity 120ms ease;
}
.dgl-param:is(:hover, :focus-within) .dgl-param__hint { opacity: 1; }
.dgl-param :deep(.seed-input) { grid-template-columns: minmax(0, 1fr) auto; }
.dgl-check {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 23px;
    min-height: 43px;
    padding: 0 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
}
.dgl-check input { margin: 0; accent-color: var(--primary); }

.dgl-output {
    position: sticky;
    top: 76px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    max-height: calc(100dvh - 92px);
    min-width: 0;
    padding: 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--panel-subtle);
}
.dgl-output__header { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 30px; }
.dgl-output__header .panel-title { font-size: 11px; }
.dgl-output .status-message { margin: 0; }
.dgl-output__empty {
    display: grid;
    place-items: center;
    min-height: 280px;
    padding: 24px;
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--checker-bg);
    background-size: var(--checker-size-md);
    background-position: var(--checker-position-md);
    color: var(--muted);
    font-size: 13px;
    text-align: center;
}
.dgl-output__empty { align-content: center; gap: 6px; }
.dgl-output__empty :is(span, small) { justify-self: center; padding: 3px 10px; border-radius: 999px; background: var(--panel); }
.dgl-output__empty small { font-size: 11px; }
.dgl-output__generating { flex: none; max-height: 480px; margin-inline: auto; border-radius: var(--radius-sm); overflow: hidden; }
.dgl-output__results { flex: 0 1 auto; min-width: 0; min-height: 0; margin-inline: -16px; padding-inline: 16px; overflow: hidden auto; }
.dgl-output__results :deep(.dgl-result:first-of-type) { margin-top: 0; padding-top: 0; border-top: 0; }

.dgl-save-form { display: grid; gap: 14px; }
.dgl-save-directory { margin: 0; overflow-wrap: anywhere; }
.dgl-save-actions { display: flex; justify-content: flex-end; gap: 8px; }
@media (max-width: 1180px) {
    .dgl-form-layout { grid-template-columns: minmax(0, 1fr); }
    .dgl-output { position: static; max-height: none; }
}
@media (max-width: 760px) {
    .dgl-workspace { grid-template-columns: minmax(0, 1fr); }
    .dgl-files { position: static; height: auto; min-height: 0; max-height: 320px; }
    .dgl-files__resize { display: none; }
    .dgl-rail { flex-direction: row; padding: 6px 8px; }
    .dgl-files--collapsed { align-items: flex-start; }
}
</style>
