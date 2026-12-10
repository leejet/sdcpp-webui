<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";

const props = withDefaults(defineProps<{
    modelValue: string;
    placeholder?: string;
    minHeight?: number;
    maxHeight?: number;
    visible?: boolean;
    followEnd?: boolean;
    resizable?: boolean;
}>(), { minHeight: 76, maxHeight: 180, visible: true, followEnd: false, resizable: false });
const emit = defineEmits<{ (event: "update:modelValue", value: string): void }>();
const textarea = ref<HTMLTextAreaElement>();
const text = computed({
    get: () => props.modelValue,
    set: (value) => emit("update:modelValue", value),
});

let manualHeight = false;
let dragStartHeight = 0;

function resize(): void {
    const element = textarea.value;
    if (!props.visible || !element || manualHeight) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(props.maxHeight, Math.max(props.minHeight, element.scrollHeight))}px`;
    if (props.followEnd) element.scrollTop = element.scrollHeight;
}

watch(() => [props.modelValue, props.placeholder, props.visible, props.followEnd], resize, { flush: "post" });
onMounted(resize);

function startDrag(): void {
    if (!props.resizable) return;
    dragStartHeight = textarea.value?.offsetHeight ?? 0;
    window.addEventListener("pointerup", endDrag, { once: true });
}

function endDrag(): void {
    if (props.resizable && textarea.value && dragStartHeight && textarea.value.offsetHeight !== dragStartHeight) manualHeight = true;
    dragStartHeight = 0;
}

function resetHeight(event: MouseEvent): void {
    const element = textarea.value;
    if (!props.resizable || !element || !manualHeight) return;
    const rect = element.getBoundingClientRect();
    if (event.clientY < rect.bottom - 16 || event.clientX < rect.right - 16) return;
    manualHeight = false;
    resize();
}
</script>

<template>
    <textarea ref="textarea" v-model="text" rows="3" :placeholder="placeholder"
        @pointerdown="startDrag" @dblclick="resetHeight" />
</template>
