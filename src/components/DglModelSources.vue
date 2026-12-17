<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { cancelJob, checkDglModels, downloadDglModels, getJob } from "../lib/api";
import type { DglDownloadJob, DglModelSource, DglModelSourceCheck } from "../lib/types";
import GenerationProgress from "./GenerationProgress.vue";

// modelPaths are the current values of the form's model inputs. knownModels lists the server's model
// files; a model input that matches neither it nor a declaration is reported as not found.
const props = defineProps<{ source: string; pollIntervalMs: number; serverAuthRevision: number; modelPaths?: string[]; knownModels?: string[] }>();
const emit = defineEmits<{ (event: "downloaded"): void }>();

type DownloadTask = { id: number; paths: string[]; job?: DglDownloadJob; error: string; cancelling: boolean; poll: AbortController };

const check = ref<DglModelSourceCheck>();
const checkError = ref("");
const tasks = ref<DownloadTask[]>([]);
const submitting = ref<string[]>([]);
let checkRequest: AbortController | undefined;
let checkTimer: number | undefined;
let nextTaskId = 0;

// A form can point a model input at another file, which makes the declared one unused.
function referenced(source: string, path: string): boolean {
    const literal = JSON.stringify(path);
    return source.split("\n").some((line) => !line.trimStart().startsWith("#") && line.includes(literal));
}

type UndeclaredModel = { path: string; state: "not_found"; url?: undefined; reason: string };
const normalize = (path: string) => path.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "").toLowerCase();
const undeclared = computed<UndeclaredModel[]>(() => {
    if (!props.knownModels || !props.modelPaths?.length) return [];
    const known = new Set([...props.knownModels, ...(check.value?.models ?? []).map((model) => model.path)].map(normalize));
    const paths = [...new Set(props.modelPaths.filter((path) => path.trim() && !known.has(normalize(path))))];
    return paths.map((path) => ({ path, state: "not_found", reason: "Not in the server's model list, and the script declares no download for it." }));
});
const pending = computed<(DglModelSource | UndeclaredModel)[]>(() => [
    ...(check.value?.models ?? []).filter((model) => model.state !== "present" && referenced(props.source, model.path)),
    ...undeclared.value,
]);
const maxPollFailures = 5;
const active = (task: DownloadTask) => !!task.job && (task.job.status === "queued" || task.job.status === "generating");
const activeTasks = computed(() => tasks.value.filter(active));
const busy = computed(() => new Set([...submitting.value, ...activeTasks.value.flatMap((task) => task.paths)]));
const downloadable = computed(() => pending.value.filter((model) => model.state === "missing" && !busy.value.has(model.path)));
const canDownload = computed(() => !!check.value?.download_allowed);
// Running tasks and those that ended without completing; completed tasks disappear with their files.
const shownTasks = computed(() => tasks.value.filter((task) => task.job && (active(task) || task.job.status !== "completed")));
const errors = computed(() => tasks.value.filter((task) => task.error).map((task) => task.error));
const visible = computed(() => pending.value.length > 0 || tasks.value.length > 0 || !!checkError.value);

function describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function taskFor(path: string): DownloadTask | undefined {
    return activeTasks.value.find((task) => task.paths.includes(path));
}

function fileState(model: DglModelSource | UndeclaredModel): string {
    if (submitting.value.includes(model.path)) return "Starting…";
    const task = taskFor(model.path);
    if (!task?.job) return stateLabel(model);
    if (task.job.status === "queued") return "Queued";
    // The server fetches a task's files in declaration order, which is the order of task.paths, and
    // the check is refreshed whenever it moves to the next file.
    const present = new Set((check.value?.models ?? []).filter((item) => item.state === "present").map((item) => item.path));
    return task.paths.find((path) => !present.has(path)) === model.path ? "Downloading" : "Queued";
}

async function refresh(): Promise<void> {
    window.clearTimeout(checkTimer);
    checkRequest?.abort();
    const source = props.source;
    if (!source.includes("model-source:")) {
        check.value = undefined;
        checkError.value = "";
        return;
    }
    const request = new AbortController();
    checkRequest = request;
    try {
        const result = await checkDglModels(source, request.signal);
        if (request.signal.aborted) return;
        check.value = result;
        checkError.value = "";
    } catch (error) {
        if (request.signal.aborted) return;
        check.value = undefined;
        checkError.value = describeError(error);
    }
}

// Active download jobs survive a reload, so the page can keep showing and cancelling them.
const storageKey = "sdcpp-webui-dgl-downloads";
function saveTasks(): void {
    try {
        const stored = activeTasks.value.map((task) => ({ id: task.job!.id, paths: task.paths }));
        window.localStorage.setItem(storageKey, JSON.stringify(stored));
    } catch {
        // Storage can be unavailable or full.
    }
}
function storedTasks(): { id: string; paths: string[] }[] {
    try {
        const stored = JSON.parse(window.localStorage.getItem(storageKey) || "[]");
        return Array.isArray(stored) ? stored.filter((item) => typeof item?.id === "string" && Array.isArray(item.paths)) : [];
    } catch {
        return [];
    }
}

function removeTask(task: DownloadTask): void {
    tasks.value = tasks.value.filter((item) => item.id !== task.id);
}

const gone = (error: unknown) => /^job (not found|expired)$/.test(describeError(error));

// Polls until the job ends. A failed poll keeps the job and retries more slowly, because the server
// keeps downloading while the connection is down.
async function track(task: DownloadTask): Promise<void> {
    const poll = task.poll;
    let failures = 0;
    try {
        while (!poll.signal.aborted && active(task)) {
            const delay = props.pollIntervalMs * Math.min(2 ** failures, 10);
            await new Promise((resolve) => window.setTimeout(resolve, delay));
            if (poll.signal.aborted) return;
            try {
                const detail = task.job?.progress?.detail;
                const status = await getJob<DglDownloadJob>("", task.job!.id, poll.signal);
                failures = 0;
                task.error = "";
                task.job = status;
                if (status.progress?.detail !== detail) void refresh();
            } catch (error) {
                if (poll.signal.aborted) return;
                if (gone(error)) {
                    removeTask(task);
                    break;
                }
                if (++failures >= maxPollFailures) task.error = `Cannot reach the server (${describeError(error)}). Still retrying.`;
            }
        }
        if (poll.signal.aborted || !task.job || active(task)) return;
        if (task.job.status === "failed") task.error = task.job.error?.message || "Download failed.";
        if (task.job.status === "completed") {
            removeTask(task);
            emit("downloaded");
        }
    } finally {
        if (!poll.signal.aborted) {
            saveTasks();
            await refresh();
        }
    }
}

function start(paths: string[], job: DglDownloadJob): void {
    tasks.value = [...tasks.value, { id: ++nextTaskId, paths, job, error: "", cancelling: false, poll: new AbortController() }];
    saveTasks();
    void track(tasks.value[tasks.value.length - 1]);
}

async function download(paths: string[]): Promise<void> {
    paths = paths.filter((path) => !busy.value.has(path));
    if (!canDownload.value || !paths.length) return;
    for (const task of tasks.value) if (!active(task)) removeTask(task);
    submitting.value = [...submitting.value, ...paths];
    let status: DglDownloadJob;
    try {
        status = await downloadDglModels(props.source, paths);
    } catch (error) {
        tasks.value = [...tasks.value, { id: ++nextTaskId, paths, error: describeError(error), cancelling: false, poll: new AbortController() }];
        return;
    } finally {
        submitting.value = submitting.value.filter((path) => !paths.includes(path));
    }
    // The server returns the running job when the same files are requested again.
    if (!tasks.value.some((task) => task.job?.id === status.id && active(task))) start(paths, status);
}

async function restore(): Promise<void> {
    for (const { id, paths } of storedTasks()) {
        if (tasks.value.some((task) => task.job?.id === id)) continue;
        try {
            const status = await getJob<DglDownloadJob>("", id);
            if (status.status === "queued" || status.status === "generating") start(paths, status);
        } catch {
            // The job ended or the server restarted; there is nothing to resume.
        }
    }
    saveTasks();
}

async function cancel(task: DownloadTask): Promise<void> {
    const id = task.job?.id;
    if (!id || task.cancelling || task.job?.cancel_requested) return;
    task.cancelling = true;
    try {
        const status = await cancelJob("", id) as unknown as DglDownloadJob;
        if (task.job?.id === id && active(task)) task.job = status;
    } catch (error) {
        task.error = describeError(error);
    } finally {
        task.cancelling = false;
    }
}

function stateLabel(model: DglModelSource | UndeclaredModel): string {
    return model.state === "missing" ? "Missing" : model.state === "no_digest" ? "Manual download"
        : model.state === "not_found" ? "Not found" : "Unavailable";
}

watch(() => props.source, () => {
    window.clearTimeout(checkTimer);
    checkTimer = window.setTimeout(() => void refresh(), 500);
});
watch(() => props.serverAuthRevision, () => void refresh(), { immediate: true });
void restore();
onBeforeUnmount(() => {
    window.clearTimeout(checkTimer);
    checkRequest?.abort();
    for (const task of tasks.value) task.poll.abort();
});

defineExpose({ refresh });
</script>

<template>
    <section v-if="visible" class="dgl-sources" aria-label="Model files">
        <div class="dgl-sources__head">
            <h3 class="panel-title">Model files</h3>
            <button v-if="downloadable.length > 1" class="btn dgl-sources__btn" type="button" :disabled="!canDownload"
                :title="check?.download_reason" @click="download(downloadable.map((model) => model.path))">
                Download all ({{ downloadable.length }})
            </button>
        </div>
        <p v-if="checkError" class="status-message status-message--error" role="alert">{{ checkError }}</p>
        <p v-if="check && !check.download_allowed && downloadable.length" class="dgl-sources__hint">{{ check.download_reason }}</p>
        <ul v-if="pending.length" class="dgl-sources__list">
            <li v-for="model in pending" :key="model.path" class="dgl-sources__item">
                <div class="dgl-sources__file">
                    <code :title="model.path">{{ model.path }}</code>
                    <span class="dgl-sources__state" :class="busy.has(model.path) ? 'dgl-sources__state--busy' : 'dgl-sources__state--' + model.state">{{ fileState(model) }}</span>
                </div>
                <small v-if="model.state !== 'missing' && model.reason" class="dgl-sources__reason">{{ model.reason }}</small>
                <div class="dgl-sources__actions">
                    <button v-if="model.state === 'missing' && !busy.has(model.path)" class="btn-secondary dgl-sources__btn" type="button" :disabled="!canDownload"
                        :title="check?.download_reason" @click="download([model.path])">Download</button>
                    <a v-else-if="model.state === 'no_digest'" class="btn-ghost dgl-sources__btn" :href="model.url" target="_blank" rel="noopener noreferrer">Open link</a>
                </div>
            </li>
        </ul>
        <div v-for="task in shownTasks" :key="task.id" class="dgl-sources__task">
            <div class="dgl-sources__task-head">
                <small class="dgl-sources__reason" :title="task.paths.join('\n')">{{ task.paths.length === 1 ? task.paths[0] : `${task.paths.length} files` }}</small>
                <button v-if="active(task)" class="btn-danger dgl-sources__btn" type="button" :disabled="task.cancelling || task.job?.cancel_requested" @click="cancel(task)">
                    {{ task.cancelling || task.job?.cancel_requested ? 'Cancelling…' : task.job?.status === 'queued' ? 'Remove' : 'Cancel' }}
                </button>
            </div>
            <GenerationProgress v-if="task.job" :job="task.job" show-finished-progress />
        </div>
        <p v-for="(error, index) in errors" :key="index" class="status-message status-message--error" role="alert">{{ error }}</p>
    </section>
</template>

<style scoped>
.dgl-sources { display: grid; gap: 10px; margin-top: 16px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--panel-subtle); }
.dgl-sources__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.dgl-sources__head .panel-title { margin: 0; }
.dgl-sources__btn { padding: 5px 10px; font-size: 12px; line-height: 16px; text-decoration: none; }
.dgl-sources__hint, .dgl-sources__reason { margin: 0; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.dgl-sources__list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.dgl-sources__item { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 12px; row-gap: 2px; }
.dgl-sources__file { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dgl-sources__file code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-mono); font-size: 12px; }
.dgl-sources__state { flex: none; padding: 1px 6px; border-radius: 999px; background: var(--chip-bg); color: var(--muted); font-size: 11px; }
.dgl-sources__state--missing { color: var(--warning); }
.dgl-sources__state--blocked { color: var(--danger); }
.dgl-sources__state--busy { color: var(--primary); }
.dgl-sources__task { display: grid; gap: 6px; }
.dgl-sources__task-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.dgl-sources__reason { grid-column: 1; }
.dgl-sources__actions { grid-column: 2; grid-row: 1; }
.dgl-sources .status-message { margin: 0; }
</style>
