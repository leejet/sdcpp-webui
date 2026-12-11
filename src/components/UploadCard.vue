<script setup lang="ts">
import { ref } from "vue";
import { droppedDglScript } from "../lib/dglMedia";

const props = withDefaults(defineProps<{
    label: string;
    inputId?: string;
    accept?: string;
    selected?: boolean;
    disabled?: boolean;
    clearLabel?: string;
}>(), { clearLabel: "Clear" });
const emit = defineEmits<{
    (event: "select", files: FileList): void;
    (event: "clear"): void;
}>();
const input = ref<HTMLInputElement>();
const dragging = ref(false);

function select(files: FileList | null | undefined): void {
    if (!props.disabled && files?.length) emit("select", files);
}

function pick(event: Event): void {
    const target = event.target as HTMLInputElement;
    select(target.files);
    target.value = "";
}

function drop(event: DragEvent): void {
    dragging.value = false;
    if (droppedDglScript(event)) return;
    event.preventDefault();
    event.stopPropagation();
    select(event.dataTransfer?.files);
}
</script>

<template>
    <div class="upload-card" :class="{ 'upload-card--active': dragging }"
        @dragover.prevent.stop="dragging = !disabled" @dragleave="dragging = false" @drop="drop">
        <div class="upload-card__drop"><slot /></div>
        <div class="upload-card__actions">
            <button class="btn-ghost" type="button" :disabled="disabled" @click="input?.click()">{{ selected ? "Replace" : "Select" }}</button>
            <button v-if="selected" class="btn-ghost" type="button" :disabled="disabled" @click="$emit('clear')">{{ clearLabel }}</button>
            <input :id="inputId" ref="input" type="file" :accept="accept" :aria-label="label" :disabled="disabled" @change="pick" />
        </div>
    </div>
</template>
