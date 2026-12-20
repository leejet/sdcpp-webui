<script setup lang="ts">
import type { DglListInput, DglNumberInput, DglNumberListInput } from "../lib/dglForm";
import { validateDglNumber } from "../lib/dglNumbers";
import DglMediaFile from "./DglMediaFile.vue";
import DglNumberField from "./DglNumberField.vue";
import SearchableSelect from "./SearchableSelect.vue";

type Option = { value: string; label: string };
type Preview = InstanceType<typeof DglMediaFile>["$props"];

const props = defineProps<{
    id: string;
    input: DglListInput;
    items: string[];
    pair?: DglNumberListInput;
    values?: string[];
    options: (current: string) => Option[];
    preview?: (path: string, label: string) => Preview | undefined;
    uploadable?: boolean;
    uploading?: boolean;
    uploadDisabled?: boolean;
}>();
const emit = defineEmits<{
    (event: "change", items: string[], values: string[] | undefined): void;
    (event: "expand-image", src: string, alt: string): void;
    (event: "upload"): void;
}>();

function itemLabel(index: number): string {
    return `${props.input.label} ${index + 1}`;
}

function valueInput(index: number): DglNumberInput {
    const pair = props.pair!;
    return { ...pair, list: false, label: `${pair.label} for ${itemLabel(index)}`, defaultValue: pair.itemDefault };
}

function valueAt(index: number): string {
    return props.values?.[index] ?? props.pair?.itemDefault ?? "";
}

function valueError(index: number): string | undefined {
    if (!props.pair) return;
    try {
        validateDglNumber(props.pair.type, valueAt(index), props.pair.rules, props.pair.label);
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}

function pairedValues(): string[] | undefined {
    return props.pair ? props.items.map((_, index) => valueAt(index)) : undefined;
}

function setItem(index: number, value: string): void {
    emit("change", props.items.map((item, current) => current === index ? value : item), pairedValues());
}

function setValue(index: number, value: string): void {
    emit("change", props.items, pairedValues()?.map((item, current) => current === index ? value : item));
}

function add(): void {
    const item = props.items[props.items.length - 1] ?? props.options("")[0]?.value ?? "";
    const values = pairedValues();
    emit("change", [...props.items, item], values && [...values, props.pair!.itemDefault]);
}

function remove(index: number): void {
    emit("change", props.items.filter((_, current) => current !== index), pairedValues()?.filter((_, current) => current !== index));
}
</script>

<template>
    <div class="dgl-list">
        <p v-if="!items.length" class="hint">No {{ input.type === 'model' ? 'files' : input.type }} selected.</p>
        <div v-for="(item, index) in items" :key="index" class="dgl-list__item">
            <div class="dgl-list__row">
                <SearchableSelect :id="id + (index ? '-' + index : '')" class="dgl-list__select" :model-value="item"
                    :options="options(item)" :placeholder="'Search ' + (input.type === 'model' ? 'model' : input.type) + ' files'"
                    :aria-label="itemLabel(index)" @update:model-value="setItem(index, $event)" />
                <div v-if="pair" class="dgl-list__value">
                    <DglNumberField :id="id + '-value-' + index" :input="valueInput(index)" :model-value="valueAt(index)"
                        :error="valueError(index)" @update:model-value="setValue(index, $event)" />
                </div>
                <button class="btn-ghost dgl-icon-btn" type="button" :disabled="items.length <= input.min"
                    :title="'Remove ' + itemLabel(index)" :aria-label="'Remove ' + itemLabel(index)" @click="remove(index)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false">
                        <path d="M18 6 6 18" /><path d="m6 6 12 12" />
                    </svg>
                </button>
            </div>
            <div v-if="preview?.(item, itemLabel(index))" class="dgl-media-input">
                <DglMediaFile v-bind="preview(item, itemLabel(index))!" @expand-image="(src, alt) => emit('expand-image', src, alt)" />
            </div>
        </div>
        <div class="dgl-list__actions">
            <button class="btn-secondary dgl-list__add" type="button"
                :disabled="input.max !== undefined && items.length >= input.max" @click="add">Add {{ input.type === 'model' ? 'file' : input.type }}</button>
            <button v-if="uploadable" class="btn-secondary dgl-list__add" type="button" :disabled="uploading || uploadDisabled"
                :aria-busy="uploading" @click="emit('upload')">{{ uploading ? 'Uploading…' : `Upload ${input.type}` }}</button>
        </div>
    </div>
</template>

<style scoped>
.dgl-list { display: grid; gap: 10px; }
.dgl-list__row { display: flex; gap: 6px; align-items: flex-start; }
.dgl-list__select { flex: 1; min-width: 0; }
.dgl-list__value { width: 96px; flex: none; }
.dgl-list__actions { display: flex; flex-wrap: wrap; gap: 8px; }
.dgl-list__add { justify-self: start; padding: 6px 12px; font-size: 13px; line-height: 18px; }
.dgl-icon-btn { display: inline-grid; place-items: center; width: 30px; height: 30px; padding: 0; flex: none; }
.dgl-media-input { margin-top: 10px; }
.dgl-media-input :deep(:is(.dgl-media-file__image, .dgl-media-file__image > img, .dgl-media-file__video)) { margin-inline: 0; }
.dgl-media-input :deep(.dgl-media-file__note) { text-align: start; }
.dgl-media-input :deep(:is(.dgl-media-file__image > img, .dgl-media-file__video)) { max-height: 220px; }
.dgl-media-input :deep(.dgl-playback-picture :is(img, video)) { max-height: 220px; }
</style>
