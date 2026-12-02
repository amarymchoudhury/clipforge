/**
 * Types shared between frontend and backend.
 * The frontend imports this via the `@shared` alias; the backend via a relative path.
 * Keep in sync with database/migrations/0001_schema.sql.
 */

export type AccountStatus = 'pending_approval' | 'approved' | 'rejected' | 'suspended';
export type AppRole = 'user' | 'admin';

export type ProjectStatus =
  | 'uploaded'
  | 'queued'
  | 'analysing'
  | 'transcribing'
  | 'finding_clips'
  | 'generating_clips'
  | 'adding_subtitles'
  | 'completed'
  | 'failed';

export type SourceType = 'upload' | 'url';
export type AspectRatio = '9:16' | '1:1' | '16:9';

export type ClipCategory =
  | 'funny'
  | 'educational'
  | 'motivational'
  | 'podcast'
  | 'debate'
  | 'storytelling'
  | 'interesting_facts'
  | 'reactions'
  | 'other';

export type ExportPlatform = 'tiktok' | 'instagram_reels' | 'facebook_reels' | 'youtube_shorts' | 'generic';

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  uploaded: 'Uploaded',
  queued: 'Queued',
  analysing: 'Analysing',
  transcribing: 'Transcribing',
  finding_clips: 'Finding clips',
  generating_clips: 'Generating clips',
  adding_subtitles: 'Adding subtitles',
  completed: 'Completed',
  failed: 'Failed',
};

/** Order used to render a progress stepper. */
export const PROJECT_STATUS_ORDER: ProjectStatus[] = [
  'uploaded',
  'queued',
  'analysing',
  'transcribing',
  'finding_clips',
  'generating_clips',
  'adding_subtitles',
  'completed',
];

export const ACCEPTED_VIDEO_EXTENSIONS = [
  'mp4', 'mov', 'mkv', 'avi', 'webm', 'flv', 'wmv', 'mpeg', 'mpg',
  'm4v', '3gp', 'ts', 'mts', 'm2ts', 'ogv', 'vob',
] as const;

export const MIN_CLIP_SECONDS = 10;
export const MAX_CLIP_SECONDS = 60;

export interface Profile {
  id: string;
  email: string;
  display_name: string | null;
  status: AccountStatus;
  default_subtitle_theme: string;
  default_aspect_ratio: AspectRatio;
  export_preferences: ExportPreferences;
  rejection_reason: string | null;
  created_at: string;
  updated_at: string;
  reviewed_at: string | null;
}

export interface ExportPreferences {
  platform?: ExportPlatform;
  resolution?: 720 | 1080 | 1440 | 2160;
  burn_subtitles?: boolean;
  include_srt?: boolean;
}

export interface Project {
  id: string;
  user_id: string;
  title: string;
  status: ProjectStatus;
  progress: number;
  progress_detail?: string | null;
  analysis_summary?: AnalysisSummary | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

/** Written by the backend after each analysis run. */
export interface AnalysisSummary {
  windows_total: number;
  windows_analysed: number;
  candidates: number;
  after_quality_filter: number;
  selected: number;
  visual_scan: boolean;
  ai_review: boolean;
  vision_review: boolean;
  /** Fraction of the video (by time) that was covered by successfully analysed windows. */
  coverage: number;
  warnings: string[];
  complete: boolean;
}

export interface OriginalVideo {
  id: string;
  project_id: string;
  user_id: string;
  source_type: SourceType;
  source_url: string | null;
  title: string | null;
  thumbnail_url: string | null;
  storage_path: string | null;
  normalised_path: string | null;
  duration_seconds: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  video_codec: string | null;
  audio_codec: string | null;
  container: string | null;
  size_bytes: number | null;
  language: string | null;
  created_at: string;
}

export interface ClipScores {
  opening: number;
  entertainment: number;
  clarity: number;
  standalone: number;
  pacing: number;
  /** Visual interest from frame analysis; absent when the frame scan was unavailable. */
  visual?: number;
  overall: number;
}

/** A horizontal camera position at a moment in the clip. `t` is seconds from the clip start, `x` is 0..1 of the source width. */
export interface CropKeyframe {
  t: number;
  x: number;
}

export interface CropSettings {
  /**
   * auto      – one static crop centred on the detected subject
   * follow    – the crop window moves between speakers (see `path`)
   * split     – two speakers stacked top/bottom (see `split`)
   * manual    – centre set by the user
   * blur_fill – whole frame fitted over a blurred copy of itself
   */
  mode: 'auto' | 'manual' | 'blur_fill' | 'follow' | 'split';
  /** Horizontal / vertical centre of the crop window, 0..1 of source frame. */
  center_x: number;
  center_y: number;
  zoom: number;
  /** follow mode: camera path, sorted by time. */
  path?: CropKeyframe[];
  /** split mode: horizontal centres of the two speakers (top panel, bottom panel). */
  split?: { top_x: number; bottom_x: number };
}

/** Backend-written details about why a clip was chosen. Stored in generated_clips.analysis. */
export interface ClipAnalysis {
  /** Alternative on-screen hooks, already checked against the clip text. */
  hook_options?: string[];
  /** Short label of what the clip is about; used to keep the set of clips varied. */
  topic?: string;
  /** One-line strengths and cautions shown on the card. */
  reasons?: string[];
  /** Measured from the frames (not an opinion of the language model). */
  visual?: {
    energy: number;
    scene_cuts: number;
    face_ratio: number;
    smile_ratio: number;
    peak_motion: number;
    tags: string[];
    vision_note?: string;
  };
  /** Rank by overall score within the project, 1 = best. */
  rank?: number;
  /** Machine flags such as "opening_trimmed" or "framing:split". */
  flags?: string[];
}

export interface SubtitleStyle {
  theme: string;
  font_family: string;
  /** Font size in px for a 1080px reference (scaled by min(width,height)/1080). */
  font_size: number;
  /** Colours are "#RRGGBB". */
  text_color: string;
  highlight_color: string;
  outline_color: string;
  outline_width: number;
  shadow: boolean;
  background_color: string | null;
  background_opacity: number;
  position: 'top' | 'middle' | 'bottom';
  /** Vertical offset as a fraction of frame height, applied on top of position. */
  offset_y: number;
  /**
   * none          – static line
   * fade / pop / slide_up – line entrance effects
   * word_highlight – active word switches to highlight colour as it is spoken
   * word_by_word  – words appear one at a time as spoken
   * glow          – neon glow on the line
   * karaoke       – progressive left-to-right fill of each word
   */
  animation: 'none' | 'fade' | 'pop' | 'slide_up' | 'word_highlight' | 'word_by_word' | 'glow' | 'karaoke';
  uppercase: boolean;
  words_per_line: number;
}

export interface GeneratedClip {
  id: string;
  project_id: string;
  user_id: string;
  title: string;
  description: string | null;
  hook_text: string | null;
  start_seconds: number;
  end_seconds: number;
  duration_seconds: number;
  score_overall: number;
  score_breakdown: ClipScores;
  category: ClipCategory;
  title_suggestions: string[];
  hashtags: string[];
  aspect_ratio: AspectRatio;
  crop: CropSettings;
  subtitle_theme: string;
  subtitle_style: SubtitleStyle | null;
  storage_path: string | null;
  thumbnail_path: string | null;
  render_status: 'pending' | 'rendering' | 'ready' | 'failed';
  render_error: string | null;
  analysis?: ClipAnalysis;
  created_at: string;
  updated_at: string;
}

export interface SubtitleWord {
  text: string;
  start: number; // seconds relative to clip start
  end: number;
  emphasis?: boolean;
}

export interface SubtitleSegment {
  start: number;
  end: number;
  text: string;
  words: SubtitleWord[];
}

export interface ClipSubtitles {
  id: string;
  clip_id: string;
  language: string;
  segments: SubtitleSegment[];
  srt: string | null;
}

export interface ProcessingJob {
  id: string;
  project_id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  stage: ProjectStatus;
  progress: number;
  attempts: number;
  max_attempts: number;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface NotificationRow {
  id: string;
  user_id: string;
  kind: 'clips_ready' | 'processing_failed' | 'account_approved' | 'account_rejected';
  title: string;
  body: string | null;
  project_id: string | null;
  read_at: string | null;
  created_at: string;
}
