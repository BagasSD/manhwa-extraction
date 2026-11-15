import type {
  BatchExtractRequest,
  BatchJobStatus,
  BenchmarkRunRequest,
  BenchmarkRunResult,
  Chapter,
  ChapterContext,
  ChapterSummary,
  CropAllResult,
  ExtractedImage,
  KnownCharacter,
  CharacterIdentityData,
  MultiChapterExtractRequest,
  MultiChapterJobStatus,
  PageContext,
  PageDetail,
  PageInfo,
  PagePanels,
  PanelDetectionStatus,
  OcrTextBox,
  PageTextBoxes,
  OcrChapterStatus,
  ChapterSummaryState,
  ChapterSummaryDraft,
} from "../types/context";

// In dev, route API calls through Vite so browsers running in an isolated
// context (for example Orca) use the same origin and never resolve their own
// localhost:8000. Production builds can still point directly at the API.
export const API_BASE_URL = import.meta.env.DEV
  ? "/api"
  : import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";

export interface HealthResponse {
  status: string;
  app: string;
  env: string;
}

export async function getHealth(): Promise<HealthResponse> {
  const response = await fetch(`${API_BASE_URL}/health`);
  if (!response.ok) {
    throw new Error(`Health check failed: ${response.status}`);
  }
  return response.json();
}

export async function listChapters(): Promise<ChapterSummary[]> {
  const response = await fetch(`${API_BASE_URL}/chapters`);
  if (!response.ok) {
    throw new Error(`Failed to list chapters: ${response.statusText}`);
  }
  return response.json();
}

export async function getChapter(id: string): Promise<Chapter> {
  const response = await fetch(`${API_BASE_URL}/chapters/${id}`);
  if (!response.ok) {
    throw new Error(`Failed to get chapter ${id}: ${response.statusText}`);
  }
  return response.json();
}

export async function createChapter(payload: {
  id?: string;
  title: string;
  source_path: string;
}): Promise<Chapter> {
  const response = await fetch(`${API_BASE_URL}/chapters`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to create chapter: ${response.statusText}`);
  }
  return response.json();
}

export async function downloadChapterFromUrl(payload: {
  url: string;
  title?: string;
  chapter_number?: string;
  id?: string;
  custom_headers?: Record<string, string>;
}): Promise<Chapter> {
  const response = await fetch(`${API_BASE_URL}/chapters/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to download chapter: ${response.statusText}`);
  }
  return response.json();
}

export interface ShinigamiImportResult {
  imported: ChapterSummary[];
  failed: { chapter: string; error: string }[];
  total: number;
}

export async function importShinigamiChapters(payload: {
  url: string;
  title: string;
}): Promise<ShinigamiImportResult> {
  const response = await fetch(`${API_BASE_URL}/chapters/import/shinigami`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Gagal import Shinigami: ${response.statusText}`);
  }
  return response.json();
}


export async function deleteChapter(id: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/chapters/${id}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error(`Failed to delete chapter: ${response.statusText}`);
  }
}

export async function listPages(chapterId: string): Promise<PageInfo[]> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/pages`);
  if (!response.ok) {
    throw new Error(`Failed to list pages: ${response.statusText}`);
  }
  return response.json();
}

export async function getPage(chapterId: string, pageNum: number): Promise<PageDetail> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/pages/${pageNum}`);
  if (!response.ok) {
    throw new Error(`Failed to get page ${pageNum}: ${response.statusText}`);
  }
  return response.json();
}

export function getPageImageUrl(chapterId: string, pageNum: number): string {
  return `${API_BASE_URL}/chapters/${chapterId}/pages/${pageNum}/image`;
}

export async function getCharacterIdentities(title: string): Promise<CharacterIdentityData> {
  const response = await fetch(`${API_BASE_URL}/projects/character-identities?title=${encodeURIComponent(title)}`);
  if (!response.ok) throw new Error(`Failed to load character identities: ${response.statusText}`);
  const result: CharacterIdentityData = await response.json();
  return { identities: result.identities || [], page_overrides: result.page_overrides || [] };
}

export async function saveCharacterIdentities(title: string, data: CharacterIdentityData): Promise<CharacterIdentityData> {
  const response = await fetch(`${API_BASE_URL}/projects/character-identities?title=${encodeURIComponent(title)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to save character identities: ${response.statusText}`);
  }
  const result: CharacterIdentityData = await response.json();
  return { identities: result.identities || [], page_overrides: result.page_overrides || [] };
}

export async function deletePage(
  chapterId: string,
  pageNum: number,
  deleteFile = false
): Promise<Chapter> {
  const response = await fetch(
    `${API_BASE_URL}/chapters/${chapterId}/pages/${pageNum}?delete_file=${deleteFile}`,
    {
      method: "DELETE",
    }
  );
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to delete page ${pageNum}: ${response.statusText}`);
  }
  return response.json();
}


export async function savePageCorrection(
  chapterId: string,
  pageNum: number,
  context: PageContext
): Promise<PageDetail> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/pages/${pageNum}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(context),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to save page correction: ${response.statusText}`);
  }
  return response.json();
}

export async function getKnownCharacters(chapterId: string): Promise<KnownCharacter[]> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/characters`);
  if (!response.ok) {
    throw new Error(`Failed to get characters: ${response.statusText}`);
  }
  return response.json();
}

export async function renameCharacter(
  chapterId: string,
  oldId: string,
  newId: string,
  name?: string,
  description?: string
): Promise<KnownCharacter[]> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/characters/rename`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ old_id: oldId, new_id: newId, name, description }),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to rename character: ${response.statusText}`);
  }
  return response.json();
}

export async function mergeCharacters(
  chapterId: string,
  sourceId: string,
  targetId: string,
  description?: string
): Promise<KnownCharacter[]> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/characters/merge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source_id: sourceId, target_id: targetId, description }),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to merge characters: ${response.statusText}`);
  }
  return response.json();
}

export async function startBatchExtraction(
  chapterId: string,
  payload?: BatchExtractRequest
): Promise<BatchJobStatus> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/extract`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to start batch extraction: ${response.statusText}`);
  }
  return response.json();
}

export async function cancelBatchExtraction(chapterId: string): Promise<BatchJobStatus> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/extract/cancel`, {
    method: "POST",
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to cancel batch extraction: ${response.statusText}`);
  }
  return response.json();
}

export async function getBatchStatus(chapterId: string): Promise<BatchJobStatus> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/extract/status`);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to get batch status: ${response.statusText}`);
  }
  return response.json();
}

export async function startMultiChapterExtraction(
  payload: MultiChapterExtractRequest
): Promise<MultiChapterJobStatus> {
  const response = await fetch(`${API_BASE_URL}/multi-extract`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to start multi-chapter extraction: ${response.statusText}`);
  }
  return response.json();
}

export async function getMultiExtractStatus(): Promise<MultiChapterJobStatus> {
  const response = await fetch(`${API_BASE_URL}/multi-extract/status`);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to get multi-extract status: ${response.statusText}`);
  }
  return response.json();
}

export async function cancelMultiExtraction(): Promise<MultiChapterJobStatus> {
  const response = await fetch(`${API_BASE_URL}/multi-extract/cancel`, {
    method: "POST",
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to cancel multi-extract: ${response.statusText}`);
  }
  return response.json();
}

export async function extractSinglePage(chapterId: string, pageNum: number): Promise<PageDetail> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/pages/${pageNum}/extract`, {
    method: "POST",
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to extract page ${pageNum}: ${response.statusText}`);
  }
  return response.json();
}

export async function retrySinglePage(chapterId: string, pageNum: number): Promise<PageDetail> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/pages/${pageNum}/retry`, {
    method: "POST",
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to retry page ${pageNum}: ${response.statusText}`);
  }
  return response.json();
}

export async function generateChapterContext(
  chapterId: string,
  force = false
): Promise<ChapterContext> {
  const url = `${API_BASE_URL}/chapters/${chapterId}/context${force ? "?force=true" : ""}`;
  const response = await fetch(url, { method: "POST" });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to generate chapter context: ${response.statusText}`);
  }
  return response.json();
}

export async function getChapterContext(chapterId: string): Promise<ChapterContext> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/context`);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to get chapter context: ${response.statusText}`);
  }
  return response.json();
}

export async function saveChapterContext(
  chapterId: string,
  context: ChapterContext
): Promise<ChapterContext> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/context`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(context),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to save chapter context: ${response.statusText}`);
  }
  return response.json();
}

export function getExportJsonUrl(chapterId: string, download = true): string {
  return `${API_BASE_URL}/chapters/${chapterId}/export/json${download ? "?download=true" : ""}`;
}

export function getExportTxtUrl(chapterId: string, download = true): string {
  return `${API_BASE_URL}/chapters/${chapterId}/export/txt${download ? "?download=true" : ""}`;
}

export async function runBenchmark(payload: BenchmarkRunRequest = {}): Promise<BenchmarkRunResult> {
  const response = await fetch(`${API_BASE_URL}/benchmark/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to run benchmark: ${response.statusText}`);
  }
  return response.json();
}

export async function listBenchmarkResults(): Promise<BenchmarkRunResult[]> {
  const response = await fetch(`${API_BASE_URL}/benchmark/results`);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to list benchmark results: ${response.statusText}`);
  }
  return response.json();
}

export async function getBenchmarkResult(runId: string): Promise<BenchmarkRunResult> {
  const response = await fetch(`${API_BASE_URL}/benchmark/results/${runId}`);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to get benchmark result: ${response.statusText}`);
  }
  return response.json();
}

/* ---------- Extract Image (panel detection + crop, 100% local) ---------- */

export async function startPanelDetection(
  chapterId: string,
  payload: { pages?: number[]; overwrite_reviewed?: boolean } = {},
): Promise<PanelDetectionStatus> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/detect-panels`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to start panel detection: ${response.statusText}`);
  }
  return response.json();
}

export async function getPanelDetectionStatus(chapterId: string): Promise<PanelDetectionStatus> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/detect-panels/status`);
  if (!response.ok) {
    throw new Error(`Failed to get panel detection status: ${response.statusText}`);
  }
  return response.json();
}

/** Panels of a page, or null when the page has not been detected yet. */
export async function getPagePanels(chapterId: string, pageNum: number): Promise<PagePanels | null> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/pages/${pageNum}/panels`);
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Failed to get panels for page ${pageNum}: ${response.statusText}`);
  }
  return response.json();
}

export async function savePagePanels(
  chapterId: string,
  pageNum: number,
  bboxes: number[][],
): Promise<PagePanels> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/pages/${pageNum}/panels`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ panels: bboxes.map((bbox) => ({ bbox })) }),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Failed to save panels: ${response.statusText}`);
  }
  return response.json();
}

/** Thrown by cropAllPanels while some pages are not reviewed (HTTP 409). */
export class PanelsNotReviewedError extends Error {
  unreviewedPages: number[];

  constructor(message: string, unreviewedPages: number[]) {
    super(message);
    this.unreviewedPages = unreviewedPages;
  }
}

export async function cropAllPanels(chapterId: string): Promise<CropAllResult> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/crop-all`, { method: "POST" });
  if (response.status === 409) {
    const data = await response.json().catch(() => ({}));
    throw new PanelsNotReviewedError(data.detail || "Some pages are not reviewed", data.unreviewed_pages || []);
  }
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.detail || `Crop all failed: ${response.statusText}`);
  }
  return response.json();
}

export async function listExtractedImages(chapterId: string): Promise<ExtractedImage[]> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/extracted-images`);
  if (!response.ok) {
    throw new Error(`Failed to list extracted images: ${response.statusText}`);
  }
  return response.json();
}

/* ---------- Text box review and Tesseract OCR ---------- */
export async function detectTextBoxes(chapterId: string, pageNum: number): Promise<PageTextBoxes> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/text-ocr/pages/${pageNum}/detect`, { method: "POST" });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || `Text region detection failed: ${response.statusText}`);
  return response.json();
}
export async function detectChapterTextBoxes(chapterId: string): Promise<PageTextBoxes[]> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/text-ocr/detect`, { method: "POST" });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || `Chapter box detection failed: ${response.statusText}`);
  return response.json();
}
export async function getPageTextBoxes(chapterId: string, pageNum: number): Promise<PageTextBoxes | null> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/pages/${pageNum}/text-boxes`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Failed to load text boxes: ${response.statusText}`);
  return response.json();
}
export async function savePageTextBoxes(chapterId: string, pageNum: number, boxes: OcrTextBox[]): Promise<PageTextBoxes> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/pages/${pageNum}/text-boxes`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ boxes }),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || `Failed to save text boxes: ${response.statusText}`);
  return response.json();
}
export async function runChapterOcr(chapterId: string): Promise<OcrChapterStatus> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/text-ocr/run`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ language: "eng+ind" }),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || `Could not start OCR: ${response.statusText}`);
  return response.json();
}
export async function getChapterOcrStatus(chapterId: string): Promise<OcrChapterStatus> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/text-ocr/status`);
  if (!response.ok) throw new Error(`Could not read OCR status: ${response.statusText}`);
  return response.json();
}
export function getTextOcrExportUrl(chapterIds: string[]): string {
  const query = new URLSearchParams(); chapterIds.forEach((id) => query.append("chapter_ids", id));
  return `${API_BASE_URL}/text-ocr/export/txt?${query.toString()}`;
}
export async function getChapterSummary(chapterId: string): Promise<ChapterSummaryState> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/summary`);
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || `Failed to load chapter summary: ${response.statusText}`);
  return response.json();
}
export async function saveChapterSummary(chapterId: string, summary: string): Promise<ChapterSummaryState> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/summary`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ summary }),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || `Failed to save chapter summary: ${response.statusText}`);
  return response.json();
}
export async function draftChapterSummary(chapterId: string): Promise<ChapterSummaryDraft> {
  const response = await fetch(`${API_BASE_URL}/chapters/${chapterId}/summary/draft`, { method: "POST" });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const detail = typeof body.detail === "string" ? body.detail : body.detail?.message;
    const error = new Error(detail || `Failed to draft chapter summary: ${response.statusText}`) as Error & { missingOcrPages?: number[] };
    error.missingOcrPages = body.detail?.missing_ocr_pages;
    throw error;
  }
  return response.json();
}
export async function downloadTextOcrExport(chapterIds: string[]): Promise<Blob> {
  const response = await fetch(getTextOcrExportUrl(chapterIds));
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.detail?.message || body.detail || `Export failed: ${response.statusText}`) as Error & { missingSummaries?: { id: string; title: string }[] };
    error.missingSummaries = body.detail?.missing_summaries;
    throw error;
  }
  return response.blob();
}

export function getExtractedImageUrl(chapterId: string, filename: string): string {
  return `${API_BASE_URL}/chapters/${chapterId}/extracted-images/${encodeURIComponent(filename)}`;
}
