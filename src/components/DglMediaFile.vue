<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { createAviPreview } from "../lib/avi-preview";
import type { DglMediaKind } from "../lib/dglMedia";
import { useMediaSource } from "../lib/useMediaSource";
import ImageCompare from "./ImageCompare.vue";

const props = defineProps<{
    url: string;
    kind: DglMediaKind;
    label: string;
    path: string;
    compareUrl?: string;
    compareLabel?: string;
}>();
const emit = defineEmits<{ (event: "expand-image", src: string, alt: string): void }>();
const { src, failed } = useMediaSource(() => props.kind === "avi" ? undefined : props.url);
const aviHost = ref<HTMLDivElement>();

watch([aviHost, () => props.url], ([host, url], _, onCleanup) => {
    if (!host || props.kind !== "avi") return;
    host.replaceChildren();
    const player = createAviPreview(host, url, props.path, () => { failed.value = true; });
    onCleanup(player.destroy);
    player.load();
});
const before = useMediaSource(() => props.kind === "image" ? props.compareUrl : undefined);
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
    <div v-else-if="kind === 'avi'" ref="aviHost" class="dgl-expanded-host dgl-media-file__avi"></div>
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
.dgl-media-file__note { margin: 6px 0 0; text-align: center; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
</style>
