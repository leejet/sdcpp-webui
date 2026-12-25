import type { CACHE_MODES } from "./form-defaults";

// ---------------------------------------------------------------------------
// Image helpers
// ---------------------------------------------------------------------------

export interface ImageEntry {
  name: string;
  type: string;
  dataUrl: string;
  dimensions?: { width: number; height: number };
}

export interface MediaReference {
  file: File;
  url: string;
  duration: number;
  frames: string[];
  audio: string;
  useAudio: boolean;
  processing: boolean;
  progress: string;
  error: string;
  audioError: string;
}

export type ImageTarget =
  | "init_image"
  | "mask_image"
  | "control_image"
  | "ip_adapter_image"
  | "end_image"
  | "ref_images"
  | "control_frames";

export type GenerationMode = "image" | "video";

export interface ImageInputConfig {
  target: ImageTarget;
  label: string;
  description: string;
  layout: "grid" | "full";
}

// ---------------------------------------------------------------------------
// Form model
// ---------------------------------------------------------------------------

export interface GuidanceParams {
  txt_cfg: number;
  img_cfg: string | number;
  distilled_guidance: number;
  slg_layers: string;
  layer_start: number;
  layer_end: number;
  scale: number;
}

export interface SampleParams {
  scheduler: string;
  sample_method: string;
  sample_steps: number;
  eta: string | number;
  shifted_timestep: number;
  flow_shift: string | number;
  guidance: GuidanceParams;
}

export interface VaeTilingParams {
  enabled: boolean;
  tile_size_w: number;
  tile_size_h: number;
  target_overlap: number;
  rel_size_w: number;
  rel_size_h: number;
}

export interface CacheParams {
  mode: string;
  option: string;
  scm_mask: string;
  scm_policy_dynamic: boolean;
}

export interface FormLoraEntry {
  path: string;
  multiplier: number;
  is_high_noise: boolean;
}

export interface GenerationForm {
  prompt: string;
  negative_prompt: string;
  width: number;
  height: number;
  batch_count: number;
  video_frames: number;
  fps: number;
  seed: number;
  clip_skip: number;
  strength: number;
  control_strength: number;
  ip_adapter_strength: number;
  moe_boundary: number;
  vace_strength: number;
  output_format: string;
  output_compression: number;
  preview_mode: string;
  preview_interval: number;
  sample_params: SampleParams;
  high_noise_sample_params: SampleParams;
  init_image: ImageEntry | null;
  end_image: ImageEntry | null;
  ref_images: ImageEntry[];
  ref_video: MediaReference | null;
  ref_audio: MediaReference | null;
  control_frames: ImageEntry[];
  mask_image: ImageEntry | null;
  control_image: ImageEntry | null;
  ip_adapter_image: ImageEntry | null;
  lora: FormLoraEntry[];
  vae_tiling_params: VaeTilingParams;
  cache: CacheParams;
}

// ---------------------------------------------------------------------------
// LoRA
// ---------------------------------------------------------------------------

export interface AvailableLora {
  name: string;
  path: string;
  display_path?: string;
}

// ---------------------------------------------------------------------------
// Capabilities (API response)
// ---------------------------------------------------------------------------

export type GenerationFeatures = Record<string, boolean>;

export interface MediaOutput {
  paths: string[];
  case_insensitive?: boolean;
}

export interface Capabilities {
  generation_features?: GenerationFeatures;
  generation_model_selection?: boolean;
  dgl_export?: boolean;
  media_view?: boolean;
  media_output?: MediaOutput;
  runtime?: ModelStatus;
  model?: {
    stem?: string;
    name?: string;
  };
  current_mode?: "img_gen" | "vid_gen";
  supported_modes?: Array<"img_gen" | "vid_gen">;
  output_formats?: string[];
  output_formats_by_mode?: Partial<Record<"img_gen" | "vid_gen", string[]>>;
  samplers?: string[];
  schedulers?: string[];
  loras?: AvailableLora[];
  preview_modes?: string[];
  limits?: {
    max_queue_size?: number;
    min_width?: number;
    max_width?: number;
    min_height?: number;
    max_height?: number;
  };
  features?: {
    cancel_queued?: boolean;
    cancel_generating?: boolean;
    preview?: boolean;
  };
  features_by_mode?: Partial<Record<"img_gen" | "vid_gen", Record<string, any>>>;
  defaults?: Record<string, any>;
  defaults_by_mode?: Partial<Record<"img_gen" | "vid_gen", Record<string, any>>>;
}

// ---------------------------------------------------------------------------
// Job (API response)
// ---------------------------------------------------------------------------

export interface ImageOutput {
  index: number;
  b64_json: string;
  generation_info?: string;
}

export type JobKind = "img_gen" | "vid_gen";

export interface JobResult {
  images?: ImageOutput[];
  output_format?: string;
  b64_json?: string;
  mime_type?: string;
  fps?: number;
  frame_count?: number;
  generation_info?: string;
}

export interface Job {
  id: string;
  kind?: JobKind;
  status: string;
  cancel_requested?: boolean;
  queue_position?: number;
  created?: number;
  started?: number;
  completed?: number;
  result?: JobResult | null;
  progress?: {
    stage: string;
    detail: string;
    pass: number;
    completed: number | null;
    total: number | null;
    unit: string | null;
    rate?: number | null;
    stage_elapsed_ms: number;
    elapsed_ms: number;
  } | null;
  preview?: {
    pass: number;
    step: number;
    total_steps: number;
    b64_json: string;
  } | null;
  error?: {
    code?: string;
    message?: string;
  } | null;
}

export type ProgressJob = Pick<Job, "status" | "cancel_requested" | "queue_position" | "started" | "completed" | "progress" | "preview">;

// ---------------------------------------------------------------------------
// Cache mode literal union
// ---------------------------------------------------------------------------

export type CacheMode = (typeof CACHE_MODES)[number];

export interface ModelStatus {
  state: "empty" | "configured";
  recipe: string | null;
  models: Record<string, string>;
  error: string | null;
  origin?: string;
  revision?: number;
  runtime_recipe?: Recipe;
}
export interface RecipeDefaults {
  strength?: number;
  moe_boundary?: number;
  width?: number;
  height?: number;
  steps?: number;
  custom_sigmas?: number[];
  cfg_scale?: number;
  img_cfg_scale?: number;
  distilled_guidance?: number;
  sampling_method?: string;
  scheduler?: string;
  video_frames?: number;
  fps?: number;
  flow_shift?: number;
  shifted_timestep?: number;
  high_noise_steps?: number;
  high_noise_cfg_scale?: number;
  high_noise_flow_shift?: number;
  high_noise_sampling_method?: string;
  high_noise_scheduler?: string;
}
export interface VideoConstraints {
  frame_step?: number;
  frame_offset?: number;
  frame_rounding?: "floor" | "ceil";
  min_frames?: number;
  max_frames?: number;
  fixed_fps?: number;
}
export interface Recipe {
  id: string;
  name: string;
  description?: string;
  model_url?: string;
  size_multiple?: number;
  video_constraints?: VideoConstraints;
  required_any?: string[][];
  source: "builtin" | "user" | "command_line" | "current";
  models?: Record<string, string>;
  defaults?: RecipeDefaults;
  features?: string[];
  disabled_features?: string[];
  effective_features?: GenerationFeatures;
  slots: { id: string; label: string; category: string; categories?: string[]; required: boolean }[];
}
export interface MediaFile { root: string; path: string; kind: "image" | "video" | "audio"; }
export interface ModelFile { id: string; name?: string; category: string; path?: string; }
export interface CatalogError { file: string; message: string; }
export interface DglOutput {
    name: string;
    dtype: number;
    shape: number[];
    bytes: number;
    frames: number;
    value?: string | number | null;
}

export interface DglMedia {
    name: string;
    mime_type: "image/png" | "image/jpeg" | "image/webp" |
        "video/webm" | "video/x-msvideo" | "video/mp4" |
        "audio/wav" | "audio/flac" | "audio/mpeg" | "audio/mp4";
    b64_json?: string;
    dgl?: DglSource;
    error?: { code: string; message: string };
}

export interface DglSource {
    source: string;
    warnings?: string[];
}

export interface DglExportResult {
    source: string;
    warnings?: string[];
}

export type DglSourceInspection = ({ status: "found" } & DglSource) | { status: "missing" | "unsupported" | "invalid" };

export interface DglJobInput {
    type: "string" | "bytes";
    value: string;
}

export interface DglModelSource {
    path: string;
    url: string;
    line: number;
    state: "present" | "missing" | "no_digest" | "blocked";
    reason?: string;
}

export interface DglModelSourceCheck {
    download_allowed: boolean;
    download_reason?: string;
    models: DglModelSource[];
}

export interface DglDownloadJob extends Omit<ProgressJob, "preview"> {
    id: string;
    status: "queued" | "generating" | "completed" | "failed" | "cancelled";
    error: { code: string; message: string } | null;
}

export interface DglJob extends Omit<ProgressJob, "preview"> {
    id: string;
    status: "queued" | "generating" | "completed" | "failed" | "cancelled";
    queue_position: number;
    result: { type: string; outputs: DglOutput[]; media: DglMedia[] } | null;
    error: { code: string; message: string } | null;
}
