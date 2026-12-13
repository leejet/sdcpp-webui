<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

defineProps<{ label: string }>();

// Step the dots from a slow timer instead of a CSS animation. Continuous
// animations make the browser render every display frame on the GPU that runs
// inference, which measurably slows sampling.
const active = ref(0);
let timer = 0;
onMounted(() => {
    timer = window.setInterval(() => { active.value = (active.value + 1) % 3; }, 400);
});
onBeforeUnmount(() => window.clearInterval(timer));
</script>

<template>
    <div class="generating-canvas" role="status" aria-live="polite">
        <span class="generating-canvas__label">
            {{ label }}
            <span class="generating-canvas__dots" aria-hidden="true">
                <span v-for="i in 3" :key="i" :class="{ 'is-active': i - 1 === active }"></span>
            </span>
        </span>
    </div>
</template>

<style scoped>
.generating-canvas {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    border-radius: inherit;
    background: var(--panel-subtle);
}
.generating-canvas__label {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 4px 12px;
    border-radius: 999px;
    background: var(--panel);
    color: var(--muted);
    font-size: 13px;
    font-weight: 500;
}
.generating-canvas__dots { display: inline-flex; gap: 4px; }
.generating-canvas__dots span {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: currentColor;
    opacity: 0.3;
}
.generating-canvas__dots span.is-active { opacity: 1; }
</style>
