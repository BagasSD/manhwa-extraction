import React, { useState } from "react";
import type { CharacterIdentity, CharacterIdentityData, KnownCharacter } from "../../types/context";

interface CharacterRosterModalProps {
  characters: KnownCharacter[];
  onClose: () => void;
  onRename: (oldId: string, newId: string, name?: string, description?: string) => Promise<void>;
  onMerge: (sourceId: string, targetId: string, description?: string) => Promise<void>;
  onSelectPage: (pageNum: number) => void;
  enablePageNavigation?: boolean;
  scopeLabel?: string;
  chapterId?: string;
  characterChapterIds?: Record<string, string[]>;
  identities?: CharacterIdentity[];
  identityData?: CharacterIdentityData;
  identitiesLoading?: boolean;
  identitiesReady?: boolean;
  onSaveIdentities?: (data: CharacterIdentityData) => Promise<void>;
}

export const CharacterRosterModal: React.FC<CharacterRosterModalProps> = ({
  characters,
  onClose,
  onRename,
  onMerge,
  onSelectPage,
  enablePageNavigation = true,
  scopeLabel = "chapter",
  chapterId,
  characterChapterIds = {},
  identities = [],
  identityData = { identities, page_overrides: [] },
  identitiesLoading = false,
  identitiesReady = true,
  onSaveIdentities,
}) => {
  const [activeTab, setActiveTab] = useState<"list" | "rename" | "merge" | "identity">("list");
  const [selectedCharacters, setSelectedCharacters] = useState<Set<string>>(new Set());
  const [identityName, setIdentityName] = useState("");
  const [selectedIdentityId, setSelectedIdentityId] = useState("");

  // Rename form state
  const [oldId, setOldId] = useState("");
  const [newId, setNewId] = useState("");
  const [nameOverride, setNameOverride] = useState("");
  const [descOverride, setDescOverride] = useState("");

  // Merge form state
  const [sourceId, setSourceId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [mergedDesc, setMergedDesc] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const startRename = (char: KnownCharacter) => {
    setOldId(char.id);
    setNewId(char.id);
    setNameOverride(char.name || "");
    setDescOverride(char.description || "");
    setActiveTab("rename");
    setError(null);
    setSuccessMsg(null);
  };

  const startMerge = (char: KnownCharacter) => {
    setSourceId(char.id);
    setTargetId("");
    setMergedDesc(char.description || "");
    setActiveTab("merge");
    setError(null);
    setSuccessMsg(null);
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oldId || !newId) return;
    try {
      setLoading(true);
      setError(null);
      await onRename(oldId, newId, nameOverride || undefined, descOverride || undefined);
      setSuccessMsg(`Character '${oldId}' successfully renamed to '${newId}' across ${scopeLabel}.`);
      setTimeout(() => {
        setActiveTab("list");
        setSuccessMsg(null);
      }, 1500);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleMergeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceId || !targetId) return;
    try {
      setLoading(true);
      setError(null);
      await onMerge(sourceId, targetId, mergedDesc || undefined);
      setSuccessMsg(`Merged '${sourceId}' into '${targetId}' across all pages.`);
      setTimeout(() => {
        setActiveTab("list");
        setSuccessMsg(null);
      }, 1500);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const saveIdentityGroups = async (next: CharacterIdentity[], page_overrides = identityData.page_overrides) => {
    if (!onSaveIdentities) return;
    setLoading(true);
    setError(null);
    try {
      await onSaveIdentities({ identities: next, page_overrides });
      setSuccessMsg("Character identity links saved. OCR IDs and page results were preserved.");
      setSelectedCharacters(new Set());
      setActiveTab("list");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const linkSelectedCharacters = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onSaveIdentities || selectedCharacters.size === 0) return;
    const existing = identities.find((item) => item.id === selectedIdentityId);
    const name = existing?.name || identityName.trim();
    if (!name) return;
    const identityId = existing?.id || `identity-${crypto.randomUUID()}`;
    const selectedMembers = characters
      .filter((character) => selectedCharacters.has(character.id))
      .flatMap((character) => (characterChapterIds[character.id] || (chapterId ? [chapterId] : [])).map((memberChapterId) => ({
        chapter_id: memberChapterId,
        character_id: character.id,
      })));
    const members = [...(existing?.members || [])];
    for (const member of selectedMembers) {
      if (!members.some((item) => item.chapter_id === member.chapter_id && item.character_id === member.character_id)) members.push(member);
    }
    const next = identities
      .filter((identity) => identity.id === identityId || !identity.members.every((member) => selectedMembers.some((selected) => selected.chapter_id === member.chapter_id && selected.character_id === member.character_id)))
      .map((identity) => ({
        ...identity,
        members: identity.members.filter((member) => !selectedMembers.some((selected) => selected.chapter_id === member.chapter_id && selected.character_id === member.character_id)),
      }))
      .filter((identity) => identity.id === identityId || identity.members.length > 0 || identityData.page_overrides.some((item) => item.identity_id === identity.id));
    const updated = { id: identityId, name, members };
    const others = next.filter((identity) => identity.id !== identityId);
    await saveIdentityGroups([...others, updated]);
  };

  const unlinkMember = (identity: CharacterIdentity, chapter_id: string, character_id: string) => {
    const next = identities
      .map((item) => item.id === identity.id ? { ...item, members: item.members.filter((member) => member.chapter_id !== chapter_id || member.character_id !== character_id) } : item)
      .filter((item) => item.members.length > 0 || identityData.page_overrides.some((override) => override.identity_id === item.id));
    void saveIdentityGroups(next);
  };

  const renameIdentity = (identity: CharacterIdentity) => {
    const name = window.prompt("Rename character identity", identity.name)?.trim();
    if (!name || name === identity.name) return;
    void saveIdentityGroups(identities.map((item) => item.id === identity.id ? { ...item, name } : item));
  };

  const clearPageOverride = (chapter_id: string, page_number: number, character_id: string) => {
    void saveIdentityGroups(identities, identityData.page_overrides.filter((item) => !(item.chapter_id === chapter_id && item.page_number === page_number && item.character_id === character_id)));
  };

  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: "rgba(0,0,0,0.6)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
      }}
    >
      <div
        style={{
          backgroundColor: "#fff",
          borderRadius: "8px",
          width: "650px",
          maxWidth: "90vw",
          maxHeight: "85vh",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 20px 25px -5px rgba(0,0,0,0.2)",
          overflow: "hidden",
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: "1rem 1.5rem",
            backgroundColor: "#1e293b",
            color: "#fff",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
            <h3 style={{ margin: 0, fontSize: "1.15rem" }}>Character Roster & Tracking</h3>
            <div style={{ display: "flex", gap: "0.25rem" }}>
              <button
                type="button"
                onClick={() => setActiveTab("list")}
                style={{
                  padding: "3px 8px",
                  fontSize: "0.8rem",
                  backgroundColor: activeTab === "list" ? "#3b82f6" : "#334155",
                  color: "#fff",
                  border: "none",
                  borderRadius: "4px",
                  cursor: "pointer",
                }}
              >
                Roster ({characters.length})
              </button>
              {onSaveIdentities && <button
                type="button"
                disabled={!identitiesReady || identitiesLoading}
                onClick={() => setActiveTab("identity")}
                style={{ padding: "3px 8px", fontSize: "0.8rem", backgroundColor: activeTab === "identity" ? "#3b82f6" : "#334155", color: "#fff", border: "none", borderRadius: "4px", cursor: "pointer" }}
              >
                Identities ({identities.length})
              </button>}
              <button
                type="button"
                onClick={() => setActiveTab("merge")}
                style={{
                  padding: "3px 8px",
                  fontSize: "0.8rem",
                  backgroundColor: activeTab === "merge" ? "#3b82f6" : "#334155",
                  color: "#fff",
                  border: "none",
                  borderRadius: "4px",
                  cursor: "pointer",
                }}
              >
                Rewrite IDs
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              color: "#cbd5e1",
              fontSize: "1.2rem",
              cursor: "pointer",
            }}
          >
            ✕
          </button>
        </div>

        {/* Feedback Alerts */}
        {error && (
          <div style={{ padding: "0.75rem 1.5rem", backgroundColor: "#fee2e2", color: "#991b1b", fontSize: "0.85rem" }}>
            {error}
          </div>
        )}
        {successMsg && (
          <div style={{ padding: "0.75rem 1.5rem", backgroundColor: "#dcfce7", color: "#166534", fontSize: "0.85rem" }}>
            ✓ {successMsg}
          </div>
        )}

        {/* Modal Body */}
        <div style={{ flex: 1, overflowY: "auto", padding: "1.5rem" }}>
          {activeTab === "list" && (
            <div>
              {onSaveIdentities && <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", marginBottom: "1rem", flexWrap: "wrap" }}>
                <button type="button" disabled={selectedCharacters.size === 0 || identitiesLoading || !identitiesReady} onClick={() => { setActiveTab("identity"); setIdentityName(""); setSelectedIdentityId(""); }} style={{ padding: "0.55rem 0.8rem", border: 0, borderRadius: 5, background: selectedCharacters.size && !identitiesLoading && identitiesReady ? "#7c3aed" : "#cbd5e1", color: "white", fontWeight: 600, cursor: selectedCharacters.size && !identitiesLoading && identitiesReady ? "pointer" : "not-allowed" }}>
                  Link selected to identity ({selectedCharacters.size})
                </button>
                <span style={{ color: "#64748b", fontSize: "0.8rem" }}>{identitiesLoading ? "Loading project identity links…" : !identitiesReady ? "Could not load identity links. Close and reopen this roster to retry." : "Linking keeps OCR IDs, expressions, and page records unchanged."}</span>
              </div>}
              {characters.length === 0 ? (
                <div style={{ textAlign: "center", color: "#64748b", padding: "2rem 0" }}>
                  No characters recorded in this chapter yet.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                  {characters.map((char) => (
                    <div
                      key={`${char.id}-${(characterChapterIds[char.id] || [chapterId || ""])[0]}`}
                      style={{
                        border: "1px solid #e2e8f0",
                        borderRadius: "6px",
                        padding: "0.75rem 1rem",
                        backgroundColor: "#f8fafc",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      {onSaveIdentities && <input aria-label={`Select ${char.id} for identity link`} type="checkbox" checked={selectedCharacters.has(char.id)} onChange={(event) => setSelectedCharacters((previous) => { const next = new Set(previous); if (event.target.checked) next.add(char.id); else next.delete(char.id); return next; })} />}
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                          <span
                            style={{
                              backgroundColor: "#0284c7",
                              color: "#fff",
                              fontWeight: 700,
                              fontSize: "0.85rem",
                              padding: "2px 6px",
                              borderRadius: "4px",
                            }}
                          >
                            {char.id}
                          </span>
                          {char.name && (
                            <span style={{ fontWeight: 600, fontSize: "0.95rem", color: "#0f172a" }}>
                              {char.name}
                            </span>
                          )}
                          <span style={{ fontSize: "0.8rem", color: "#64748b" }}>
                            ({char.occurrences} {char.occurrences === 1 ? "page" : "pages"})
                          </span>
                        </div>

                        <div style={{ fontSize: "0.85rem", color: "#334155", marginTop: "0.3rem" }}>
                          {char.description || <span style={{ color: "#94a3b8" }}>No description</span>}
                        </div>
                        {(char.representative_expression || char.representative_emotion || char.representative_action) && <div style={{ fontSize: "0.75rem", color: "#64748b", marginTop: "0.25rem" }}>{[char.representative_expression, char.representative_emotion, char.representative_action].filter(Boolean).join(" · ")}</div>}
                        {!enablePageNavigation && characterChapterIds[char.id]?.length && <div style={{ fontSize: "0.7rem", color: "#64748b", marginTop: "0.25rem" }}>Chapters: {characterChapterIds[char.id].join(", ")}</div>}

                        {enablePageNavigation && <div style={{ fontSize: "0.75rem", color: "#64748b", marginTop: "0.3rem" }}>
                          Appears on:{" "}
                          {char.pages.slice(0, 10).map((p) => (
                            <button
                              key={`jump-${p}`}
                              type="button"
                              onClick={() => {
                                onSelectPage(p);
                                onClose();
                              }}
                              style={{
                                background: "none",
                                border: "none",
                                color: "#2563eb",
                                textDecoration: "underline",
                                cursor: "pointer",
                                padding: "0 3px",
                                fontSize: "0.75rem",
                              }}
                            >
                              p{p}
                            </button>
                          ))}
                          {char.pages.length > 10 && ` +${char.pages.length - 10} more`}
                        </div>}
                      </div>

                      <div style={{ display: "flex", gap: "0.4rem" }}>
                        <button
                          type="button"
                          onClick={() => startRename(char)}
                          style={{
                            padding: "4px 8px",
                            fontSize: "0.8rem",
                            backgroundColor: "#e2e8f0",
                            border: "none",
                            borderRadius: "4px",
                            cursor: "pointer",
                            fontWeight: 500,
                          }}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => startMerge(char)}
                          style={{
                            padding: "4px 8px",
                            fontSize: "0.8rem",
                            backgroundColor: "#e2e8f0",
                            border: "none",
                            borderRadius: "4px",
                            cursor: "pointer",
                            fontWeight: 500,
                          }}
                        >
                          Rewrite IDs
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "identity" && (
            <div style={{ display: "grid", gap: "1.25rem" }}>
              {identitiesLoading && <p style={{ color: "#64748b" }}>Loading project identities…</p>}
              {!identitiesReady && !identitiesLoading && <p role="alert" style={{ color: "#b91c1c" }}>Could not load project identities. Close and reopen this roster to retry.</p>}
              {selectedCharacters.size > 0 && identitiesReady && !identitiesLoading && <form onSubmit={linkSelectedCharacters} style={{ display: "grid", gap: "0.7rem", padding: "1rem", background: "#f5f3ff", border: "1px solid #ddd6fe", borderRadius: 8 }}>
                <strong>Link {selectedCharacters.size} OCR ID(s) to a named identity</strong>
                <p style={{ margin: 0, color: "#64748b", fontSize: "0.85rem" }}>The selected IDs remain visible as recorded by OCR. This only adds an identity relationship.</p>
                {identities.length > 0 && <label style={{ display: "grid", gap: 4, fontSize: "0.85rem" }}>Existing identity
                  <select value={selectedIdentityId} onChange={(event) => setSelectedIdentityId(event.target.value)} style={{ padding: "0.55rem", border: "1px solid #cbd5e1", borderRadius: 5 }}><option value="">Create a new identity</option>{identities.map((identity) => <option key={identity.id} value={identity.id}>{identity.name}</option>)}</select>
                </label>}
                {!selectedIdentityId && <label style={{ display: "grid", gap: 4, fontSize: "0.85rem" }}>Identity name<input required value={identityName} onChange={(event) => setIdentityName(event.target.value)} placeholder="e.g. Juna" style={{ padding: "0.55rem", border: "1px solid #cbd5e1", borderRadius: 5 }} /></label>}
                <div><button disabled={loading} type="submit" style={{ padding: "0.55rem 0.9rem", border: 0, borderRadius: 5, background: "#7c3aed", color: "white", fontWeight: 600 }}>{loading ? "Saving…" : "Save identity link"}</button></div>
              </form>}
              <div>
                <h4 style={{ margin: "0 0 0.7rem" }}>Project identities</h4>
                {identities.length === 0 ? <p style={{ color: "#64748b" }}>No identity links yet. Select OCR IDs from the roster to group them.</p> : identities.map((identity) => <section key={identity.id} style={{ border: "1px solid #e2e8f0", borderRadius: 7, padding: "0.8rem", marginBottom: "0.7rem" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}><strong>{identity.name}</strong><button type="button" disabled={!identitiesReady || loading} onClick={() => renameIdentity(identity)} style={{ border: "1px solid #cbd5e1", background: "#fff", borderRadius: 4, padding: "0.2rem 0.5rem", cursor: "pointer", fontSize: "0.75rem" }}>Rename identity</button></div>
                  <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", marginTop: "0.5rem" }}>{identity.members.map((member) => <span key={`${member.chapter_id}:${member.character_id}`} style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "#ede9fe", color: "#5b21b6", borderRadius: 999, padding: "0.25rem 0.55rem", fontSize: "0.8rem" }}>{member.character_id} · {member.chapter_id}<button type="button" disabled={!identitiesReady || loading} aria-label={`Unlink ${member.character_id} from ${identity.name}`} onClick={() => unlinkMember(identity, member.chapter_id, member.character_id)} style={{ border: 0, background: "none", color: "#5b21b6", cursor: "pointer", fontWeight: 700 }}>×</button></span>)}</div>
                  <div style={{ display: "grid", gap: 5, marginTop: 8 }}>{identityData.page_overrides.filter((item) => item.identity_id === identity.id).map((item) => <div key={`${item.chapter_id}:${item.page_number}:${item.character_id}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, color: "#475569", fontSize: "0.8rem", background: "#f8fafc", padding: "0.3rem 0.5rem", borderRadius: 5 }}><span>Page exception · {item.character_id} · {item.chapter_id} · p{item.page_number}</span><button type="button" disabled={loading} onClick={() => clearPageOverride(item.chapter_id, item.page_number, item.character_id)} style={{ border: "1px solid #cbd5e1", background: "white", borderRadius: 4, cursor: "pointer" }}>Use chapter default</button></div>)}</div>
                </section>)}
                {identityData.page_overrides.some((item) => item.identity_id === null) && <section style={{ border: "1px solid #e2e8f0", borderRadius: 7, padding: "0.8rem", marginTop: "0.7rem" }}><strong>Pages with no identity</strong>{identityData.page_overrides.filter((item) => item.identity_id === null).map((item) => <div key={`${item.chapter_id}:${item.page_number}:${item.character_id}`} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 6, color: "#475569", fontSize: "0.8rem" }}><span>{item.character_id} · {item.chapter_id} · p{item.page_number}</span><button type="button" disabled={loading} onClick={() => clearPageOverride(item.chapter_id, item.page_number, item.character_id)} style={{ border: "1px solid #cbd5e1", background: "white", borderRadius: 4, cursor: "pointer" }}>Use chapter default</button></div>)}</section>}
              </div>
            </div>
          )}

          {/* Tab: Rename Character */}
          {activeTab === "rename" && (
            <form onSubmit={handleRenameSubmit} style={{ display: "grid", gap: "1rem" }}>
              <h4>Rename Character Across {scopeLabel}</h4>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, marginBottom: "0.25rem" }}>
                  Current ID
                </label>
                <input
                  type="text"
                  disabled
                  value={oldId}
                  style={{ width: "100%", padding: "0.5rem", borderRadius: "4px", border: "1px solid #cbd5e1", backgroundColor: "#f1f5f9" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, marginBottom: "0.25rem" }}>
                  New ID
                </label>
                <input
                  type="text"
                  required
                  value={newId}
                  onChange={(e) => setNewId(e.target.value)}
                  placeholder="e.g. c1 or jinwoo"
                  style={{ width: "100%", padding: "0.5rem", borderRadius: "4px", border: "1px solid #cbd5e1", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, marginBottom: "0.25rem" }}>
                  Canonical Name (Optional)
                </label>
                <input
                  type="text"
                  value={nameOverride}
                  onChange={(e) => setNameOverride(e.target.value)}
                  placeholder="e.g. Sung Jin-Woo"
                  style={{ width: "100%", padding: "0.5rem", borderRadius: "4px", border: "1px solid #cbd5e1", boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, marginBottom: "0.25rem" }}>
                  Description (Optional)
                </label>
                <input
                  type="text"
                  value={descOverride}
                  onChange={(e) => setDescOverride(e.target.value)}
                  placeholder="e.g. black-haired protagonist"
                  style={{ width: "100%", padding: "0.5rem", borderRadius: "4px", border: "1px solid #cbd5e1", boxSizing: "border-box" }}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
                <button
                  type="button"
                  onClick={() => setActiveTab("list")}
                  style={{ padding: "0.5rem 1rem", border: "1px solid #cbd5e1", borderRadius: "4px", background: "#fff", cursor: "pointer" }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  style={{ padding: "0.5rem 1.25rem", backgroundColor: "#2563eb", color: "#fff", border: "none", borderRadius: "4px", fontWeight: 600, cursor: "pointer" }}
                >
                  {loading ? "Renaming..." : "Apply Rename"}
                </button>
              </div>
            </form>
          )}

          {/* Tab: Merge Characters */}
          {activeTab === "merge" && (
            <form onSubmit={handleMergeSubmit} style={{ display: "grid", gap: "1rem" }}>
              <h4>Rewrite Character IDs Across {scopeLabel}</h4>
              <p style={{ fontSize: "0.85rem", color: "#64748b", margin: 0 }}>
                This changes saved OCR IDs and references. To keep both OCR variants, use the Identities tab instead.
              </p>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, marginBottom: "0.25rem" }}>
                  Source ID (to be merged away)
                </label>
                <select
                  value={sourceId}
                  onChange={(e) => setSourceId(e.target.value)}
                  required
                  style={{ width: "100%", padding: "0.5rem", borderRadius: "4px", border: "1px solid #cbd5e1" }}
                >
                  <option value="">-- Select Source Character --</option>
                  {characters.map((c) => (
                    <option key={`src-${c.id}`} value={c.id}>
                      {c.id} {c.description ? `(${c.description})` : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, marginBottom: "0.25rem" }}>
                  Target ID (to keep)
                </label>
                <select
                  value={targetId}
                  onChange={(e) => setTargetId(e.target.value)}
                  required
                  style={{ width: "100%", padding: "0.5rem", borderRadius: "4px", border: "1px solid #cbd5e1" }}
                >
                  <option value="">-- Select Target Character --</option>
                  {characters
                    .filter((c) => c.id !== sourceId)
                    .map((c) => (
                      <option key={`tgt-${c.id}`} value={c.id}>
                        {c.id} {c.description ? `(${c.description})` : ""}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, marginBottom: "0.25rem" }}>
                  Merged Description (Optional)
                </label>
                <input
                  type="text"
                  value={mergedDesc}
                  onChange={(e) => setMergedDesc(e.target.value)}
                  placeholder="Unified visual description"
                  style={{ width: "100%", padding: "0.5rem", borderRadius: "4px", border: "1px solid #cbd5e1", boxSizing: "border-box" }}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
                <button
                  type="button"
                  onClick={() => setActiveTab("list")}
                  style={{ padding: "0.5rem 1rem", border: "1px solid #cbd5e1", borderRadius: "4px", background: "#fff", cursor: "pointer" }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading || !sourceId || !targetId}
                  style={{
                    padding: "0.5rem 1.25rem",
                    backgroundColor: "#dc2626",
                    color: "#fff",
                    border: "none",
                    borderRadius: "4px",
                    fontWeight: 600,
                    cursor: loading ? "not-allowed" : "pointer",
                  }}
                >
                  {loading ? "Merging..." : "Merge Characters"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
