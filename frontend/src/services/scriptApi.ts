import { API_BASE_URL } from "./api";
import type { ScriptDocument } from "../types/script";

const base = (projectId: string) => `${API_BASE_URL}/projects/${encodeURIComponent(projectId)}/scripts`;
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.detail || `Request failed (${response.status})`);
  }
  return response.json();
}
const json = (method: string, body?: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
export const listScripts = (projectId: string) => request<ScriptDocument[]>(base(projectId));
export const createScript = (projectId: string, projectTitle: string, content: string) => request<ScriptDocument>(base(projectId), json("POST", { project_title: projectTitle, content }));
export const getScript = (projectId: string, id: string) => request<ScriptDocument>(`${base(projectId)}/${id}`);
export const saveScript = (projectId: string, id: string, content: string) => request<ScriptDocument>(`${base(projectId)}/${id}`, json("PUT", { content }));
export const analyzeScript = (projectId: string, id: string) => request<ScriptDocument>(`${base(projectId)}/${id}/analyze`, json("POST"));
export const saveSegment = (projectId: string, id: string, segment: string, patch: Record<string, unknown>) => request<ScriptDocument>(`${base(projectId)}/${id}/segments/${segment}`, json("PATCH", patch));
export const queueTTS = (projectId: string, id: string, segment?: string) => request<ScriptDocument>(`${base(projectId)}/${id}${segment ? `/segments/${segment}` : ""}/tts`, json("POST"));
export const scriptAudioUrl = (projectId: string, id: string, segment: string) => `${base(projectId)}/${id}/segments/${segment}/audio`;
export const scriptExportUrl = (projectId: string, id: string) => `${base(projectId)}/${id}/export`;
