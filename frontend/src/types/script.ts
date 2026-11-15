export interface ScriptStyle {
  tone: string;
  pacing: string;
  narrator_style: string;
}

export interface ScriptScene {
  id: string;
  mood: string;
  description: string;
}

export type SegmentTTSStatus = "pending" | "processing" | "completed" | "failed";

export interface ScriptSegment {
  id: string;
  order: number;
  scene_id: string;
  start_offset: number;
  end_offset: number;
  text: string;
  mood: string;
  pace: string;
  energy: number;
  emphasis: string[];
  tts_instruction: string;
  estimated_duration_sec: number;
  voice: string | null;
  tts_status: SegmentTTSStatus;
  tts_error: string | null;
  audio_file: string | null;
  duration_sec: number | null;
}

export interface ScriptTTSJob {
  id: string;
  status: "pending" | "running" | "completed" | "failed";
  segment_ids: string[];
  total_segments: number;
  completed_segments: number;
  failed_segments: number;
  current_segment_id: string | null;
  message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface ScriptDocument {
  id: string;
  project_id: string;
  project_title: string;
  content: string;
  content_version: number;
  analysis_version: number;
  status: "draft" | "analyzing" | "analyzed" | "analysis_failed";
  overall_style: ScriptStyle | null;
  scenes: ScriptScene[];
  segments: ScriptSegment[];
  tts_job: ScriptTTSJob | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}
