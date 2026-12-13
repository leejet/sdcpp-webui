<script setup lang="ts">
import { computed } from "vue";
import { hasDglNumberSpecifier, type DglFormOutput } from "../lib/dglForm";
import type { DglMediaKind } from "../lib/dglMedia";
import DglMediaFile from "./DglMediaFile.vue";
import type { DglJob, DglMedia, DglOutput, DglSource } from "../lib/types";

const props = defineProps<{
    result: NonNullable<DglJob["result"]>;
    fields?: DglFormOutput[];
    files?: Record<string, { url: string; kind: DglMediaKind; compareUrl?: string; compareKind?: DglMediaKind; compareLabel?: string } | undefined>;
    // Resolves a returned path, such as from media::save, to a viewable image or video.
    savedMediaUrl?: (path: string) => string | undefined;
}>();
const emit = defineEmits<{
    (event: "expand-image", src: string, alt: string): void;
    (event: "view-script", script: DglSource, name: string): void;
    (event: "view-saved-script", url: string, name: string): void;
}>();
const dtypeNames: Record<number, string> = { 1: "u8", 2: "i32", 3: "i64", 4: "f32", 5: "f64" };
const extensions: Record<DglMedia["mime_type"], string> = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "video/webm": ".webm",
    "video/x-msvideo": ".avi",
    "video/mp4": ".mp4",
    "audio/wav": ".wav",
    "audio/flac": ".flac",
    "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a",
};

interface ResultItem {
    key: string;
    name: string;
    label: string;
    path?: string;
    media?: DglMedia;
    output?: DglOutput;
}

const items = computed<ResultItem[]>(() => {
    const { media, outputs } = props.result;
    if (props.fields) {
        const mediaByName = new Map(media.map((item) => [item.name, item]));
        const outputsByName = new Map(outputs.map((item) => [item.name, item]));
        return props.fields.map(({ name, label, ...field }) => field.binding === "file"
            ? { key: name, name, label, path: field.path }
            : { key: name, name, label, media: mediaByName.get(name), output: outputsByName.get(name) });
    }
    // Each media dict is also flattened into a mime_type string output. Root
    // media is named "result" too, but flattens without the field prefix.
    const outputNames = new Set(outputs.map((item) => item.name));
    const mimeOutputs = new Set(media.map(({ name }) =>
        name !== "result" || outputNames.has("result.mime_type") ? `${name}.mime_type` : "mime_type"));
    return [
        ...media.map((item) => ({ key: `media:${item.name}`, name: item.name, label: item.name, media: item })),
        ...outputs.filter((item) => !mimeOutputs.has(item.name))
            .map((item) => ({ key: `output:${item.name}`, name: item.name, label: item.name, output: item })),
    ];
});

function isText(output: DglOutput): boolean {
    return typeof output.value === "string" && output.dtype === 1 && output.shape.length === 1;
}

function savedOutputUrl(output: DglOutput): string | undefined {
    return isText(output) ? props.savedMediaUrl?.(output.value as string) : undefined;
}

function fileName(path: string): string {
    return path.split(/[/\\]/).pop() || path;
}

function mediaUrl(media: DglMedia): string {
    return `data:${media.mime_type};base64,${media.b64_json}`;
}
</script>

<template>
    <article v-for="{ key, label, name, path, media, output } in items" :key="key" class="dgl-result">
        <h3>{{ label }}</h3>
        <template v-if="path !== undefined">
            <DglMediaFile v-if="files?.[name]" :url="files[name]!.url" :kind="files[name]!.kind" :label="label" :path="path"
                :compare-url="files[name]!.compareUrl" :compare-kind="files[name]!.compareKind" :compare-label="files[name]!.compareLabel"
                @expand-image="(src, alt) => emit('expand-image', src, alt)" />
            <p v-else-if="hasDglNumberSpecifier(path)" class="dgl-result__shape">Return <code>{{ name }}</code> from <code>main</code> to preview the numbered file.</p>
            <p v-else class="dgl-result__shape">Saved to <code>{{ path }}</code></p>
            <div v-if="files?.[name] && files[name]!.kind !== 'audio'" class="dgl-result__actions">
                <button class="btn-ghost" type="button" aria-haspopup="dialog" :aria-label="'View generation script for ' + label"
                    @click="emit('view-saved-script', files[name]!.url, fileName(path))">Script</button>
            </div>
        </template>
        <template v-else-if="media">
            <p v-if="media.error" class="status-message status-message--error">{{ media.error.message }}</p>
            <template v-else-if="media.b64_json !== undefined && extensions[media.mime_type]">
                <button v-if="media.mime_type.startsWith('image/')" class="dgl-result__image" type="button"
                    :aria-label="'Enlarge ' + label" aria-haspopup="dialog" @click="emit('expand-image', mediaUrl(media), label)">
                    <img :src="mediaUrl(media)" :alt="label" />
                </button>
                <video v-else-if="media.mime_type === 'video/webm' || media.mime_type === 'video/mp4'" :src="mediaUrl(media)" controls preload="metadata" />
                <audio v-else-if="media.mime_type.startsWith('audio/')" :src="mediaUrl(media)" controls preload="metadata" />
                <div class="dgl-result__actions">
                    <a class="btn-ghost" :href="mediaUrl(media)" :download="name + extensions[media.mime_type]" :aria-label="'Download ' + label">Download</a>
                    <button v-if="media.dgl" class="btn-ghost" type="button" aria-haspopup="dialog"
                        :aria-label="'View generation script for ' + label" @click="emit('view-script', media.dgl!, name + extensions[media.mime_type])">Script</button>
                </div>
            </template>
        </template>
        <template v-else-if="output">
            <div v-if="(!fields && !isText(output)) || output.value === undefined" class="dgl-result__shape">
                <code>{{ dtypeNames[output.dtype] ?? output.dtype }} [{{ output.shape.join(', ') }}]</code>
                <span>{{ output.bytes.toLocaleString() }} B</span>
            </div>
            <pre v-if="output.value !== undefined">{{ output.value ?? 'null' }}</pre>
            <div v-if="savedOutputUrl(output)" class="dgl-result__actions">
                <button class="btn-ghost" type="button" aria-haspopup="dialog" :aria-label="'View generation script for ' + label"
                    @click="emit('view-saved-script', savedOutputUrl(output)!, fileName(output.value as string))">Script</button>
            </div>
        </template>
        <p v-else class="dgl-result__shape">The script did not return "{{ name }}".</p>
    </article>
</template>

<style scoped>
.dgl-result { padding: 12px 0; border-top: 1px solid var(--border); }
.dgl-result:first-of-type { margin-top: 8px; }
.dgl-result h3 { font-size: 13px; margin: 0 0 6px; overflow-wrap: anywhere; }
.dgl-result__shape { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--muted); flex-wrap: wrap; }
.dgl-result > video { display: block; max-width: 100%; margin: 8px auto; }
.dgl-result > audio { display: block; max-width: 100%; margin: 8px 0; }
.dgl-result > video, .dgl-result__image > img { max-height: 480px; object-fit: contain; border-radius: 6px; background: var(--panel-subtle); }
.dgl-result__image { display: block; max-width: 100%; margin: 8px auto; padding: 0; border: 0; background: transparent; cursor: zoom-in; }
.dgl-result__image > img { display: block; max-width: 100%; margin: 0; }
.dgl-result__actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.dgl-result__actions > :is(a, button) { padding: 6px 12px; font-size: 13px; line-height: 18px; text-decoration: none; }
.dgl-result pre { white-space: pre-wrap; overflow-wrap: anywhere; font: 13px/1.5 var(--font-mono); margin: 8px 0 0; }
</style>
