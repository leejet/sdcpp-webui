<script setup lang="ts">
defineProps<{ label: string }>();
</script>

<template>
    <div class="generating-canvas" role="status" aria-live="polite">
        <div class="generating-canvas__field" aria-hidden="true">
            <span class="generating-canvas__blob generating-canvas__blob--a"></span>
            <span class="generating-canvas__blob generating-canvas__blob--b"></span>
            <span class="generating-canvas__blob generating-canvas__blob--c"></span>
        </div>
        <div class="generating-canvas__grain" aria-hidden="true"></div>
        <div class="generating-canvas__sweep" aria-hidden="true"></div>
        <span class="generating-canvas__label"><span class="generating-canvas__text">{{ label }}</span></span>
    </div>
</template>

<style scoped>
.generating-canvas {
    --generating-ink: color-mix(in srgb, var(--text) 34%, transparent);
    --generating-tint: color-mix(in srgb, #7c8db5 50%, transparent);
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: inherit;
    background: var(--panel-subtle);
    isolation: isolate;
}
.generating-canvas__field { position: absolute; inset: -20%; filter: blur(48px); }
.generating-canvas__blob {
    position: absolute;
    width: 55%;
    aspect-ratio: 1;
    border-radius: 50%;
    background: var(--generating-ink);
    opacity: 0.7;
    animation: generating-drift 9s ease-in-out infinite alternate;
}
.generating-canvas__blob--a { top: 10%; left: 8%; }
.generating-canvas__blob--b { top: 40%; left: 45%; background: var(--generating-tint); animation-duration: 11s; animation-delay: -4s; }
.generating-canvas__blob--c { top: 55%; left: 5%; width: 45%; animation-duration: 13s; animation-delay: -7s; animation-direction: alternate-reverse; }
.generating-canvas__grain {
    position: absolute;
    inset: 0;
    background-image: radial-gradient(color-mix(in srgb, var(--text) 16%, transparent) 0.6px, transparent 0.9px);
    background-size: 5px 5px;
    opacity: 0.5;
    mask-image: radial-gradient(circle at 50% 45%, #000 0%, transparent 85%);
    animation: generating-breathe 3.2s ease-in-out infinite;
}
.generating-canvas__sweep {
    position: absolute;
    inset: -40% 0 auto;
    height: 40%;
    background: linear-gradient(180deg, transparent, color-mix(in srgb, var(--panel) 55%, transparent) 50%, transparent);
    animation: generating-sweep 2.8s cubic-bezier(0.45, 0, 0.25, 1) infinite;
}
.generating-canvas__label {
    position: absolute;
    left: 16px;
    bottom: 14px;
    padding: 4px 12px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--panel) 80%, transparent);
    backdrop-filter: blur(6px);
    font-size: 13px;
    font-weight: 500;
}
.generating-canvas__text {
    color: transparent;
    background-image: linear-gradient(100deg, var(--muted) 35%, var(--text) 50%, var(--muted) 65%);
    background-size: 250% 100%;
    background-clip: text;
    -webkit-background-clip: text;
    animation: generating-shimmer 2.2s linear infinite;
}
@keyframes generating-drift {
    0% { transform: translate(0, 0) scale(1); }
    50% { transform: translate(18%, -12%) scale(1.15); }
    100% { transform: translate(-10%, 14%) scale(0.9); }
}
@keyframes generating-breathe { 50% { opacity: 0.25; } }
@keyframes generating-sweep { to { transform: translateY(350%); } }
@keyframes generating-shimmer { from { background-position: 100% 0; } to { background-position: -150% 0; } }
@media (prefers-reduced-motion: reduce) {
    .generating-canvas__blob, .generating-canvas__grain, .generating-canvas__text { animation: none; }
    .generating-canvas__sweep { display: none; }
}
</style>
