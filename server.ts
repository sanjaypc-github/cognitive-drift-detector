import "dotenv/config";
import express from "express";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import path from "path";

const PORT = 3000;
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
    input_type TEXT
  )
`);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "50mb" }));

  // API Routes
  app.post("/api/store", (req, res) => {
    try {
      const { focus_score, confidence_score, clarity_score, drift_level, suggestion, input_type } = req.body;
      
      const stmt = db.prepare(`
        INSERT INTO analysis_results (focus_score, confidence_score, clarity_score, drift_level, suggestion, input_type)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      
      stmt.run(focus_score, confidence_score, clarity_score, drift_level, suggestion, input_type);
      res.json({ success: true });
    } catch (error) {
      console.error("Store error:", error);
      res.status(500).json({ error: "Failed to store result" });
    }
  });

  app.get("/api/trends", (req, res) => {
    const rows = db.prepare("SELECT * FROM analysis_results ORDER BY timestamp DESC LIMIT 20").all();
    res.json(rows);
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
