<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { createAviPreview } from "../lib/avi-preview";
import type { DglMediaKind } from "../lib/dglMedia";
import { useMediaSource } from "../lib/useMediaSource";
import { createVideoCompare } from "../lib/video-compare";
import ImageCompare from "./ImageCompare.vue";

const props = defineProps<{
    url: string;
    kind: DglMediaKind;
    label: string;
    path: string;
    compareUrl?: string;
    compareKind?: DglMediaKind;
    compareLabel?: string;
}>();
const emit = defineEmits<{ (event: "expand-image", src: string, alt: string): void }>();
const isMovie = (kind?: DglMediaKind): kind is "avi" | "video" => kind === "avi" || kind === "video";
const videoCompareFailed = ref(false);
const comparingVideo = computed(() => isMovie(props.kind) && isMovie(props.compareKind) && !!props.compareUrl && !videoCompareFailed.value);
const { src, failed } = useMediaSource(() => props.kind === "avi" || comparingVideo.value ? undefined : props.url);
const playerHost = ref<HTMLDivElement>();

watch([() => props.url, () => props.compareUrl], () => { videoCompareFailed.value = false; });
watch([playerHost, () => props.url, () => props.compareUrl, comparingVideo], ([host, url, compareUrl, compare], _, onCleanup) => {
    if (!host || (props.kind !== "avi" && !compare)) return;
    host.replaceChildren();
    const unavailable = () => { failed.value = true; };
    const player = compare && compareUrl && isMovie(props.kind) && isMovie(props.compareKind)
        ? createVideoCompare(host, { url, kind: props.kind, label: props.label },
            { url: compareUrl, kind: props.compareKind, label: props.compareLabel ?? "Before" },
            { unavailable, beforeUnavailable: () => { videoCompareFailed.value = true; } })
        : createAviPreview(host, url, props.path, unavailable);
    onCleanup(player.destroy);
    void player.load();
});
const before = useMediaSource(() => props.kind === "image" && (props.compareKind ?? "image") === "image" ? props.compareUrl : undefined);
const ratio = ref("");
const naturalWidth = ref(0);
const comparing = computed(() => !!before.src.value && !before.failed.value && !!ratio.value);

watch(src, (current, _, onCleanup) => {
    ratio.value = "";
    naturalWidth.value = 0;
    if (!current || props.kind !== "image" || !props.compareUrl) return;
    const image = new Image();
    image.onload = () => {
        ratio.value = `${image.naturalWidth} / ${image.naturalHeight}`;
        naturalWidth.value = image.naturalWidth;
    };
    image.src = current;
    onCleanup(() => { image.onload = null; });
}, { immediate: true });
</script>

<template>
    <p v-if="failed" class="dgl-media-file__note">Cannot load <code>{{ path }}</code>.</p>
    <template v-else-if="kind === 'avi' || comparingVideo">
        <div ref="playerHost" class="dgl-expanded-host dgl-media-file__avi"></div>
        <p v-if="comparingVideo" class="dgl-media-file__note">Drag the divider to compare with {{ compareLabel ?? 'the input' }}.</p>
    </template>
    <template v-else-if="src">
        <ImageCompare v-if="comparing" class="dgl-media-file__compare" :style="{ aspectRatio: ratio, width: `min(100%, ${naturalWidth}px)` }"
            :before-src="before.src.value" :before-label="compareLabel ?? 'Before'" :result-src="src" @expand="emit('expand-image', src, label)" />
        <button v-else-if="kind === 'image'" class="dgl-media-file__image" type="button" :aria-label="'Enlarge ' + label"
            aria-haspopup="dialog" @click="emit('expand-image', src, label)">
            <img :src="src" :alt="label" @error="failed = true" />
        </button>
        <video v-else-if="kind === 'video'" class="dgl-media-file__video" :src="src" controls preload="metadata" @error="failed = true" />
        <audio v-else-if="kind === 'audio'" class="dgl-media-file__audio" :src="src" controls preload="metadata" @error="failed = true" />
        <p v-if="comparing" class="dgl-media-file__note">Drag the divider to compare with {{ compareLabel ?? 'the input' }}.</p>
    </template>
</template>

<style scoped>
.dgl-media-file__image { display: block; max-width: 100%; margin-inline: auto; padding: 0; border: 0; background: transparent; cursor: zoom-in; }
.dgl-media-file__image > img, .dgl-media-file__video { display: block; margin-inline: auto; max-width: 100%; max-height: 480px; object-fit: contain; border-radius: 6px; background: var(--panel-subtle); }
.dgl-media-file__compare { margin-inline: auto; --compare-gutter: 16px; --compare-handle-size: 32px; min-height: 0; max-height: none; }
.dgl-media-file__compare :deep(img) { max-height: none; }
.dgl-media-file__avi, .dgl-media-file__audio { display: block; width: 100%; }
.dgl-media-file__avi :deep(.dgl-expanded-player) { box-shadow: none; }
.dgl-media-file__avi :deep(.dgl-playback-picture :is(img, video)) { max-height: 480px; }
.dgl-media-file__avi :deep(.dgl-video-compare__stage) {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 0;
    border-radius: 12px 12px 0 0;
    background: #09090b;
}
.dgl-media-file__avi :deep(.dgl-video-compare__stage[hidden]) { display: none; }
.dgl-media-file__avi :deep(.dgl-video-compare__frame) {
    --compare-gutter: 16px;
    --compare-handle-size: 32px;
    width: min(100%, var(--video-width));
    aspect-ratio: var(--video-ratio);
}
.dgl-media-file__avi :deep(.dgl-video-compare__frame .image-compare__images :is(img, video)) {
    width: 100%;
    height: 100%;
    max-height: none;
    object-fit: fill;
    border-radius: 0;
    background: transparent;
}
.dgl-media-file__avi :deep(.dgl-video-compare__toggle) { cursor: pointer; }
.dgl-media-file__avi :deep(.dgl-video-compare:fullscreen .dgl-video-compare__stage) { container-type: size; padding: 0; border-radius: 0; }
.dgl-media-file__avi :deep(.dgl-video-compare:fullscreen .dgl-video-compare__frame) { width: min(100cqw, 100cqh * var(--video-ratio)); }
.dgl-media-file__note { margin: 6px 0 0; text-align: center; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
</style>
