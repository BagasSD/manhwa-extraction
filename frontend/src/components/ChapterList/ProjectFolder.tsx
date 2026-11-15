import React, { useEffect, useMemo, useState } from "react";
import type { ChapterSummary, CharacterIdentityData, KnownCharacter } from "../../types/context";
import { getCharacterIdentities, getKnownCharacters, mergeCharacters, renameCharacter, saveCharacterIdentities } from "../../services/api";
import { CharacterRosterModal } from "../CharacterPanel/CharacterRosterModal";

interface ProjectFolderProps {
  title: string;
  chapters: ChapterSummary[];
  children: React.ReactNode;
  onSelectScriptProject: (projectId: string, projectTitle: string) => void;
}

interface ProjectCharacter extends KnownCharacter {
  chapterIds: string[];
}

const projectIdForTitle = (title: string) => {
  const normalized = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const slug = normalized.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64) || "project";
  let hash = 2166136261;
  for (const character of normalized) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  return `${slug}-${(hash >>> 0).toString(36)}`;
};

export const ProjectFolder: React.FC<ProjectFolderProps> = ({ title, chapters, children, onSelectScriptProject }) => {
  const [expanded, setExpanded] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [rosters, setRosters] = useState<Record<string, KnownCharacter[]>>({});
  const [identityData, setIdentityData] = useState<CharacterIdentityData>({ identities: [], page_overrides: [] });
  const identities = identityData.identities;
  const [identitiesLoading, setIdentitiesLoading] = useState(false);
  const [identitiesReady, setIdentitiesReady] = useState(false);

  const refreshRosters = async () => {
    setRosterLoading(true);
    setRosterError(null);
    try {
      const entries = await Promise.all(
        chapters.map(async (chapter) => [chapter.id, await getKnownCharacters(chapter.id)] as const),
      );
      setRosters(Object.fromEntries(entries));
    } catch (err) {
      setRosterError((err as Error).message || "Could not load project characters.");
    } finally {
      setRosterLoading(false);
    }
  };

  useEffect(() => {
    if (expanded) void refreshRosters();
    // Keep this fetch tied to folder expansion and the current chapter membership.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, chapters.map((chapter) => chapter.id).join("|")]);

  useEffect(() => {
    if (!rosterOpen) return;
    setIdentitiesLoading(true);
    setIdentitiesReady(false);
    getCharacterIdentities(title).then((data) => { setIdentityData(data); setIdentitiesReady(true); }).catch((err) => setRosterError((err as Error).message)).finally(() => setIdentitiesLoading(false));
  }, [rosterOpen, title]);

  const projectCharacters = useMemo<ProjectCharacter[]>(() => {
    const byId = new Map<string, ProjectCharacter>();
    for (const chapter of chapters) {
      for (const character of rosters[chapter.id] || []) {
        const existing = byId.get(character.id);
        if (existing) {
          existing.name ||= character.name;
          existing.description ||= character.description;
          existing.occurrences += character.occurrences;
          existing.pages = [...existing.pages, ...character.pages];
          existing.first_seen_page = Math.min(existing.first_seen_page, character.first_seen_page);
          existing.chapterIds.push(chapter.id);
          if (!existing.representative_expression) existing.representative_expression = character.representative_expression;
          if (!existing.representative_emotion) existing.representative_emotion = character.representative_emotion;
          if (!existing.representative_action) existing.representative_action = character.representative_action;
        } else {
          byId.set(character.id, { ...character, pages: [...character.pages], chapterIds: [chapter.id] });
        }
      }
    }
    return [...byId.values()].sort((a, b) => a.first_seen_page - b.first_seen_page || a.id.localeCompare(b.id));
  }, [chapters, rosters]);

  const updateProjectCharacter = async (
    operation: "rename" | "merge",
    sourceId: string,
    targetId: string,
    name?: string,
    description?: string,
  ) => {
    const character = projectCharacters.find((item) => item.id === sourceId);
    const chapterIds = character?.chapterIds || [];
    await Promise.all(chapterIds.map((chapterId) =>
      operation === "rename"
        ? renameCharacter(chapterId, sourceId, targetId, name, description)
        : mergeCharacters(chapterId, sourceId, targetId, description),
    ));
    await refreshRosters();
  };

  const totalPages = chapters.reduce((sum, chapter) => sum + chapter.total_pages, 0);
  const completedPages = chapters.reduce((sum, chapter) => sum + chapter.completed_pages, 0);
  const characterChapterIds = Object.fromEntries(projectCharacters.map((character) => [character.id, character.chapterIds]));

  const handleSaveIdentities = async (next: CharacterIdentityData) => {
    setIdentityData(await saveCharacterIdentities(title, next));
  };

  return (
    <section style={{ border: "1px solid #cbd5e1", borderRadius: "10px", background: "#f1f5f9", overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", padding: "1rem 1.25rem" }}>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          style={{ flex: 1, display: "flex", alignItems: "center", gap: "0.75rem", border: 0, background: "none", textAlign: "left", cursor: "pointer", color: "#0f172a" }}
        >
          <span aria-hidden="true">📁</span>
          <span>
            <strong style={{ display: "block", fontSize: "1.05rem" }}>{title}</strong>
            <span style={{ color: "#64748b", fontSize: "0.85rem" }}>
              {chapters.length} chapters · {completedPages}/{totalPages} pages complete
            </span>
          </span>
        </button>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
          <button type="button" onClick={() => setExpanded(true)} style={{ padding: "0.5rem 0.75rem", border: "1px solid #2563eb", borderRadius: "6px", background: "#eff6ff", color: "#1d4ed8", fontWeight: 600, cursor: "pointer" }}>📖 Chapter Extraction</button>
          <button type="button" onClick={() => onSelectScriptProject(projectIdForTitle(title), title)} style={{ padding: "0.5rem 0.75rem", border: "1px solid #7c3aed", borderRadius: "6px", background: "#f5f3ff", color: "#6d28d9", fontWeight: 600, cursor: "pointer" }}>🎙 Script / TTS</button>
          <button type="button" onClick={() => { if (!expanded) setExpanded(true); setRosterOpen(true); }} style={{ padding: "0.5rem 0.75rem", border: "1px solid #cbd5e1", borderRadius: "6px", background: "#fff", color: "#334155", fontWeight: 600, cursor: "pointer" }}>Characters ({projectCharacters.length})</button>
        </div>
      </div>

      {expanded && (
        <div style={{ padding: "0 1rem 1rem", display: "grid", gap: "0.75rem" }}>
          {rosterError && <div role="alert" style={{ color: "#b91c1c" }}>{rosterError}</div>}
          {rosterLoading && <div style={{ color: "#64748b", fontSize: "0.85rem" }}>Loading project characters…</div>}
          {children}
        </div>
      )}

      {rosterOpen && (
        <CharacterRosterModal
          characters={projectCharacters}
          onClose={() => setRosterOpen(false)}
          onRename={(oldId, newId, name, description) => updateProjectCharacter("rename", oldId, newId, name, description)}
          onMerge={(sourceId, targetId, description) => updateProjectCharacter("merge", sourceId, targetId, undefined, description)}
          onSelectPage={() => undefined}
          enablePageNavigation={false}
          scopeLabel="project"
          identities={identities}
          identityData={identityData}
          identitiesLoading={identitiesLoading}
          identitiesReady={identitiesReady}
          onSaveIdentities={handleSaveIdentities}
          characterChapterIds={characterChapterIds}
        />
      )}
    </section>
  );
};
