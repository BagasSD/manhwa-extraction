# Plan Implementasi Script Segmentation &amp; Gemini TTS

## 0. Scope dan batasan sistem

### PENTING: Final Script dibuat secara manual di luar aplikasi

Aplikasi **TIDAK bertanggung jawab untuk membuat atau menulis script final**.

Workflow pembuatan script saat ini:

```
Manhwa / OCR Context
       ↓
   User menulis
   / menyusun script
       ↓
   GPT / editor eksternal
       ↓
    FINAL SCRIPT
       ↓
   Dimasukkan ke aplikasi
```

**FINAL SCRIPT dibuat secara manual di luar aplikasi.**

GPT dapat digunakan oleh user untuk membantu menulis script, tetapi proses tersebut **berada di luar scope aplikasi**.

Aplikasi hanya menerima **Final Script yang sudah selesai** sebagai input.

### Aplikasi bertanggung jawab atas:

```
Final Script
    ↓
Script Analysis
    ↓
Scene Detection
    ↓
Semantic Segmentation
    ↓
Mood / Pace / Energy Analysis
    ↓
TTS Instructions
    ↓
TTS Generation
    ↓
Audio Segments
    ↓
Export
```

### Aplikasi TIDAK bertanggung jawab atas:

- membuat cerita/naskah
- menulis ulang script
- memperbaiki gaya bahasa script
- mengubah fakta dalam script
- membuat script menggunakan GPT
- menentukan isi cerita
- melakukan creative writing

---

# 1. Input aplikasi

Input utama untuk fitur ini adalah:

```
FINAL SCRIPT
```

Contoh:

```
Raka akhirnya memasuki desa tersebut. Namun, ada sesuatu
yang terasa aneh. Tidak ada satu pun orang yang terlihat
di jalan. Awalnya Raka mengira semua penduduk sedang tidur.
Namun ketika ia melihat darah di jalan, ia mulai menyadari
bahwa ada sesuatu yang tidak beres.
```

Script tersebut dianggap sebagai **source of truth**.

Analyzer tidak boleh mengubah isi script.

---

# 2. Script Analyzer

Gunakan:

```
Gemini 3.8 Flash API
```

Tanggung jawab:

- mendeteksi scene
- menentukan batas segment
- menentukan mood
- menentukan pacing
- menentukan energy
- menentukan emphasis
- memberikan instruksi delivery untuk TTS
- memperkirakan durasi audio

Analyzer **tidak boleh melakukan rewriting**.

---

# 3. Semantic Segmentation

Segmentasi harus berdasarkan konteks, bukan sekadar jumlah karakter.

Target default:

```
Minimum: 5 detik
Ideal:   10–20 detik
Maximum: 30 detik
```

Nilai tersebut harus configurable.

Analyzer harus mempertimbangkan:

- perubahan scene
- perubahan mood
- perubahan topik
- perubahan pacing
- perubahan narration beat
- hubungan antar kalimat

Jangan memotong kalimat secara sembarangan.

Contoh yang buruk:

```
Segment 1:
Namun ketika ia melihat

Segment 2:
darah di jalan...
```

Contoh yang benar:

```
Segment 1:
Namun ketika ia melihat darah di jalan, ia mulai menyadari
bahwa ada sesuatu yang tidak beres.
```

---

# 4. Source Text Integrity

`text` pada setiap segment harus berasal langsung dari Final Script.

Analyzer **TIDAK BOLEH**:

- menambahkan kata
- menghapus kata
- mengganti kata
- memperbaiki grammar
- melakukan paraphrase
- mengubah nama karakter
- mengubah fakta

Contoh:

```
INPUT:

Raka akhirnya menemukan desa tersebut.

OUTPUT VALID:

Raka akhirnya menemukan desa tersebut.
```

Bukan:

```
Raka akhirnya menemukan sebuah desa misterius.
```

---

# 5. Output Analyzer

Gunakan Structured Output / JSON Schema.

Contoh:

```
{
  "overallStyle": {
    "tone": "relaxed storyteller",
    "pacing": "medium",
    "narratorStyle": "natural Indonesian narration"
  },
  "scenes": [
    {
      "id": "scene_001",
      "mood": "suspense",
      "description": "Raka discovers something unusual."
    }
  ],
  "segments": [
    {
      "id": "seg_001",
      "order": 1,
      "sceneId": "scene_001",
      "text": "Raka akhirnya memasuki desa tersebut.",
      "mood": "neutral",
      "pace": "normal",
      "energy": 0.45,
      "emphasis": [],
      "ttsInstruction": "Narrate naturally with a calm tone.",
      "estimatedDurationSec": 4.8
    }
  ]
}
```

---

# 6. Validation

Setelah Gemini menghasilkan JSON:

```
Gemini
  ↓
JSON Schema Validation
  ↓
Source Text Validation
  ↓
Accept / Reject
```

Aplikasi harus memastikan:

1. seluruh text segment berasal dari Final Script
2. tidak ada bagian Final Script yang hilang
3. tidak ada text tambahan
4. urutan text tetap sama
5. tidak ada overlapping segment
6. tidak ada segment kosong

Idealnya:

```
join(all segment.text)
        ==
original final script
```

Jika tidak sama, analysis dianggap gagal dan tidak boleh disimpan sebagai hasil final.

---

# 7. Database

Tambahkan entity:

```
Script
```

untuk menyimpan Final Script yang diberikan user.

Field utama:

```
id
chapterId
content
analysisStatus
analysisVersion
createdAt
updatedAt
```

Tambahkan:

```
ScriptScene
```

dan:

```
ScriptSegment
```

`ScriptSegment`:

```
id
scriptId
sceneId
order
text
mood
pace
energy
emphasis
ttsInstruction
estimatedDurationSec
analysisVersion
```

---

# 8. UI

UI harus memperjelas bahwa user memasukkan script yang sudah selesai.

Contoh:

```
┌──────────────────────────────────────┐
│ Final Script                         │
│                                      │
│ Paste your completed script here.   │
│                                      │
│ [                              ]     │
│ [                              ]     │
│                                      │
│ This script will not be rewritten.  │
│                                      │
│          [ Analyze Script ]          │
└──────────────────────────────────────┘
```

Jangan menyediakan fitur:

```
Generate Script
Rewrite Script
Improve Script
```

sebagai bagian dari workflow ini.

Fokus UI adalah:

```
Final Script
     ↓
Analyze
     ↓
Segments
```

---

# 9. TTS

Setelah segmentasi selesai:

```
Final Script
    ↓
ScriptSegment[]
    ↓
TTS Queue
    ↓
Gemini 3.8 Flash TTS
    ↓
Audio
```

TTS menggunakan:

```
segment.text
+
segment.ttsInstruction
```

`segment.text` adalah teks yang harus dibacakan.

`ttsInstruction` hanya mengatur cara penyampaian.

---

# 10. TTS Queue

Setiap segment mempunyai status:

```
pending
processing
completed
failed
retrying
```

Contoh:

```
001 ✓
002 ✓
003 ✓
004 processing
005 pending
006 pending
```

Rate limit harus ditangani oleh queue/rate limiter.

Jangan menggunakan hard-coded:

```
sleep(60000)
```

untuk setiap request.

Jika Gemini mengembalikan rate-limit error, worker harus menggunakan retry/backoff sesuai informasi quota/retry yang tersedia.

---

# 11. Audio

Setiap segment menghasilkan audio terpisah:

```
chapter-12/
├── audio/
│   ├── 001.wav
│   ├── 002.wav
│   ├── 003.wav
│   └── ...
└── segments.json
```

Metadata:

```
{
  "segmentId": "seg_003",
  "audioUrl": "audio/003.wav",
  "duration": 9.8,
  "voice": "selected-voice",
  "model": "gemini-3.8-flash-tts"
}
```

---

# 12. Regenerate Individual Segment

User harus dapat melakukan:

```
Segment 003
    ↓
[ Regenerate ]
```

tanpa mengulang TTS segment lainnya.

User juga dapat mengubah:

```
Mood
Pace
Energy
TTS Instruction
Voice
```

tetapi perubahan tersebut **tidak mengubah Final Script**.

---

# 13. Export

Output akhir:

```
chapter-12/
├── audio/
│   ├── 001.wav
│   ├── 002.wav
│   └── ...
├── segments.json
└── subtitles.srt
```

`segments.json` harus mempertahankan hubungan:

```
segment
    ├── original text
    ├── audio
    ├── duration
    ├── scene
    └── metadata
```

Hal ini nantinya dapat digunakan untuk workflow editing/CapCut.

---

# 14. Arsitektur

Struktur konseptual:

```
src/
├── ocr/
│
├── chapters/
│
├── scripts/
│   ├── script.service
│   │
│   ├── analyzer/
│   │   ├── script-analyzer.service
│   │   ├── script-analyzer.types
│   │   ├── script-analyzer.schema
│   │   ├── script-analyzer.validator
│   │   └── prompts/
│   │       └── segmentation.prompt
│   │
│   └── segments/
│       ├── segment.service
│       └── segment.repository
│
├── tts/
│   ├── tts.service
│   ├── tts.provider
│   ├── gemini/
│   │   ├── gemini-tts.provider
│   │   └── gemini-tts.client
│   ├── queue/
│   │   ├── tts.queue
│   │   └── tts.worker
│   └── storage/
│
└── exports/
    ├── audio-export.service
    └── subtitle-export.service
```

---

# 15. Implementation order

Implement secara bertahap:

```
Phase 1
Final Script storage
        ↓
Phase 2
Gemini Script Analyzer
        ↓
Phase 3
Structured JSON Schema
        ↓
Phase 4
Source Text Validation
        ↓
Phase 5
Script Segment database
        ↓
Phase 6
Segment UI
        ↓
Phase 7
Gemini TTS Provider
        ↓
Phase 8
TTS Queue
        ↓
Phase 9
Audio Storage
        ↓
Phase 10
Individual Segment Regeneration
        ↓
Phase 11
Export
```

## Definition of Done

Fitur dianggap selesai apabila workflow berikut dapat dilakukan:

```
USER WRITES FINAL SCRIPT OUTSIDE THE APPLICATION
                    ↓
             Paste Final Script
                    ↓
              Analyze Script
                    ↓
          Gemini 3.8 Flash analyzes
                    ↓
          Semantic Segmentation
                    ↓
       Mood / Pace / TTS Instruction
                    ↓
             User Reviews
                    ↓
           Generate TTS
                    ↓
        Gemini 3.8 Flash TTS
                    ↓
          Audio per Segment
                    ↓
          Export for Editing
```

**Batas terpenting:** aplikasi ini **tidak membuat Final Script**. Final Script selalu berasal dari proses manual/eksternal user. Gemini di dalam aplikasi hanya **menganalisis dan membagi Final Script menjadi segment untuk kebutuhan TTS**, kemudian Gemini TTS mengubah segment tersebut menjadi audio.