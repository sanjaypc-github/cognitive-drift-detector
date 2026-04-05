import "dotenv/config";
import express from "express";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import path from "path";

const PORT = Number(process.env.PORT) || 3000;
const HMR_PORT = Number(process.env.HMR_PORT) || 24678;
const db = new Database("cognitive_drift.db");

// Initialize DB
db.exec(`
  CREATE TABLE IF NOT EXISTS analysis_results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    focus_score REAL,
    confidence_score REAL,
    clarity_score REAL,
    drift_level TEXT,
    suggestion TEXT,
    input_type TEXT,
    reference_concept TEXT
  )
`);

// Lightweight migration for older DB files.
try {
  const columns = db.prepare("PRAGMA table_info(analysis_results)").all() as Array<{ name?: string }>;
  const columnNames = new Set(columns.map(c => c.name).filter(Boolean) as string[]);
  if (!columnNames.has("reference_concept")) {
    db.exec("ALTER TABLE analysis_results ADD COLUMN reference_concept TEXT");
  }
} catch (e) {
  console.warn("DB migration check failed:", e);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "50mb" }));

  // API Routes
  app.post("/api/store", (req, res) => {
    try {
      const { focus_score, confidence_score, clarity_score, drift_level, suggestion, input_type, reference_concept } = req.body;
      
      const stmt = db.prepare(`
        INSERT INTO analysis_results (focus_score, confidence_score, clarity_score, drift_level, suggestion, input_type, reference_concept)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      
      stmt.run(focus_score, confidence_score, clarity_score, drift_level, suggestion, input_type, reference_concept ?? null);
      res.json({ success: true });
    } catch (error) {
      console.error("Store error:", error);
      res.status(500).json({ error: "Failed to store result" });
    }
  });

  app.get("/api/trends", (req, res) => {
    const rows = db
      .prepare(
        "SELECT id, timestamp, focus_score, confidence_score, clarity_score, drift_level, suggestion, input_type, reference_concept FROM analysis_results ORDER BY timestamp DESC LIMIT 50"
      )
      .all();
    res.json(rows);
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === "true" ? false : { port: HMR_PORT, clientPort: HMR_PORT },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(process.cwd(), "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(process.cwd(), "dist", "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch(err => {
  console.error("Failed to start server:", err);
});
