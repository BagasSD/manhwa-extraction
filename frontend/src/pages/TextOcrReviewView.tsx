import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Chapter, ChapterSummary, OcrChapterStatus, OcrTextBox, PageTextBoxes } from "../types/context";
import { detectChapterTextBoxes, detectTextBoxes, downloadTextOcrExport, draftChapterSummary, getChapter, getChapterOcrStatus, getChapterSummary, getCharacterIdentities, getKnownCharacters, getPageImageUrl, getPageTextBoxes, runChapterOcr, saveChapterSummary, saveCharacterIdentities, savePageTextBoxes } from "../services/api";
import { PanelOverlay, type EditablePanel } from "../components/PanelOverlay/PanelOverlay";

type EditableBox = OcrTextBox & { key: string };
type CharacterOption = { id: string; name: string; image?: string };
const button: React.CSSProperties = { border: 0, borderRadius: 5, padding: "7px 10px", color: "white", fontWeight: 600, cursor: "pointer" };
const projectTitleForChapter = (title: string) => title.replace(/\s*(?:[-–—]\s*)?(?:(?:chapter|ch\.?)\s*)?#?\d+\s*$/i, "").trim() || title;

export default function TextOcrReviewView({ chapterId, chapters, onBack, onOpenChapter }: { chapterId: string; chapters: ChapterSummary[]; onBack: () => void; onOpenChapter: (id: string) => void }) {
  const [chapter, setChapter] = useState<Chapter | null>(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PageTextBoxes | null>(null);
  const [boxes, setBoxes] = useState<EditableBox[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [scale, setScale] = useState(0);
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const [job, setJob] = useState<OcrChapterStatus | null>(null);
  const [message, setMessage] = useState("");
  const [roster, setRoster] = useState<CharacterOption[]>([]);
  const [showAddCharacter, setShowAddCharacter] = useState(false);
  const [characterName, setCharacterName] = useState("");
  const [portrait, setPortrait] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [exportSelection, setExportSelection] = useState<string[]>([chapterId]);
  const [activeTab, setActiveTab] = useState<"boxes" | "summary">("boxes");
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [summary, setSummary] = useState("");
  const [summaryLoaded, setSummaryLoaded] = useState(false);
  const [summarySaveState, setSummarySaveState] = useState<"loading" | "saved" | "saving" | "error">("loading");
  const [summaryError, setSummaryError] = useState("");
  const [summaryPreview, setSummaryPreview] = useState("");
  const [missingVisualPages, setMissingVisualPages] = useState<number[]>([]);
  const [summaryDrafting, setSummaryDrafting] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const [mention, setMention] = useState<{ start: number; end: number; query: string } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [identityNames, setIdentityNames] = useState<string[]>([]);
  const [missingExportSummaries, setMissingExportSummaries] = useState<{ id: string; title: string }[]>([]);
  const [exporting, setExporting] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const summaryRef = useRef<HTMLTextAreaElement>(null);
  const savedSummaryRef = useRef("");
  const counter = useRef(0);
  const storageKey = `text-ocr-characters:${chapterId}`;

  const loadPage = useCallback(async (pageNum: number) => {
    const result = await getPageTextBoxes(chapterId, pageNum);
    setData(result);
    setBoxes((result?.boxes ?? []).map((b) => ({ ...b, key: `box-${counter.current++}` })));
    setDirty(false); setSelected(null);
  }, [chapterId]);

  useEffect(() => {
    setSummary("");
    setSummaryError("");
    setSummarySaveState("loading");
    setSummaryPreview("");
    setMissingVisualPages([]);
    setMissingExportSummaries([]);
    savedSummaryRef.current = "";
    getChapter(chapterId).then((c) => { setChapter(c); setPage(c.pages[0]?.page_number ?? 1); }).catch((e) => setMessage((e as Error).message));
    let stored: CharacterOption[] = [];
    try { stored = JSON.parse(localStorage.getItem(storageKey) || "[]"); } catch { stored = []; }
    setRoster(stored);
    getKnownCharacters(chapterId).then((known) => {
      setRoster((old) => {
        const merged = [...known.map((c) => ({ id: c.id, name: c.name || c.description || c.id })), ...old];
        const unique = merged.filter((item, index) => merged.findIndex((candidate) => candidate.id === item.id) === index);
        localStorage.setItem(storageKey, JSON.stringify(unique));
        return unique;
      });
    }).catch(() => {});
    getChapterOcrStatus(chapterId).then(setJob).catch(() => {});
    setSummaryLoaded(false);
    getChapterSummary(chapterId).then((result) => {
      savedSummaryRef.current = result.summary;
      setSummary(result.summary);
      setSummarySaveState("saved");
      setSummaryLoaded(true);
    }).catch((e) => { setSummaryError((e as Error).message); setSummarySaveState("error"); });
  }, [chapterId, storageKey]);
  useEffect(() => {
    if (!chapter?.title) return;
    getCharacterIdentities(projectTitleForChapter(chapter.title)).then((result) => {
      setIdentityNames(result.identities.map((identity) => identity.name));
    }).catch(() => setIdentityNames([]));
  }, [chapter?.title]);
  useEffect(() => { if (chapter) loadPage(page).catch((e) => setMessage((e as Error).message)); }, [chapter, page, loadPage]);
  useEffect(() => {
    const image = imgRef.current;
    if (!image) return;
    const observer = new ResizeObserver(() => {
      if (image.naturalWidth) setScale(image.clientWidth / image.naturalWidth);
    });
    observer.observe(image);
    return () => observer.disconnect();
  }, [chapter, page]);
  useEffect(() => {
    if (job?.status !== "running") return;
    const timer = window.setInterval(() => getChapterOcrStatus(chapterId).then(setJob).catch(() => {}), 1000);
    return () => window.clearInterval(timer);
  }, [job?.status, chapterId]);
  useEffect(() => {
    if (!chapter) return;
    let active = true;
    Promise.all(chapter.pages.map((item) => getPageTextBoxes(chapterId, item.page_number)))
      .then((results) => setDraftReady(active && results.every((item) => !!item?.reviewed && item.boxes.every((box) => box.excluded || box.ocr_done))))
      .catch(() => setDraftReady(false));
    return () => { active = false; };
  }, [chapterId, chapter?.pages.length, job?.status, data?.page, data?.updated_at]);

  const persistSummary = useCallback(async (force = false) => {
    if (!summaryLoaded || (!force && summary === savedSummaryRef.current)) return true;
    setSummarySaveState("saving");
    try {
      const saved = await saveChapterSummary(chapterId, summary);
      savedSummaryRef.current = saved.summary;
      setSummarySaveState("saved");
      setSummaryError("");
      return true;
    } catch (e) {
      setSummarySaveState("error");
      setSummaryError((e as Error).message);
      return false;
    }
  }, [chapterId, summary, summaryLoaded]);
  useEffect(() => {
    if (!summaryLoaded || summary === savedSummaryRef.current) return;
    setSummarySaveState("saving");
    const timer = window.setTimeout(() => { void persistSummary(true); }, 800);
    return () => window.clearTimeout(timer);
  }, [summary, summaryLoaded, persistSummary]);

  const selectedBox = boxes.find((b) => b.key === selected) ?? null;
  const editableBoxes: EditablePanel[] = useMemo(() => boxes.map((b) => ({ key: b.key, bbox: b.bbox })), [boxes]);
  const pages = chapter?.pages ?? [];
  const updateBox = (key: string, bbox: number[]) => { setBoxes((old) => old.map((b) => b.key === key ? { ...b, bbox } : b)); setDirty(true); };
  const deleteBox = (key: string) => { setBoxes((old) => old.filter((b) => b.key !== key)); setSelected(null); setDirty(true); };
  const addBox = () => {
    if (!imageSize.width || !scale) return;
    const w = Math.max(50, Math.round(imageSize.width * .15)), h = Math.max(28, Math.round(imageSize.height * .025));
    setBoxes((old) => [...old, { id: crypto.randomUUID().slice(0, 12), key: `box-${counter.current++}`, bbox: [Math.round(imageSize.height * .45), Math.round(imageSize.width * .4), Math.round(imageSize.height * .45) + h, Math.round(imageSize.width * .4) + w], source: "manual", speaker_id: null, speaker_name: null, utterance: "spoken", text: "", confidence: null, excluded: false, ocr_done: false }]);
    setDirty(true);
  };
  const save = async () => {
    setBusy(true); setMessage("");
    try {
      const saved = await savePageTextBoxes(chapterId, page, boxes.map(({ key: _key, ...box }) => box));
      setData(saved); setBoxes(saved.boxes.map((b) => ({ ...b, key: `box-${counter.current++}` }))); setDirty(false); setMessage(`Box halaman ${page} tersimpan.`);
    } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  };
  const detect = async () => {
    if (dirty && !window.confirm("Deteksi ulang akan mengganti box yang belum disimpan. Lanjutkan?")) return;
    setBusy(true); setMessage("");
    try { const result = await detectTextBoxes(chapterId, page); setData(result); setBoxes(result.boxes.map((b) => ({ ...b, key: `box-${counter.current++}` }))); setDirty(false); setMessage(`${result.boxes.length} kandidat box ditandai. OCR belum dijalankan.`); }
    catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  };
  const detectWholeChapter = async () => {
    if (dirty && !window.confirm("Deteksi chapter akan mengganti box halaman yang belum disimpan. Lanjutkan?")) return;
    setBusy(true); setMessage("");
    try {
      const result = await detectChapterTextBoxes(chapterId);
      const current = result.find((item) => item.page === page);
      if (current) { setData(current); setBoxes(current.boxes.map((b) => ({ ...b, key: `box-${counter.current++}` }))); setDirty(false); }
      setMessage(`Deteksi selesai: ${result.reduce((sum, item) => sum + item.boxes.length, 0)} box pada ${result.length} halaman. OCR belum dijalankan.`);
    } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  };
  const addCharacter = async () => {
    const name = characterName.trim(); if (!name) return;
    if (!chapter) return;
    setBusy(true);
    try {
      const currentBank = await getCharacterIdentities(projectTitleForChapter(chapter.title));
      const existing = currentBank.identities.find((identity) => identity.name.toLocaleLowerCase() === name.toLocaleLowerCase());
      const identity = existing ?? { id: `identity-${crypto.randomUUID()}`, name, members: [] };
      const nextBank = existing ? currentBank : { ...currentBank, identities: [...currentBank.identities, identity] };
      const savedBank = await saveCharacterIdentities(projectTitleForChapter(chapter.title), nextBank);
      setIdentityNames(savedBank.identities.map((item) => item.name));
      const nextRoster = [...roster.filter((item) => item.id !== identity.id), { id: identity.id, name: identity.name, image: portrait }];
      setRoster(nextRoster); localStorage.setItem(storageKey, JSON.stringify(nextRoster));
      if (selected) setBoxes((old) => old.map((b) => b.key === selected ? { ...b, speaker_id: identity.id, speaker_name: identity.name } : b));
      setDirty(true); setCharacterName(""); setPortrait(undefined); setShowAddCharacter(false);
    } catch (e) { setMessage(`Gagal menyimpan karakter: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };
  const capturePortrait = () => {
    if (!selectedBox || !imgRef.current) return;
    const [y1, x1, y2, x2] = selectedBox.bbox;
    const canvas = document.createElement("canvas"); canvas.width = x2 - x1; canvas.height = y2 - y1;
    canvas.getContext("2d")?.drawImage(imgRef.current, x1, y1, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    setPortrait(canvas.toDataURL("image/jpeg", .8));
  };
  const runOcr = async () => {
    if (dirty) { setMessage("Simpan perubahan box halaman ini sebelum menjalankan OCR."); return; }
    const reviewStates = await Promise.all(pages.map((p) => getPageTextBoxes(chapterId, p.page_number)));
    const unreviewed = pages.filter((_, index) => !reviewStates[index]?.reviewed).map((p) => p.page_number);
    if (unreviewed.length) { setMessage(`Simpan review box di semua halaman terlebih dahulu. Belum direview: ${unreviewed.join(", ")}`); return; }
    setBusy(true); setMessage("");
    try { const started = await runChapterOcr(chapterId); setJob(started); setMessage(started.message || "OCR chapter dimulai."); }
    catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  };
  const mentionOptions = mention
    ? identityNames.filter((name) => name.toLocaleLowerCase().includes(mention.query.toLocaleLowerCase())).slice(0, 8)
    : [];
  const updateMention = (value: string, caret: number) => {
    const beforeCaret = value.slice(0, caret);
    const match = beforeCaret.match(/(^|\s)@([\p{L}\p{N}_-]*)$/u);
    if (!match) { setMention(null); setMentionIndex(0); return; }
    const start = caret - match[0].length + match[1].length;
    setMention({ start, end: caret, query: match[2] });
    setMentionIndex(0);
  };
  const chooseMention = (name: string) => {
    if (!mention) return;
    const insertion = `${name} `;
    const next = `${summary.slice(0, mention.start)}${insertion}${summary.slice(mention.end)}`;
    const caret = mention.start + insertion.length;
    setSummary(next); setMention(null);
    requestAnimationFrame(() => summaryRef.current?.setSelectionRange(caret, caret));
  };
  const draftSummary = async () => {
    setSummaryDrafting(true); setSummaryError(""); setMissingVisualPages([]); setSummaryPreview("");
    try {
      const result = await draftChapterSummary(chapterId);
      setSummaryPreview(result.summary);
      setMissingVisualPages(result.missing_visual_pages);
    } catch (e) {
      const err = e as Error & { missingOcrPages?: number[] };
      setSummaryError(err.missingOcrPages?.length
        ? `${err.message} Halaman: ${err.missingOcrPages.join(", ")}`
        : err.message);
    } finally { setSummaryDrafting(false); }
  };
  const exportTxt = async () => {
    if (!exportSelection.length) { setSummaryError("Pilih setidaknya satu chapter untuk diekspor."); return; }
    if (!(await persistSummary(true))) return;
    setExporting(true); setSummaryError(""); setMissingExportSummaries([]);
    try {
      const blob = await downloadTextOcrExport(exportSelection);
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = href; link.download = "manhwa-dialogue.txt";
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (e) {
      const err = e as Error & { missingSummaries?: { id: string; title: string }[] };
      setSummaryError(err.message);
      setMissingExportSummaries(err.missingSummaries ?? []);
    } finally { setExporting(false); }
  };
  const openChapterSummary = async (id: string) => {
    if (!(await persistSummary(true))) return;
    if (id === chapterId) setActiveTab("summary");
    else onOpenChapter(id);
  };
  const goBack = async () => {
    if (!(await persistSummary(true))) return;
    onBack();
  };

  return <div style={{ height: "100vh", display: "flex", flexDirection: "column", fontFamily: "sans-serif", color: "#1e293b" }}>
    <header style={{ padding: "10px 16px", borderBottom: "1px solid #cbd5e1", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <div><button onClick={() => void goBack()} style={{ ...button, background: "#475569", marginRight: 12 }}>← Kembali</button><strong>{chapter?.title ?? "Text OCR"}</strong><span style={{ marginLeft: 12, color: "#64748b" }}>Atur box dahulu; OCR hanya berjalan setelah ditekan.</span></div>
      <div style={{ display: "flex", gap: 8 }}>
        {activeTab === "boxes" && <button onClick={save} disabled={busy || !dirty} style={{ ...button, background: dirty ? "#2563eb" : "#94a3b8" }}>Simpan box</button>}
        {activeTab === "boxes" && <button onClick={runOcr} disabled={busy || job?.status === "running" || !data?.reviewed} style={{ ...button, background: "#15803d" }}>Jalankan OCR chapter</button>}
      </div>
    </header>
    <main style={{ flex: 1, minHeight: 0, display: "flex" }}>
      <nav style={{ width: 110, overflowY: "auto", borderRight: "1px solid #cbd5e1", padding: 6 }}>
        {pages.map((p) => <button key={p.page_number} onClick={async () => { if (dirty && !window.confirm("Perubahan belum disimpan. Pindah halaman?")) return; setPage(p.page_number); }} style={{ display: "block", width: "100%", marginBottom: 4, padding: 8, border: 0, background: page === p.page_number ? "#dbeafe" : "#f1f5f9", cursor: "pointer" }}>Hal. {p.page_number}</button>)}
      </nav>
      <section style={{ flex: 1, overflow: "auto", textAlign: "center", background: "#0f172a", padding: 12 }}>
        <div style={{ position: "relative", display: "inline-block", maxWidth: "100%", lineHeight: 0 }}>
          <img ref={imgRef} src={getPageImageUrl(chapterId, page)} alt={`Halaman ${page}`} draggable={false} onLoad={(e) => { const im = e.currentTarget; setImageSize({ width: im.naturalWidth, height: im.naturalHeight }); setScale(im.clientWidth / im.naturalWidth); }} style={{ maxWidth: "100%", width: imageSize.width || undefined }} />
          {!!scale && <PanelOverlay panels={editableBoxes} scale={scale} imageWidth={imageSize.width} imageHeight={imageSize.height} selectedKey={selected} onSelect={setSelected} onChange={updateBox} onDelete={deleteBox} />}
        </div>
      </section>
      {!panelCollapsed && <aside style={{ width: 340, flexShrink: 0, overflowY: "auto", borderLeft: "1px solid #cbd5e1", padding: 12, display: "flex", flexDirection: "column", gap: 10, position: "relative" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div style={{ display: "flex", gap: 4 }}>
            <button onClick={() => setActiveTab("boxes")} style={{ ...button, background: activeTab === "boxes" ? "#1d4ed8" : "#64748b" }}>Box teks</button>
            <button onClick={() => setActiveTab("summary")} style={{ ...button, background: activeTab === "summary" ? "#0f766e" : "#64748b" }}>Ringkasan chapter</button>
          </div>
          <button aria-label="Ciutkan panel" onClick={() => setPanelCollapsed(true)} style={{ border: 0, background: "transparent", fontSize: 20, cursor: "pointer" }}>›</button>
        </div>
        {activeTab === "boxes" ? <>
        <strong>Box teks · halaman {page}{dirty ? " · belum disimpan" : ""}</strong>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button onClick={detectWholeChapter} disabled={busy} style={{ ...button, background: "#b45309" }}>Deteksi box chapter</button>
          <button onClick={detect} disabled={busy} style={{ ...button, background: "#d97706" }}>Deteksi box</button>
          <button onClick={addBox} disabled={!scale} style={{ ...button, background: "#475569" }}>+ Tambah box</button>
        </div>
        {selectedBox ? <div style={{ borderTop: "1px solid #e2e8f0", paddingTop: 8, display: "grid", gap: 8 }}>
          <label>Box {boxes.findIndex((b) => b.key === selected) + 1} · teks hasil OCR
            <textarea value={selectedBox.text} onChange={(e) => { setBoxes((old) => old.map((b) => b.key === selected ? { ...b, text: e.target.value } : b)); setDirty(true); }} rows={3} style={{ width: "100%", boxSizing: "border-box" }} />
          </label>
          <label>Pemilik
            <select value={selectedBox.speaker_id ?? ""} onChange={(e) => { const person = roster.find((c) => c.id === e.target.value); setBoxes((old) => old.map((b) => b.key === selected ? { ...b, speaker_id: person?.id ?? null, speaker_name: person?.name ?? null } : b)); setDirty(true); }} style={{ width: "100%" }}>
              <option value="">Narator / belum dipilih</option>{roster.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <button onClick={() => setShowAddCharacter(true)} style={{ ...button, background: "#7c3aed" }}>+ Tambahkan karakter</button>
          <label>Jenis ujaran<select value={selectedBox.utterance} onChange={(e) => { setBoxes((old) => old.map((b) => b.key === selected ? { ...b, utterance: e.target.value as "spoken" | "thought" } : b)); setDirty(true); }} style={{ width: "100%" }}><option value="spoken">Diucapkan</option><option value="thought">Dalam pikiran</option></select></label>
          {selectedBox.confidence !== null && <small>Confidence Tesseract: {(selectedBox.confidence * 100).toFixed(0)}%</small>}
          <label style={{ color: "#b91c1c" }}><input type="checkbox" checked={selectedBox.excluded} onChange={(e) => { setBoxes((old) => old.map((b) => b.key === selected ? { ...b, excluded: e.target.checked } : b)); setDirty(true); }} /> SFX/noise · jangan OCR atau ekspor</label>
          <button onClick={() => deleteBox(selectedBox.key)} style={{ ...button, background: "#dc2626" }}>Hapus box</button>
        </div> : <p style={{ color: "#64748b" }}>Pilih box pada gambar untuk mengatur pemilik dan ujaran. Box dapat digeser atau diubah ukurannya.</p>}
        <p style={{ margin: 0, color: "#64748b", fontSize: 12 }}>Deteksi hanya menandai area. Tidak ada OCR sebelum tombol “Jalankan OCR chapter”.</p>
        {job && <div style={{ padding: 8, background: "#f1f5f9", borderRadius: 5 }}>{job.status}: {job.message}<br />{job.processed_pages}/{job.total_pages} halaman · {job.processed_boxes} box</div>}
        {message && <div role="status" style={{ color: message.toLowerCase().includes("gagal") ? "#b91c1c" : "#166534" }}>{message}</div>}
        </> : <>
          <strong>Ringkasan satu chapter</strong>
          <div style={{ color: summarySaveState === "error" ? "#b91c1c" : "#64748b", fontSize: 12 }}>
            {summarySaveState === "loading" ? "Memuat ringkasan…" : summarySaveState === "saving" ? "Menyimpan…" : summarySaveState === "saved" ? "✓ Tersimpan" : "Belum tersimpan"}
          </div>
          <div style={{ position: "relative" }}>
            <textarea
              ref={summaryRef}
              value={summary}
              disabled={!summaryLoaded}
              onChange={(event) => { setSummary(event.target.value); updateMention(event.target.value, event.target.selectionStart); }}
              onKeyUp={(event) => updateMention(event.currentTarget.value, event.currentTarget.selectionStart)}
              onClick={(event) => updateMention(event.currentTarget.value, event.currentTarget.selectionStart)}
              onKeyDown={(event) => {
                if (!mentionOptions.length) { if (event.key === "Escape") setMention(null); return; }
                if (event.key === "ArrowDown") { event.preventDefault(); setMentionIndex((i) => (i + 1) % mentionOptions.length); }
                else if (event.key === "ArrowUp") { event.preventDefault(); setMentionIndex((i) => (i + mentionOptions.length - 1) % mentionOptions.length); }
                else if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); chooseMention(mentionOptions[mentionIndex]); }
                else if (event.key === "Escape") setMention(null);
              }}
              rows={10}
              placeholder="Tuliskan apa yang terjadi dalam chapter ini dan bagaimana percakapannya mengubah situasi…"
              style={{ width: "100%", boxSizing: "border-box", resize: "vertical", padding: 10, border: "1px solid #cbd5e1", borderRadius: 6, font: "inherit", lineHeight: 1.5 }}
            />
            {!!mentionOptions.length && mention && <div role="listbox" style={{ position: "absolute", left: 0, right: 0, top: "100%", zIndex: 30, background: "white", border: "1px solid #cbd5e1", borderRadius: 6, boxShadow: "0 8px 18px #0002", maxHeight: 180, overflowY: "auto" }}>
              {mentionOptions.map((name, index) => <button key={name} role="option" aria-selected={index === mentionIndex} onMouseDown={(event) => event.preventDefault()} onClick={() => chooseMention(name)} style={{ display: "block", width: "100%", textAlign: "left", padding: "8px 10px", border: 0, background: index === mentionIndex ? "#dbeafe" : "white", cursor: "pointer" }}>{name}</button>)}
            </div>}
          </div>
          {!identityNames.length && <small style={{ color: "#64748b" }}>Bank karakter judul belum memiliki nama. Tambahkan nama melalui bank karakter untuk menggunakan @.</small>}
          <button onClick={() => void draftSummary()} disabled={summaryDrafting || !draftReady || dirty} style={{ ...button, background: draftReady && !dirty ? "#2563eb" : "#94a3b8" }}>{summaryDrafting ? "Membuat draf satu chapter…" : "Buat draf AI chapter"}</button>
          <small style={{ color: "#64748b" }}>Draf memakai Ollama lokal · gemma4:e2b</small>
          {!draftReady && <small style={{ color: "#64748b" }}>Draf tersedia setelah box di semua halaman direview dan OCR selesai.</small>}
          {!!summaryPreview && <section style={{ border: "1px solid #93c5fd", background: "#eff6ff", borderRadius: 6, padding: 10, display: "grid", gap: 8 }}>
            <strong>Preview draf AI</strong>
            {!!missingVisualPages.length && <small style={{ color: "#92400e" }}>Konteks visual belum tersedia untuk halaman: {missingVisualPages.join(", ")}. Draf memakai sumber yang tersedia.</small>}
            <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.45, fontSize: 13 }}>{summaryPreview}</div>
            <div style={{ display: "flex", gap: 6 }}><button onClick={() => { setSummary(summaryPreview); setSummaryPreview(""); }} style={{ ...button, background: "#15803d" }}>Terapkan draf</button><button onClick={() => setSummaryPreview("")} style={{ ...button, background: "#64748b" }}>Tutup preview</button></div>
          </section>}
          {summaryError && <div role="alert" style={{ color: "#b91c1c", fontSize: 13 }}>{summaryError}</div>}
          <section style={{ borderTop: "1px solid #e2e8f0", paddingTop: 10, display: "grid", gap: 6 }}>
            <strong>Ekspor teks multi-chapter</strong>
            <button onClick={() => setExportSelection(exportSelection.length === chapters.length ? [] : chapters.map((item) => item.id))} style={{ ...button, background: "#64748b" }}>{exportSelection.length === chapters.length ? "Batal pilih semua" : "Pilih semua chapter"}</button>
            <div style={{ maxHeight: 130, overflow: "auto" }}>{chapters.map((item) => <label key={item.id} style={{ display: "block", fontSize: 12 }}><input type="checkbox" checked={exportSelection.includes(item.id)} onChange={(e) => setExportSelection((old) => e.target.checked ? [...old, item.id] : old.filter((id) => id !== item.id))} /> {item.title}</label>)}</div>
            <button onClick={() => void exportTxt()} disabled={exporting || !exportSelection.length} style={{ ...button, background: "#0f766e" }}>{exporting ? "Menyiapkan TXT…" : "Unduh TXT"}</button>
            {!!missingExportSummaries.length && <div style={{ border: "1px solid #fecaca", borderRadius: 6, padding: 8, fontSize: 12 }}><strong>Ringkasan belum tersedia:</strong>{missingExportSummaries.map((item) => <button key={item.id} onClick={() => void openChapterSummary(item.id)} style={{ display: "block", border: 0, background: "none", color: "#1d4ed8", textDecoration: "underline", cursor: "pointer", padding: "4px 0" }}>{item.title}</button>)}</div>}
          </section>
        </>}
      </aside>}
      {panelCollapsed && <button onClick={() => setPanelCollapsed(false)} style={{ ...button, position: "fixed", right: 18, bottom: 18, zIndex: 40, background: "#0f766e", boxShadow: "0 4px 14px #0003" }}>{activeTab === "summary" ? "Buka ringkasan chapter" : "Buka panel OCR"}</button>}
    </main>
    {showAddCharacter && <div role="dialog" aria-modal="true" style={{ position: "fixed", inset: 0, background: "#0008", display: "grid", placeItems: "center", zIndex: 50 }}><div style={{ background: "white", padding: 20, borderRadius: 8, width: 320, display: "grid", gap: 10 }}><h3 style={{ margin: 0 }}>Tambah karakter</h3><input autoFocus value={characterName} onChange={(e) => setCharacterName(e.target.value)} placeholder="Nama karakter" />{portrait && <img src={portrait} alt="Crop referensi karakter" style={{ width: 100, height: 100, objectFit: "cover" }} />}<div style={{ display: "flex", gap: 8 }}><button onClick={capturePortrait} disabled={!selectedBox} style={{ ...button, background: "#475569" }}>Gunakan crop box terpilih</button><button onClick={() => document.getElementById("portrait-file")?.click()} style={{ ...button, background: "#475569" }}>Pilih gambar</button><input id="portrait-file" hidden type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) { const reader = new FileReader(); reader.onload = () => setPortrait(String(reader.result)); reader.readAsDataURL(f); } }} /></div><div style={{ display: "flex", justifyContent: "end", gap: 8 }}><button onClick={() => setShowAddCharacter(false)}>Batal</button><button onClick={addCharacter} style={{ ...button, background: "#2563eb" }}>Simpan karakter</button></div></div></div>}
  </div>;
}
