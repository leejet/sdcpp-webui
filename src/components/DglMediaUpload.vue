<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { uploadMediaFile } from "../lib/api";
import { droppedDglScript } from "../lib/dglMedia";
import type { MediaFile } from "../lib/types";

const props = defineProps<{
    kind: MediaFile["kind"];
    label: string;
    multiple?: boolean;
    /** How many more files the field accepts. */
    limit?: number;
    disabled?: boolean;
}>();
const emit = defineEmits<{
    (event: "uploaded", files: MediaFile[]): void;
    (event: "uploading", active: boolean): void;
}>();

const extensions: Record<MediaFile["kind"], string[]> = {
    image: [".png", ".jpg", ".jpeg", ".gif", ".webp"],
    video: [".mp4", ".webm", ".avi"],
    audio: [".wav", ".mp3", ".flac", ".ogg"],
};
const accept = computed(() => extensions[props.kind].join(","));
const input = ref<HTMLInputElement>();
const dragging = ref(false);
const uploading = ref(false);
const error = ref("");
let request: AbortController | undefined;

function matchesKind(file: File): boolean {
    const dot = file.name.lastIndexOf(".");
    return dot >= 0 && extensions[props.kind].includes(file.name.slice(dot).toLowerCase());
}

async function upload(list: FileList | null | undefined): Promise<void> {
    const files = Array.from(list ?? []);
    if (props.disabled || uploading.value || !files.length) return;
    error.value = "";
    if (!props.multiple && files.length > 1) {
        error.value = `Drop a single ${props.kind} file.`;
        return;
    }
    if (props.limit !== undefined && files.length > props.limit) {
        error.value = props.limit ? `Only ${props.limit} more ${props.kind} file${props.limit === 1 ? "" : "s"} can be added.`
            : `No more ${props.kind} files can be added.`;
        return;
    }
    const mismatched = files.find((file) => !matchesKind(file));
    if (mismatched) {
        error.value = `${mismatched.name} is not a supported ${props.kind} file (${extensions[props.kind].join(", ")}).`;
        return;
    }
    const current = new AbortController();
    request = current;
    uploading.value = true;
    emit("uploading", true);
    try {
        const uploaded: MediaFile[] = [];
        for (const file of files) uploaded.push(await uploadMediaFile(file, current.signal));
        if (!current.signal.aborted) emit("uploaded", uploaded);
    } catch (cause) {
        if (!current.signal.aborted) error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
        if (request === current) {
            request = undefined;
            uploading.value = false;
            emit("uploading", false);
        }
    }
}

function onDragover(event: DragEvent): void {
    if (props.disabled || !event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    dragging.value = true;
}

function onDragleave(event: DragEvent): void {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) dragging.value = false;
}

function onDrop(event: DragEvent): void {
    dragging.value = false;
    // Scripts keep opening as drafts; the workspace handles them.
    if (props.disabled || !event.dataTransfer?.files.length || droppedDglScript(event)) return;
    event.preventDefault();
    event.stopPropagation();
    void upload(event.dataTransfer.files);
}

function open(): void {
    if (!props.disabled && !uploading.value) input.value?.click();
}

function pick(event: Event): void {
    const target = event.target as HTMLInputElement;
    void upload(target.files);
    target.value = "";
}

onBeforeUnmount(() => {
    if (!request) return;
    request.abort();
    emit("uploading", false);
});
</script>

<template>
    <div class="dgl-media-upload" :class="{ 'dgl-media-upload--active': dragging }"
        @dragover="onDragover" @dragleave="onDragleave" @drop="onDrop">
        <slot :open="open" :uploading="uploading" />
        <input ref="input" type="file" :accept="accept" :multiple="multiple" :aria-label="'Upload ' + label" :disabled="disabled || uploading" hidden @change="pick" />
        <p v-if="error" class="status-message status-message--error" role="alert">{{ error }}</p>
        <div v-if="dragging" class="dgl-media-upload__overlay" aria-hidden="true">Drop to upload to input/web-uploads</div>
    </div>
</template>

<style scoped>
.dgl-media-upload { position: relative; display: grid; gap: 6px; }
.dgl-media-upload__overlay { position: absolute; inset: -6px; display: grid; place-items: center; padding: 8px; border: 2px dashed var(--focus-border);
    border-radius: 8px; background: color-mix(in srgb, var(--panel, #fff) 88%, transparent); color: var(--text); font-size: 13px; text-align: center; pointer-events: none; }
.dgl-media-upload .status-message { margin: 0; overflow-wrap: anywhere; }
</style>
