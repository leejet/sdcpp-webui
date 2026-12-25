<script setup lang="ts">
import { onBeforeUnmount, ref, useId } from "vue";
import { inspectSavedDglMedia } from "../lib/api";
import type { DglSource } from "../lib/types";

const props = defineProps<{
    openLabel: string;
    // Returns false when the draft was not opened, such as after declining to discard changes.
    openDraft: (script: DglSource, name: string) => boolean | Promise<boolean>;
}>();

const titleId = useId();
const dialog = ref<HTMLDialogElement>();
const script = ref<DglSource>();
const name = ref("");
const message = ref("");
const copyStatus = ref("");
const opening = ref(false);
let request: AbortController | undefined;

function reset(fileName: string): void {
    request?.abort();
    request = undefined;
    script.value = undefined;
    name.value = fileName;
    message.value = "";
    copyStatus.value = "";
    if (!dialog.value?.open) dialog.value?.showModal();
}

function show(source: DglSource, fileName: string): void {
    reset(fileName);
    script.value = source;
}

async function showSaved(url: string, fileName: string): Promise<void> {
    reset(fileName);
    const current = new AbortController();
    request = current;
    message.value = "Reading the embedded script…";
    try {
        const report = await inspectSavedDglMedia(url, current.signal);
        if (current.signal.aborted) return;
        if (report.status === "found") {
            script.value = { source: report.source };
            message.value = "";
        } else {
            message.value = report.status === "invalid" ? "The embedded DGL script is damaged."
                : report.status === "unsupported" ? "This file format cannot hold a DGL script."
                    : "This file has no embedded DGL script.";
        }
    } catch (error) {
        if (!current.signal.aborted) message.value = error instanceof Error ? error.message : String(error);
    }
}

function onClose(): void {
    request?.abort();
    script.value = undefined;
}

async function copy(): Promise<void> {
    if (!script.value) return;
    try {
        await navigator.clipboard.writeText(script.value.source);
        copyStatus.value = "Copied";
    } catch {
        copyStatus.value = "Copy failed. Select the text to copy it.";
    }
}

function downloadName(): string {
    const base = name.value.trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "export";
    return base.toLowerCase().endsWith(".dgl") ? base : `${base}.dgl`;
}

function download(): void {
    if (!script.value) return;
    const url = URL.createObjectURL(new Blob([script.value.source], { type: "text/plain;charset=utf-8" }));
    try {
        const link = document.createElement("a");
        link.href = url;
        link.download = downloadName();
        link.click();
    } finally {
        URL.revokeObjectURL(url);
    }
}

async function open(): Promise<void> {
    const current = script.value;
    if (!current || opening.value) return;
    opening.value = true;
    try {
        if (await props.openDraft(current, name.value) && script.value === current) dialog.value?.close();
    } finally {
        opening.value = false;
    }
}

onBeforeUnmount(() => request?.abort());

defineExpose({ show, showSaved });
</script>

<template>
    <dialog ref="dialog" class="generation-details generation-script" :aria-labelledby="titleId" @close="onClose">
        <div class="generation-details__header">
            <h2 :id="titleId" class="generation-script__title">
                Generation script<span v-if="name" class="generation-script__name">{{ name }}</span>
            </h2>
            <form method="dialog"><button class="btn-ghost" autofocus>Close</button></form>
        </div>
        <div class="generation-details__body">
            <p v-if="message" class="hint" role="status">{{ message }}</p>
            <template v-if="script">
                <pre class="generation-script__source" tabindex="0" aria-label="DGL source">{{ script.source }}</pre>
                <p v-for="warning in script.warnings || []" :key="warning" class="hint generation-script__warning" role="status">{{ warning }}</p>
                <div class="generation-script__actions">
                    <span class="hint" role="status">{{ copyStatus }}</span>
                    <button class="btn-ghost generation-script__button" type="button" @click="copy">Copy</button>
                    <button class="btn-secondary generation-script__button" type="button" @click="download">Download .dgl</button>
                    <button class="btn generation-script__button" type="button" :disabled="opening" @click="open">{{ openLabel }}</button>
                </div>
            </template>
        </div>
    </dialog>
</template>

<style scoped>
.generation-script { width: min(860px, calc(100vw - 32px)); }
.generation-script__title { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.generation-script__name { overflow: hidden; color: var(--muted); font-size: 13px; font-weight: 400; text-overflow: ellipsis; white-space: nowrap; }
.generation-script__source {
    margin: 0;
    padding: 14px 16px;
    max-height: 60dvh;
    overflow: auto;
    font: 12.5px/1.6 var(--font-mono);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    tab-size: 4;
    background: var(--panel-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
}
.generation-script__actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.generation-script__warning { margin: 10px 0 0; }
.generation-script__actions .hint { margin: 0 auto 0 0; }
.generation-script__button { padding: 6px 14px; font-size: 13px; line-height: 18px; }
.generation-details__body > .hint { margin: 0; }
</style>
