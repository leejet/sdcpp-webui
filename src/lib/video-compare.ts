import { fetchServerMedia, readServerApiKey } from "./api";
import { openAviMovie } from "./avi-preview";
import { createPlaybackControls } from "./media-preview";

export type CompareVideo = { url: string; kind: "avi" | "video"; label: string };

type Layer = {
    element: HTMLImageElement | HTMLVideoElement;
    duration: number;
    width: number;
    height: number;
    audio?: HTMLMediaElement;
    show(time: number, playing: boolean): void;
    destroy(): void;
};

async function aviLayer(source: CompareVideo, signal: AbortSignal, fail: () => void, withAudio: boolean): Promise<Layer> {
    const movie = await openAviMovie(source.url, signal);
    const image = document.createElement("img");
    image.alt = source.label;
    let imageUrl = "";
    let audioUrl = "";
    let requested = 0;
    let shown = -1;
    let drawing = false;

    async function draw(): Promise<void> {
        if (drawing) return;
        drawing = true;
        try {
            while (requested !== shown && !signal.aborted) {
                const next = requested;
                const frame = await movie.frame(next);
                if (signal.aborted) break;
                if (requested !== next) continue;
                if (imageUrl) URL.revokeObjectURL(imageUrl);
                imageUrl = URL.createObjectURL(frame);
                image.src = imageUrl;
                shown = next;
            }
        } catch {
            if (!signal.aborted) fail();
        } finally {
            drawing = false;
        }
    }

    imageUrl = URL.createObjectURL(await movie.frame(0));
    image.src = imageUrl;
    await image.decode();
    shown = 0;
    image.addEventListener("error", fail, { signal });

    let audio: HTMLAudioElement | undefined;
    if (withAudio && movie.audio) {
        const wave = await movie.audio().catch(() => undefined);
        if (wave && !signal.aborted) {
            audioUrl = URL.createObjectURL(wave);
            audio = document.createElement("audio");
            audio.hidden = true;
            audio.preload = "auto";
            audio.src = audioUrl;
        }
    }

    return {
        element: image,
        duration: movie.frameCount / movie.fps,
        width: image.naturalWidth,
        height: image.naturalHeight,
        audio,
        show(time) {
            requested = Math.min(movie.frameCount - 1, Math.max(0, Math.floor(time * movie.fps + 1e-6)));
            void draw();
        },
        destroy() {
            image.removeAttribute("src");
            if (imageUrl) URL.revokeObjectURL(imageUrl);
            if (audio) {
                audio.removeAttribute("src");
                audio.load();
                audio.remove();
            }
            if (audioUrl) URL.revokeObjectURL(audioUrl);
        },
    };
}

async function nativeLayer(source: CompareVideo, signal: AbortSignal, fail: () => void, withAudio: boolean): Promise<Layer> {
    const video = document.createElement("video");
    video.preload = "auto";
    video.playsInline = true;
    video.muted = !withAudio;
    video.setAttribute("aria-label", source.label);
    let objectUrl = "";
    if (source.url.startsWith("blob:") || !readServerApiKey("")) {
        video.src = source.url;
    } else {
        const response = await fetchServerMedia(source.url, { signal });
        if (!response.ok) throw new Error("Cannot load media");
        objectUrl = URL.createObjectURL(await response.blob());
        video.src = objectUrl;
    }
    await new Promise<void>((resolve, reject) => {
        video.addEventListener("loadeddata", () => resolve(), { once: true, signal });
        video.addEventListener("error", () => reject(new Error("Cannot load video")), { once: true, signal });
    });
    video.addEventListener("error", fail, { signal });
    const end = () => Math.max(0, video.duration - 0.001);

    return {
        element: video,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
        width: video.videoWidth,
        height: video.videoHeight,
        audio: withAudio ? video : undefined,
        show(time, playing) {
            const target = Math.min(time, end());
            if (playing && target < end()) {
                if (Math.abs(video.currentTime - target) > 0.15) video.currentTime = target;
                if (video.paused) void video.play().catch(() => {});
            } else {
                if (!video.paused) video.pause();
                if (Math.abs(video.currentTime - target) > 0.001) video.currentTime = target;
            }
        },
        destroy() {
            video.pause();
            video.removeAttribute("src");
            video.load();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        },
    };
}

function openLayer(source: CompareVideo, signal: AbortSignal, fail: () => void, withAudio: boolean): Promise<Layer> {
    return source.kind === "avi" ? aviLayer(source, signal, fail, withAudio) : nativeLayer(source, signal, fail, withAudio);
}

// Plays both videos on one clock. The result drives the timeline and audio; the
// before video holds its last frame when it is shorter.
export function createVideoCompare(host: HTMLElement, result: CompareVideo, before: CompareVideo,
                                   handlers: { unavailable: () => void; beforeUnavailable: () => void }) {
    const player = host.appendChild(document.createElement("div"));
    player.className = "dgl-preview-player dgl-video-compare";
    const stage = player.appendChild(document.createElement("div"));
    stage.className = "dgl-video-compare__stage";
    stage.hidden = true;
    const frame = stage.appendChild(document.createElement("div"));
    frame.className = "image-compare dgl-video-compare__frame";
    frame.setAttribute("role", "group");
    frame.setAttribute("aria-label", "Video comparison");
    const media = frame.appendChild(document.createElement("div"));
    media.className = "image-compare__images";
    const picture = frame.appendChild(document.createElement("button"));
    picture.type = "button";
    picture.className = "image-compare__expand dgl-video-compare__toggle";
    picture.disabled = true;
    for (const name of ["line", "handle"]) {
        const part = frame.appendChild(document.createElement("span"));
        part.className = `image-compare__${name}`;
        part.setAttribute("aria-hidden", "true");
    }
    const dragArea = frame.appendChild(document.createElement("div"));
    dragArea.className = "image-compare__drag-area";
    const slider = dragArea.appendChild(document.createElement("input"));
    slider.type = "range";
    slider.className = "image-compare__slider";
    slider.min = "0";
    slider.max = "100";
    slider.setAttribute("aria-label", "Comparison divider");

    const controls = createPlaybackControls(player, { picture });
    const { toggle, seek, enablePlay, setPlaying, setDuration, setPosition } = controls;
    seek.step = "any";
    const abort = new AbortController();
    const listen = { signal: abort.signal };
    let layers: { result: Layer; before: Layer } | undefined;
    let clock: number | undefined;
    let timer = 0;

    function setSplit(value: number): void {
        const split = Math.min(100, Math.max(0, value));
        frame.style.setProperty("--image-split", `${split}%`);
        frame.classList.toggle("image-compare--at-edge", split === 0 || split === 100);
        slider.value = String(Math.round(split));
        slider.setAttribute("aria-valuetext", `${before.label} ${Math.round(split)}%, result ${100 - Math.round(split)}%`);
    }
    setSplit(0);

    slider.addEventListener("input", () => setSplit(slider.valueAsNumber), listen);
    dragArea.addEventListener("pointerdown", (event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        slider.focus({ preventScroll: true });
        dragArea.setPointerCapture(event.pointerId);
        frame.classList.add("image-compare--dragging");
    }, listen);
    dragArea.addEventListener("pointermove", (event) => {
        if (!dragArea.hasPointerCapture(event.pointerId)) return;
        const { left, width } = frame.getBoundingClientRect();
        if (width > 0) setSplit((event.clientX - left) / width * 100);
    }, listen);
    dragArea.addEventListener("lostpointercapture", () => frame.classList.remove("image-compare--dragging"), listen);

    function render(time: number, playing: boolean): void {
        if (!layers) return;
        layers.result.show(time, playing);
        layers.before.show(Math.min(time, layers.before.duration), playing && time < layers.before.duration);
        setPosition(time);
    }

    function stop(): void {
        clock = undefined;
        cancelAnimationFrame(timer);
        layers?.result.audio?.pause();
        setPlaying(false);
        if (layers) render(seek.valueAsNumber, false);
    }

    function tick(now: number): void {
        if (!layers || clock === undefined) return;
        const audio = layers.result.audio;
        let elapsed = Math.max(0, (now - clock) / 1000);
        if (audio && !audio.paused && !audio.ended) {
            elapsed = audio.currentTime;
            clock = now - elapsed * 1000;
        }
        const duration = layers.result.duration;
        if (elapsed >= duration) {
            seek.value = String(duration);
            stop();
            return;
        }
        render(elapsed, true);
        timer = requestAnimationFrame(tick);
    }

    toggle.addEventListener("click", () => {
        if (!layers || abort.signal.aborted) return;
        if (clock !== undefined) {
            stop();
            return;
        }
        const duration = layers.result.duration;
        const position = seek.valueAsNumber >= duration ? 0 : seek.valueAsNumber;
        clock = performance.now() - position * 1000;
        const audio = layers.result.audio;
        if (audio) {
            audio.currentTime = position;
            void audio.play().catch(() => {});
        }
        setPlaying(true);
        render(position, true);
        timer = requestAnimationFrame(tick);
    }, listen);
    seek.addEventListener("input", () => {
        const position = seek.valueAsNumber;
        if (clock !== undefined) clock = performance.now() - position * 1000;
        const audio = layers?.result.audio;
        if (audio) audio.currentTime = position;
        render(position, clock !== undefined);
    }, listen);

    function release(): void {
        stop();
        abort.abort();
        controls.destroy();
        layers?.result.destroy();
        layers?.before.destroy();
        layers = undefined;
    }

    async function load(): Promise<void> {
        let failedBefore = false;
        const fail = () => {
            if (abort.signal.aborted) return;
            release();
            player.hidden = true;
            handlers.unavailable();
        };
        const failBefore = () => {
            if (abort.signal.aborted) return;
            failedBefore = true;
            release();
            player.hidden = true;
            handlers.beforeUnavailable();
        };
        const [resultLayer, beforeLayer] = await Promise.allSettled([
            openLayer(result, abort.signal, fail, true),
            openLayer(before, abort.signal, failBefore, false),
        ]);
        if (abort.signal.aborted || failedBefore) {
            if (resultLayer.status === "fulfilled") resultLayer.value.destroy();
            if (beforeLayer.status === "fulfilled") beforeLayer.value.destroy();
            return;
        }
        if (resultLayer.status === "rejected") {
            if (beforeLayer.status === "fulfilled") beforeLayer.value.destroy();
            fail();
            return;
        }
        if (!(resultLayer.value.duration > 0 && resultLayer.value.width > 0 && resultLayer.value.height > 0)) {
            if (beforeLayer.status === "fulfilled") beforeLayer.value.destroy();
            resultLayer.value.destroy();
            fail();
            return;
        }
        if (beforeLayer.status === "rejected") {
            resultLayer.value.destroy();
            failBefore();
            return;
        }
        layers = { result: resultLayer.value, before: beforeLayer.value };
        const { width, height } = layers.result;
        frame.style.setProperty("--video-width", `${width}px`);
        frame.style.setProperty("--video-ratio", String(width / height));
        layers.before.element.classList.add("image-compare__before");
        layers.result.element.classList.add("image-compare__result");
        for (const element of [layers.before.element, layers.result.element]) element.draggable = false;
        media.append(layers.before.element, layers.result.element);
        frame.classList.add("image-compare--ready");
        if (layers.result.audio && layers.result.audio !== layers.result.element) player.appendChild(layers.result.audio);
        if (layers.result.audio) controls.addAudio(layers.result.audio);
        setDuration(layers.result.duration);
        stage.hidden = false;
        render(0, false);
        enablePlay();
    }

    return { load, destroy: release };
}
