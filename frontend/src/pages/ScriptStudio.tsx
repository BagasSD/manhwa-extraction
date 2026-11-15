import { useCallback, useEffect, useState, type CSSProperties } from "react";
import type { ScriptDocument, ScriptSegment } from "../types/script";
import { analyzeScript, createScript, getScript, listScripts, queueTTS, saveScript, saveSegment, scriptAudioUrl, scriptExportUrl } from "../services/scriptApi";

interface Props { projectId: string; projectTitle: string; onBack: () => void }
const button: CSSProperties = { padding: "0.55rem 0.85rem", borderRadius: 6, border: "1px solid #cbd5e1", background: "white", color: "#0f172a", cursor: "pointer", fontWeight: 600 };
const field: CSSProperties = { padding: "0.45rem", border: "1px solid #cbd5e1", borderRadius: 4, width: "100%", boxSizing: "border-box" };

export default function ScriptStudio({ projectId, projectTitle, onBack }: Props) {
  const [scripts, setScripts] = useState<ScriptDocument[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [doc, setDoc] = useState<ScriptDocument | null>(null);
  const [draft, setDraft] = useState("");
  const [uploadName, setUploadName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const refreshList = useCallback(async () => { const rows = await listScripts(projectId); setScripts(rows); if (!selected && rows.length) setSelected(rows[0].id); }, [projectId, selected]);
  useEffect(() => { refreshList().catch((e) => setError(e.message)); }, [refreshList]);
  const refreshDoc = useCallback(async () => { if (selected) { const value = await getScript(projectId, selected); setDoc(value); setDraft(value.content); } else { setDoc(null); } }, [projectId, selected]);
  useEffect(() => { refreshDoc().catch((e) => setError(e.message)); }, [refreshDoc]);
  useEffect(() => {
    if (!selected || !doc?.tts_job || !["pending", "running"].includes(doc.tts_job.status)) return;
    const timer = window.setInterval(() => getScript(projectId, selected).then((value) => { setDoc(value); setDraft(value.content); }).catch((e) => setError(e.message)), 1800);
    return () => window.clearInterval(timer);
  }, [projectId, selected, doc?.tts_job?.status]);
  const act = async (fn: () => Promise<ScriptDocument>, message?: string) => { setBusy(true); setError(""); setNotice(""); try { const value = await fn(); setDoc(value); setDraft(value.content); await refreshList(); if (message) setNotice(message); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const download = async () => { if (!doc) return; try { const response = await fetch(scriptExportUrl(projectId, doc.id)); if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.detail || `Export failed (${response.status})`); } const blob = await response.blob(); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `${doc.id}-v${doc.content_version}.zip`; a.click(); URL.revokeObjectURL(url); } catch (e) { setError((e as Error).message); } };
  const updateSegment = async (segment: ScriptSegment, patch: Record<string, unknown>) => { setBusy(true); setError(""); try { const value = await saveSegment(projectId, doc!.id, segment.id, patch); setDoc(value); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return <main style={{ minHeight: "100vh", background: "#f8fafc", color: "#0f172a", fontFamily: "sans-serif" }}>
    <header style={{ background: "#1e293b", color: "white", padding: "0.8rem 1.2rem", display: "flex", alignItems: "center", gap: "1rem" }}><button style={{ ...button, background: "#334155", color: "white", border: 0 }} onClick={onBack}>← Projects</button><strong>🎙 Full-title Script / TTS — {projectTitle}</strong></header>
    <div style={{ maxWidth: 1050, margin: "1.2rem auto", padding: "0 1rem" }}>
      <aside style={{ padding: "0.8rem 1rem", background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: 6, marginBottom: "1rem" }}>Analisis script dan pembuatan audio mengirim teks script serta instruksi suara ke Google Gemini. API key hanya disimpan di backend.</aside>
      {error && <p role="alert" style={{ color: "#b91c1c" }}>{error}</p>}{notice && <p role="status" style={{ color: "#166534" }}>{notice}</p>}
      <section style={{ background: "white", padding: "1rem", border: "1px solid #e2e8f0", borderRadius: 8, marginBottom: "1rem" }}>
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}><select style={{ ...field, width: "auto", minWidth: 220 }} value={selected} onChange={(e) => { setSelected(e.target.value); if (!e.target.value) { setDoc(null); setDraft(""); setUploadName(""); } }}><option value="">Upload full-title script…</option>{scripts.map((s) => <option value={s.id} key={s.id}>Script v{s.content_version} · {s.status}</option>)}</select>{!selected && <><label style={{ ...button, display: "inline-flex", alignItems: "center", gap: 8 }}><span>Choose .txt</span><input type="file" accept=".txt,text/plain" disabled={busy} onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; if (!file.name.toLowerCase().endsWith(".txt")) { setError("Please upload a .txt file."); return; } if (file.size > 1_000_000) { setError("The script file must be 1 MB or smaller."); return; } setUploadName(file.name); setError(""); try { setDraft(await file.text()); } catch { setError("Could not read the selected text file."); } }} style={{ maxWidth: 180 }} /></label><button style={button} disabled={busy || !draft.trim()} onClick={() => act(() => createScript(projectId, projectTitle, draft), "Full-title script uploaded and saved")}>Save uploaded script</button></>}
          {doc && <><button style={button} disabled={busy || !draft.trim()} onClick={() => act(() => saveScript(projectId, doc.id, draft), "Saved. Reanalyze to regenerate segments.")}>Save script</button><button style={{ ...button, background: "#2563eb", color: "white" }} disabled={busy || doc.status === "analyzing"} onClick={() => act(() => analyzeScript(projectId, doc.id), "Analysis complete")}>{doc.status === "analyzing" ? "Analyzing…" : "Analyze full script"}</button>{doc.status === "analyzed" && <button style={button} disabled={busy || doc.tts_job?.status === "pending" || doc.tts_job?.status === "running"} onClick={() => act(() => queueTTS(projectId, doc.id), "TTS queued")}>Generate all audio</button>}<button style={button} disabled={!doc.segments.length || doc.segments.some((s) => s.tts_status !== "completed")} onClick={download}>Export ZIP</button></>}
        </div>
        {uploadName && !selected && <p style={{ color: "#475569" }}>Selected file: <strong>{uploadName}</strong></p>}
        <p style={{ color: "#475569", fontSize: "0.9rem" }}>Upload one .txt file containing the completed narration for the entire title. Do not split it by chapter.</p>
        {(!selected || doc) && <textarea aria-label="Full-title final narration script" value={draft} onChange={(e) => setDraft(e.target.value)} rows={11} style={{ ...field, marginTop: "0.8rem", fontFamily: "inherit", lineHeight: 1.5, resize: "vertical" }} placeholder="Upload a .txt file containing the final script for this entire manhwa title…" />}
        {doc?.error && <p style={{ color: "#b91c1c" }}>Analysis error: {doc.error}</p>}
      </section>
      {doc?.overall_style && <section style={{ background: "white", padding: "1rem", border: "1px solid #e2e8f0", borderRadius: 8, marginBottom: "1rem" }}><strong>Overall delivery</strong><p style={{ marginBottom: 0 }}>{doc.overall_style.tone} · {doc.overall_style.pacing} · {doc.overall_style.narrator_style}</p></section>}
      {doc?.tts_job && <p role="status">TTS: {doc.tts_job.status} — {doc.tts_job.completed_segments}/{doc.tts_job.total_segments} complete, {doc.tts_job.failed_segments} failed. {doc.tts_job.message}</p>}
      {doc?.segments.map((segment) => <SegmentCard key={`${doc.id}-${segment.id}`} projectId={projectId} doc={doc} segment={segment} busy={busy} onSave={updateSegment} onRetry={() => act(() => queueTTS(projectId, doc.id, segment.id), `Queued segment ${segment.order}`)} />)}
    </div>
  </main>;
}

function SegmentCard({ projectId, doc, segment, busy, onSave, onRetry }: { projectId: string; doc: ScriptDocument; segment: ScriptSegment; busy: boolean; onSave: (segment: ScriptSegment, patch: Record<string, unknown>) => Promise<void>; onRetry: () => void }) {
  const [instruction, setInstruction] = useState(segment.tts_instruction);
  const [mood, setMood] = useState(segment.mood);
  const [pace, setPace] = useState(segment.pace);
  const [energy, setEnergy] = useState(segment.energy);
  const [emphasis, setEmphasis] = useState(segment.emphasis.join(", "));
  const [voice, setVoice] = useState(segment.voice || "");
  useEffect(() => { setInstruction(segment.tts_instruction); setMood(segment.mood); setPace(segment.pace); setEnergy(segment.energy); setEmphasis(segment.emphasis.join(", ")); setVoice(segment.voice || ""); }, [segment]);
  return <article style={{ background: "white", padding: "1rem", border: "1px solid #e2e8f0", borderRadius: 8, marginBottom: "0.75rem" }}>
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}><strong>Segment {segment.order} · {segment.mood} · {segment.estimated_duration_sec.toFixed(1)}s est.</strong><span>{segment.tts_status}{segment.duration_sec ? ` · ${segment.duration_sec.toFixed(1)}s audio` : ""}</span></div>
    <p style={{ whiteSpace: "pre-wrap", lineHeight: 1.6, color: "#334155" }}>{segment.text}</p>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))", gap: "0.6rem" }}><label>Mood<input style={field} value={mood} onChange={(e) => setMood(e.target.value)} /></label><label>Pace<input style={field} value={pace} onChange={(e) => setPace(e.target.value)} /></label><label>Energy (0–1)<input style={field} type="number" min="0" max="1" step="0.05" value={energy} onChange={(e) => setEnergy(Number(e.target.value))} /></label><label>Emphasis (comma separated)<input style={field} value={emphasis} onChange={(e) => setEmphasis(e.target.value)} /></label><label>Voice (optional)<input style={field} value={voice} onChange={(e) => setVoice(e.target.value)} placeholder="Default voice" /></label><label style={{ gridColumn: "1 / -1" }}>TTS instruction<textarea style={field} rows={2} value={instruction} onChange={(e) => setInstruction(e.target.value)} /></label></div>
    <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}><button style={button} disabled={busy} onClick={() => onSave(segment, { mood, pace, energy, emphasis: emphasis.split(",").map((word) => word.trim()).filter(Boolean), voice: voice || null, tts_instruction: instruction })}>Save delivery</button><button style={button} disabled={busy || doc.tts_job?.status === "pending" || doc.tts_job?.status === "running"} onClick={onRetry}>{segment.tts_status === "failed" || segment.tts_status === "completed" ? "Regenerate audio" : "Generate segment"}</button>{segment.tts_status === "completed" && <audio controls src={`${scriptAudioUrl(projectId, doc.id, segment.id)}?v=${encodeURIComponent(doc.updated_at)}`} />}{segment.tts_error && <span style={{ color: "#b91c1c", alignSelf: "center" }}>{segment.tts_error}</span>}</div>
  </article>;
}
