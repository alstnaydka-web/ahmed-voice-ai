
import express from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const upload = multer({
  dest: path.join(__dirname, "uploads"),
  limits: { fileSize: 25 * 1024 * 1024, files: 5 }
});
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api", rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: true, legacyHeaders: false }));

function apiKey() {
  if (!process.env.ELEVENLABS_API_KEY) {
    const e = new Error("أضف مفتاح ElevenLabs في ملف .env أولاً.");
    e.status = 400; throw e;
  }
  return process.env.ELEVENLABS_API_KEY;
}
async function upstreamError(res) {
  const raw = await res.text();
  let msg = raw;
  try { const j = JSON.parse(raw); msg = j.detail?.message || j.detail || j.message || raw; } catch {}
  throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
}

app.post("/api/clone", upload.array("audio", 5), async (req, res) => {
  const paths = (req.files || []).map(f => f.path);
  try {
    if (!req.body.consent) return res.status(400).json({ error: "يجب تأكيد امتلاك الصوت أو الحصول على إذن صاحبه." });
    if (!req.files?.length) return res.status(400).json({ error: "ارفع ملفاً صوتياً واحداً على الأقل." });
    const form = new FormData();
    form.append("name", (req.body.name || "Ahmed Voice").slice(0, 60));
    form.append("description", "Voice clone created with the speaker's permission.");
    form.append("labels", JSON.stringify({ language: "ar", accent: req.body.dialect || "Arabic" }));
    for (const f of req.files) {
      const bytes = await fs.promises.readFile(f.path);
      form.append("files", new Blob([bytes], { type: f.mimetype || "audio/mpeg" }), f.originalname);
    }
    const r = await fetch("https://api.elevenlabs.io/v1/voices/add", {
      method: "POST", headers: { "xi-api-key": apiKey() }, body: form
    });
    if (!r.ok) await upstreamError(r);
    const data = await r.json();
    res.json({ voice_id: data.voice_id, requires_verification: !!data.requires_verification });
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message || "تعذر إنشاء الصوت." });
  } finally {
    await Promise.all(paths.map(p => fs.promises.unlink(p).catch(() => {})));
  }
});

app.post("/api/speak", async (req, res) => {
  try {
    const { voice_id, text, speed = 1 } = req.body || {};
    if (!voice_id || !/^[\w-]{5,80}$/.test(voice_id)) return res.status(400).json({ error: "معرّف الصوت غير صحيح." });
    if (!text || !text.trim() || text.length > 5000) return res.status(400).json({ error: "اكتب نصاً من 1 إلى 5000 حرف." });
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice_id)}`, {
      method: "POST",
      headers: { "xi-api-key": apiKey(), "Content-Type": "application/json", "Accept": "audio/mpeg" },
      body: JSON.stringify({
        text: text.trim(),
        model_id: "eleven_multilingual_v2",
        voice_settings: { stability: 0.48, similarity_boost: 0.82, style: 0.25, use_speaker_boost: true, speed: Math.min(1.2, Math.max(0.7, Number(speed) || 1)) }
      })
    });
    if (!r.ok) await upstreamError(r);
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Content-Disposition", 'attachment; filename="ahmed-voice.mp3"');
    const buf = Buffer.from(await r.arrayBuffer());
    res.send(buf);
  } catch (e) {
    res.status(502).json({ error: e.message || "تعذر توليد الصوت." });
  }
});

app.get("/api/health", (_, res) => res.json({ ok: true, configured: !!process.env.ELEVENLABS_API_KEY }));
app.get("*", (_, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`AHMED VOICE AI running on http://localhost:${port}`));
