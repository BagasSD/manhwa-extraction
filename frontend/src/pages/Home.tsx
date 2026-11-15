import React, { useEffect, useState } from "react";
import type { ChapterSummary } from "../types/context";
import { createChapter, downloadChapterFromUrl, importShinigamiChapters, listChapters, type ShinigamiImportResult } from "../services/api";
import { ChapterList } from "../components/ChapterList/ChapterList";

interface HomeProps {
  onSelectChapter: (id: string) => void;
  onSelectScriptProject: (projectId: string, projectTitle: string) => void;
}

export const Home: React.FC<HomeProps> = ({ onSelectChapter, onSelectScriptProject }) => {
  const [chapters, setChapters] = useState<ChapterSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchChapters = async () => {
    setLoading(true);
    try {
      const data = await listChapters();
      setChapters(data);
    } catch (err) {
      console.error("Failed to load chapters:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchChapters();
  }, []);

  const handleCreateChapter = async (payload: { title: string; source_path: string }) => {
    const newChapter = await createChapter(payload);
    await fetchChapters();
    onSelectChapter(newChapter.id);
  };

  const handleDownloadChapter = async (payload: { url: string; title?: string; id?: string }) => {
    const newChapter = await downloadChapterFromUrl(payload);
    await fetchChapters();
    onSelectChapter(newChapter.id);
  };

  const handleImportShinigami = async (payload: { url: string; title: string }): Promise<ShinigamiImportResult> => {
    const result = await importShinigamiChapters(payload);
    await fetchChapters();
    return result;
  };

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "#f8fafc" }}>
      <ChapterList
        chapters={chapters}
        onSelectChapter={onSelectChapter}
        onSelectScriptProject={onSelectScriptProject}
        onCreateChapter={handleCreateChapter}
        onDownloadChapter={handleDownloadChapter}
        onImportShinigami={handleImportShinigami}
        onRefresh={fetchChapters}
        loading={loading}
      />
    </div>
  );
};

export default Home;
