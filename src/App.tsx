import React, { useState, useEffect, useRef } from "react";
import { 
  Mic, 
  Square, 
  Send, 
  TrendingUp, 
  Brain, 
  Activity, 
  Volume2, 
  RefreshCw, 
  History,
  AlertCircle,
  CheckCircle2,
  ChevronRight
} from "lucide-react";
import { 
  LineChart, 
  Line, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  AreaChart,
  Area
} from "recharts";
import { motion, AnimatePresence } from "motion/react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { AnalysisResult, BehavioralMetrics, TrendData } from "./types";
import { GoogleGenAI, Modality } from "@google/genai";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const normalizeIanaMimeType = (mimeType: string | null | undefined) => {
  const raw = (mimeType || "").trim();
  if (!raw) return "";
  // MediaRecorder may produce values like "audio/webm;codecs=opus" which are
  // not valid IANA MIME types for API requests.
  return raw.split(";")[0]?.trim().toLowerCase() || "";
};

const isQuotaOrRateLimitError = (err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const m = msg.toLowerCase();
  return (
    m.includes("resource_exhausted") ||
    m.includes("exceeded your current quota") ||
    m.includes("rate limit") ||
    m.includes("\"code\":429") ||
    m.includes(" 429")
  );
};

const pickRecordingMimeType = () => {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }

  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/ogg",
  ];

  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate)) return candidate;
  }
  return "";
};

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read audio blob"));
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Unexpected FileReader result"));
        return;
      }
      const parts = result.split(",");
      resolve(parts[1] || "");
    };
    reader.readAsDataURL(blob);
  });

const encodeWav16BitPcm = (samples: Float32Array, sampleRate: number) => {
  const numChannels = 1;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
};

const transcodeToWavBase64IfPossible = async (inputBlob: Blob) => {
  // If we already have wav, just base64 it.
  if (normalizeIanaMimeType(inputBlob.type) === "audio/wav") {
    const data = await blobToBase64(inputBlob);
    return { mimeType: "audio/wav", data };
  }

  try {
    const arrayBuffer = await inputBlob.arrayBuffer();
    const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
    try {
      const decoded = await audioContext.decodeAudioData(arrayBuffer.slice(0));
      const targetSampleRate = 16000;
      const length = Math.max(1, Math.ceil(decoded.duration * targetSampleRate));
      const offline = new OfflineAudioContext(1, length, targetSampleRate);
      const source = offline.createBufferSource();
      source.buffer = decoded;
      source.connect(offline.destination);
      source.start(0);
      const rendered = await offline.startRendering();
      const channel = rendered.getChannelData(0);
      const wavBlob = encodeWav16BitPcm(channel, targetSampleRate);
      const data = await blobToBase64(wavBlob);
      if (!data) throw new Error("WAV base64 is empty");
      return { mimeType: "audio/wav", data };
    } finally {
      // Best-effort close; older browsers may not support it.
      try {
        await audioContext.close();
      } catch {
        // ignore
      }
    }
  } catch (e) {
    console.warn("WAV transcode failed; falling back to original audio", e);
    const data = await blobToBase64(inputBlob);
    return { mimeType: normalizeIanaMimeType(inputBlob.type) || "audio/webm", data };
  }
};

const ScoreCard = ({ title, score, icon: Icon, color }: { title: string, score: number, icon: any, color: string }) => (
  <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col gap-4">
    <div className="flex items-center justify-between">
      <div className={cn("p-2 rounded-lg", color)}>
        <Icon className="w-5 h-5 text-white" />
      </div>
      <span className="text-2xl font-bold text-slate-900">{score}%</span>
    </div>
    <div className="flex flex-col gap-1">
      <h3 className="text-sm font-medium text-slate-500 uppercase tracking-wider">{title}</h3>
      <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
        <motion.div 
          initial={{ width: 0 }}
          animate={{ width: `${score}%` }}
          className={cn("h-full", color.replace('bg-', 'bg-'))}
        />
      </div>
    </div>
  </div>
);

export default function App() {
  const [inputType, setInputType] = useState<"text" | "voice">("text");
  const [text, setText] = useState("");
  const [referenceConcept, setReferenceConcept] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [trends, setTrends] = useState<TrendData[]>([]);
  const [audioBase64, setAudioBase64] = useState<string | null>(null);
  const [audioMimeType, setAudioMimeType] = useState<string>("audio/webm");
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  
  // Behavioral tracking
  const [behavioral, setBehavioral] = useState<BehavioralMetrics>({
    typingSpeed: 0,
    pauseDuration: 0,
    backspaceCount: 0,
    hesitationCount: 0,
    speechPauses: 0
  });
  
  const typingStartTime = useRef<number | null>(null);
  const lastKeyTime = useRef<number>(Date.now());
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const audioChunks = useRef<Blob[]>([]);
  const speechRecognition = useRef<any | null>(null);

  useEffect(() => {
    fetchTrends();
  }, []);

  useEffect(() => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    setSpeechSupported(Boolean(SR));
  }, []);

  const fetchTrends = async () => {
    try {
      const res = await fetch("/api/trends");
      const data = await res.json();
      setTrends(data.reverse());
    } catch (err) {
      console.error("Failed to fetch trends", err);
    }
  };

  const getWordTokens = (value: string) => (value.toLowerCase().match(/\b(\w+)\b/g) || []).filter(Boolean);

  const lexicalSimilarity = (aText: string, bText: string) => {
    const setA = new Set(getWordTokens(aText));
    const setB = new Set(getWordTokens(bText));
    if (setA.size === 0 || setB.size === 0) return 0;

    let intersection = 0;
    for (const token of setA) {
      if (setB.has(token)) intersection++;
    }
    const union = setA.size + setB.size - intersection;
    return union > 0 ? intersection / union : 0;
  };

  const getEmbedding = async (ai: GoogleGenAI, content: string): Promise<number[] | null> => {
    const models = ["text-embedding-004", "gemini-embedding-001"];
    for (const model of models) {
      try {
        const resp = await ai.models.embedContent({ model, contents: content });
        const vector = resp.embeddings?.[0]?.values;
        if (vector && vector.length > 0) return vector;
      } catch (error) {
        if (isQuotaOrRateLimitError(error)) {
          // Don't attempt additional models when quota is exceeded.
          return null;
        }
        console.warn(`Embedding with ${model} failed`, error);
      }
    }
    return null;
  };

  const calculateMetrics = async (ai: GoogleGenAI, explanation: string, reference: string, behavioral: BehavioralMetrics) => {
    const tokens = getWordTokens(explanation);
    const Nw = tokens.length;

    if (Nw === 0) {
      throw new Error("Input is empty. Please provide a more detailed explanation.");
    }

    // 1) Hesitation Ratio (H = Nh / Nw)
    const hesitationSingle = new Set(["maybe", "probably"]);
    const hesitationPhrases: Array<readonly string[]> = [
      ["i", "think"],
      ["not", "sure"],
      ["i", "guess"],
    ];

    let Nh = 0;
    for (let i = 0; i < tokens.length; i++) {
      const w = tokens[i];
      if (hesitationSingle.has(w)) Nh++;
      for (const phrase of hesitationPhrases) {
        let matches = true;
        for (let j = 0; j < phrase.length; j++) {
          if (tokens[i + j] !== phrase[j]) {
            matches = false;
            break;
          }
        }
        if (matches) Nh++;
      }
    }
    const H = Math.max(0, Math.min(1, Nh / Nw));

    // 2) Vocabulary Diversity (D = Nu / Nw)
    const Nu = new Set(tokens).size;
    const D = Math.max(0, Math.min(1, Nu / Nw));

    // 3) Repetition Ratio (R = Nr / Nw)
    const counts: Record<string, number> = {};
    for (const t of tokens) counts[t] = (counts[t] || 0) + 1;
    const Nr = tokens.filter(t => (counts[t] || 0) > 1).length;
    const R = Math.max(0, Math.min(1, Nr / Nw));

    // 4) Concept Clarity Score (cosine similarity between embeddings)
    let similarity = 0;
    try {
      const [vecA, vecB] = await Promise.all([
        getEmbedding(ai, explanation),
        getEmbedding(ai, reference),
      ]);

      if (vecA && vecB && vecA.length === vecB.length && vecA.length > 0) {
        const dot = vecA.reduce((sum, a, idx) => sum + a * (vecB[idx] ?? 0), 0);
        const magA = Math.sqrt(vecA.reduce((sum, a) => sum + a * a, 0));
        const magB = Math.sqrt(vecB.reduce((sum, b) => sum + b * b, 0));
        if (magA > 0 && magB > 0) {
          similarity = dot / (magA * magB);
        } else {
          similarity = lexicalSimilarity(explanation, reference);
        }
      } else {
        similarity = lexicalSimilarity(explanation, reference);
      }
    } catch (e) {
      console.error("Embedding error:", e);
      similarity = lexicalSimilarity(explanation, reference);
    }
    similarity = Math.max(0, Math.min(1, similarity));

    // 5) Confidence = 100 * (1 - H)
    const confidenceScore = 100 * (1 - H);

    // 6) Focus = 100 * (1 - (R + P) / 2)
    // P is a pause ratio in [0,1]. We estimate expected time as ~2 words/second.
    const expectedSeconds = Math.max(1, Nw / 2);
    const pauseSeconds = Math.max(0, behavioral.pauseDuration);
    const P = Math.max(0, Math.min(1, pauseSeconds / (pauseSeconds + expectedSeconds)));
    const focusScore = 100 * (1 - (R + P) / 2);

    // 7) Cognitive Drift Index = αH + βR + γ(1 - similarity)
    const alpha = 0.4;
    const beta = 0.3;
    const gamma = 0.3;
    const driftIndex = alpha * H + beta * R + gamma * (1 - similarity);

    // 8) Drift Classification
    let driftLevel: "Low" | "Medium" | "High";
    if (driftIndex < 0.3) driftLevel = "Low";
    else if (driftIndex <= 0.6) driftLevel = "Medium";
    else driftLevel = "High";

    // Concept Clarity score as a % for UI
    const clarityScore = similarity * 100;

    return {
      focus_score: Math.max(0, Math.min(100, Math.round(focusScore))),
      confidence_score: Math.max(0, Math.min(100, Math.round(confidenceScore))),
      clarity_score: Math.max(0, Math.min(100, Math.round(clarityScore))),
      drift_level: driftLevel,
      drift_index: driftIndex,
      diversity: D,
    };
  };

  const handleAnalyze = async () => {
    if (!referenceConcept.trim()) {
      setError("Please enter a reference concept.");
      return;
    }

    const apiKey = import.meta.env.VITE_GEMINI_API_KEY as string | undefined;
    if (!apiKey) {
      setError("Missing Gemini API key. Set GEMINI_API_KEY in .env and restart dev server.");
      return;
    }
    const ai = new GoogleGenAI({ apiKey });

    let currentText = text;
    // If SpeechRecognition is available, voice input will already populate `text` in real time.
    // Only fall back to Gemini audio transcription when we have no transcript text.
    const needsVoiceTranscription = inputType === "voice" && !currentText.trim();

    if (needsVoiceTranscription && (audioBlob || audioBase64)) {
      try {
        const transcriptionPrompt = "Transcribe this audio exactly as spoken, including filler words like um/uh/ah. Output only transcript text.";

        const audioPayload = audioBlob
          ? await transcodeToWavBase64IfPossible(audioBlob)
          : { mimeType: normalizeIanaMimeType(audioMimeType) || "audio/webm", data: audioBase64 || "" };

        if (!audioPayload.data) {
          throw new Error("No audio data available");
        }

        const transcriptionModels = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-3-flash-preview"];

        let lastErr: unknown = null;
        let lastMeta: string | null = null;

        for (const model of transcriptionModels) {
          try {
            const resp = await ai.models.generateContent({
              model,
              contents: [
                {
                  role: "user",
                  parts: [
                    { text: transcriptionPrompt },
                    { inlineData: { mimeType: audioPayload.mimeType, data: audioPayload.data } },
                  ],
                },
              ],
              config: {
                responseModalities: [Modality.TEXT],
                temperature: 0,
              },
            });

            const transcript = resp.text?.trim() || "";
            if (transcript) {
              currentText = transcript;
              lastMeta = null;
              break;
            }

            const candidateCount = resp.candidates?.length ?? 0;
            const blocked = resp.promptFeedback?.blockReason || "";
            lastMeta = `model=${model}, candidates=${candidateCount}${blocked ? `, blocked=${blocked}` : ""}`;
          } catch (innerErr) {
            lastErr = innerErr;
            console.warn(`Transcription with ${model} failed`, innerErr);

            if (isQuotaOrRateLimitError(innerErr)) {
              // Quota errors won't be fixed by trying other models.
              break;
            }
          }
        }

        if (!currentText) {
          const errMsg = lastErr instanceof Error ? lastErr.message : "";
          const metaMsg = lastMeta ? ` (${lastMeta})` : "";
          throw new Error(errMsg ? `${errMsg}${metaMsg}` : `Empty transcription result${metaMsg}`);
        }
      } catch (e) {
        console.error("Transcription error:", e);

        const details = e instanceof Error ? e.message : "";
        if (isQuotaOrRateLimitError(e)) {
          setError(
            "Gemini API quota/rate-limit exceeded (429). Voice transcription needs available quota. Check your plan/billing or wait for the limit to reset, then try again."
          );
        } else {
          setError(
            details
              ? `Voice transcription failed (${details}). Try a clear 3–10s recording or switch to text input.`
              : "Voice transcription failed. Try a clear 3–10s recording or switch to text input."
          );
        }
        return;
      }
    }

    if (!currentText.trim()) {
      setError("Please provide some text or a voice recording to analyze.");
      return;
    }

    setIsAnalyzing(true);
    setError(null);
    setResult(null);

    try {
      const metrics = await calculateMetrics(ai, currentText, referenceConcept, behavioral);

      // Optional: overall cognitive score (not persisted in types/db)
      const cognitiveScore = (metrics.focus_score + metrics.confidence_score + metrics.clarity_score) / 3;

      let suggestion = "Keep going — try to stay close to the reference concept.";
      try {
        const suggestionResp = await ai.models.generateContent({
          model: "gemini-3-flash-preview",
          contents: `Reference concept: "${referenceConcept}"
Student explanation: "${currentText}"

Computed metrics:
- Hesitation ratio (H): ${(metrics.confidence_score ? (1 - metrics.confidence_score / 100) : 0).toFixed(2)}
- Vocabulary diversity (D): ${metrics.diversity.toFixed(2)}
- Drift index: ${metrics.drift_index.toFixed(2)} (${metrics.drift_level})
- Focus: ${metrics.focus_score}%
- Confidence: ${metrics.confidence_score}%
- Clarity(similarity): ${metrics.clarity_score}%
- Overall cognitive score: ${cognitiveScore.toFixed(1)}%

Give 1–2 short, encouraging sentences to improve focus and clarity.`,
        });
        suggestion = suggestionResp.text?.trim() || suggestion;
      } catch (e) {
        if (isQuotaOrRateLimitError(e)) {
          // Keep local fallback; don't spam the API when quota is exceeded.
        }
        console.error("Suggestion generation error:", e);
      }

      const finalResult: AnalysisResult = {
        ...metrics,
        suggestion,
      };

      setResult(finalResult);

      // Store result in DB
      await fetch("/api/store", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...finalResult,
          input_type: inputType,
          reference_concept: referenceConcept,
        }),
      });
      
      fetchTrends();

    } catch (err: any) {
      setError(err.message || "An unknown error occurred during analysis.");
      console.error("Analysis error:", err);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const currentTime = Date.now();
    const newText = e.target.value;

    if (typingStartTime.current === null) {
      typingStartTime.current = currentTime;
    }

    const duration = (currentTime - typingStartTime.current) / 1000; // in seconds
    const wordsTyped = newText.split(/\s+/).length;
    
    setBehavioral(prev => ({
      ...prev,
      typingSpeed: duration > 0 ? (wordsTyped / duration) * 60 : 0, // WPM
      pauseDuration: prev.pauseDuration + (currentTime - lastKeyTime.current > 1000 ? (currentTime - lastKeyTime.current) / 1000 : 0),
      backspaceCount: newText.length < text.length ? prev.backspaceCount + 1 : prev.backspaceCount
    }));
    
    setText(newText);
    lastKeyTime.current = currentTime;
  };

  const startRecording = async () => {
    try {
      setError(null);

      // Clear any previous recording/transcript state.
      setAudioBase64(null);
      setAudioBlob(null);
      audioChunks.current = [];

      const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (SR) {
        // Live transcription in the browser.
        setText("");

        const recognizer = new SR();
        recognizer.continuous = true;
        recognizer.interimResults = true;
        recognizer.lang = navigator.language || "en-US";

        recognizer.onresult = (event: any) => {
          let finalText = "";
          let interimText = "";
          const results = event?.results;
          if (results && typeof results.length === "number") {
            for (let i = 0; i < results.length; i++) {
              const r = results[i];
              const t = r?.[0]?.transcript || "";
              if (r?.isFinal) finalText += t;
              else interimText += t;
            }
          }
          setText((`${finalText} ${interimText}`).replace(/\s+/g, " ").trim());
        };

        recognizer.onerror = (event: any) => {
          const code = event?.error ? String(event.error) : "unknown";
          console.error("SpeechRecognition error:", event);
          setError(`Live voice transcription error: ${code}. Try again or use Text Input.`);
          try {
            recognizer.stop();
          } catch {
            // ignore
          }
          speechRecognition.current = null;
          setIsRecording(false);
        };

        recognizer.onend = () => {
          // If recording was manually stopped, onend will fire as well.
          speechRecognition.current = null;
        };

        speechRecognition.current = recognizer;
        recognizer.start();
        setIsRecording(true);
        return;
      }

      // Fallback: record audio for later transcription via Gemini.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

      const recorderMime = pickRecordingMimeType();
      mediaRecorder.current = recorderMime
        ? new MediaRecorder(stream, { mimeType: recorderMime })
        : new MediaRecorder(stream);

      // Keep a normalized MIME type for API requests.
      const normalized = normalizeIanaMimeType(mediaRecorder.current.mimeType) || "audio/webm";
      setAudioMimeType(normalized);

      mediaRecorder.current.ondataavailable = (event) => {
        audioChunks.current.push(event.data);
      };

      mediaRecorder.current.onstop = () => {
        // Preserve bytes as recorded; only normalize MIME for the API.
        const rawType = mediaRecorder.current?.mimeType || "audio/webm";
        const audioBlob = new Blob(audioChunks.current, { type: rawType });
        setAudioBlob(audioBlob);

        const normalizedType = normalizeIanaMimeType(audioBlob.type) || "audio/webm";
        setAudioMimeType(normalizedType);

        const reader = new FileReader();
        reader.readAsDataURL(audioBlob);
        reader.onloadend = () => {
          const base64String = reader.result as string;
          setAudioBase64(base64String.split(',')[1]); // remove data url prefix
        };
      };

      mediaRecorder.current.start();
      setIsRecording(true);
    } catch (err) {
      setError("Could not access microphone. Please check permissions.");
      console.error("Mic access error:", err);
    }
  };

  const stopRecording = () => {
    if (!isRecording) return;

    if (speechRecognition.current) {
      try {
        speechRecognition.current.stop();
      } catch {
        // ignore
      }
      speechRecognition.current = null;
      setIsRecording(false);
      return;
    }

    if (mediaRecorder.current) {
      mediaRecorder.current.stop();
      setIsRecording(false);
    }
  };

  const resetAll = () => {
    setText("");
    setReferenceConcept("");
    setResult(null);
    setError(null);
    setAudioBase64(null);
    setAudioMimeType("audio/webm");
    setAudioBlob(null);
    if (speechRecognition.current) {
      try {
        speechRecognition.current.stop();
      } catch {
        // ignore
      }
      speechRecognition.current = null;
    }
    setBehavioral({
      typingSpeed: 0,
      pauseDuration: 0,
      backspaceCount: 0,
      hesitationCount: 0,
      speechPauses: 0
    });
    typingStartTime.current = null;
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans">
      <main className="max-w-7xl mx-auto p-4 md:p-8 grid grid-cols-1 lg:grid-cols-3 gap-8">
        
        {/* Left Column: Input & Controls */}
        <div className="lg:col-span-1 flex flex-col gap-6">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
            <h1 className="text-2xl font-bold text-slate-900 mb-1">Cognitive Drift Detector</h1>
            <p className="text-slate-500 mb-6">Analyze your focus and clarity on a topic.</p>
            
            <div className="space-y-4">
              <input
                type="text"
                value={referenceConcept}
                onChange={(e) => setReferenceConcept(e.target.value)}
                placeholder="Enter reference concept (e.g., 'Photosynthesis')"
                className="w-full p-3 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition"
              />

              <div className="flex items-center justify-center gap-2">
                <button 
                  onClick={() => setInputType('text')}
                  className={cn(
                    "flex-1 py-2 px-4 rounded-md text-sm font-medium transition",
                    inputType === 'text' ? 'bg-blue-600 text-white' : 'bg-slate-100 hover:bg-slate-200'
                  )}
                >
                  Text Input
                </button>
                <button 
                  onClick={() => setInputType('voice')}
                  className={cn(
                    "flex-1 py-2 px-4 rounded-md text-sm font-medium transition",
                    inputType === 'voice' ? 'bg-blue-600 text-white' : 'bg-slate-100 hover:bg-slate-200'
                  )}
                >
                  Voice Input
                </button>
              </div>

              {inputType === "text" ? (
                <textarea
                  value={text}
                  onChange={handleTextChange}
                  placeholder="Type your explanation here..."
                  className="w-full h-40 p-3 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition"
                  rows={6}
                />
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col items-center justify-center h-40 bg-slate-50 border border-dashed border-slate-300 rounded-lg">
                    <button
                      onClick={isRecording ? stopRecording : startRecording}
                      className={cn(
                        "w-16 h-16 rounded-full flex items-center justify-center text-white transition-all duration-300",
                        isRecording ? "bg-red-500 animate-pulse" : "bg-blue-600 hover:bg-blue-700"
                      )}
                    >
                      {isRecording ? <Square size={24} /> : <Mic size={24} />}
                    </button>
                    <p className="mt-3 text-sm text-slate-500">
                      {isRecording
                        ? (speechSupported ? "Listening… (live transcript below)" : "Recording…")
                        : (speechSupported ? "Tap to start live transcription" : (audioBase64 ? "Recording saved!" : "Tap to record"))}
                    </p>
                  </div>

                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder={speechSupported ? "Your speech will appear here in real time…" : "Transcript will appear after analysis (or type here)…"}
                    className="w-full h-28 p-3 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition"
                    rows={4}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="flex gap-4">
            <button
              onClick={handleAnalyze}
              disabled={isAnalyzing || (!text.trim() && !audioBase64) || !referenceConcept.trim()}
              className="flex-1 bg-blue-600 text-white font-bold py-3 px-4 rounded-lg hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition"
            >
              {isAnalyzing ? (
                <>
                  <RefreshCw className="w-5 h-5 animate-spin" />
                  <span>Analyzing...</span>
                </>
              ) : (
                <>
                  <Send className="w-5 h-5" />
                  <span>Analyze</span>
                </>
              )}
            </button>
             <button
              onClick={resetAll}
              className="bg-slate-200 text-slate-700 font-bold py-3 px-4 rounded-lg hover:bg-slate-300 transition"
            >
              Reset
            </button>
          </div>
        </div>

        {/* Right Column: Results & Trends */}
        <div className="lg:col-span-2 flex flex-col gap-6">
          <AnimatePresence>
            {error && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded-lg relative flex items-center gap-3"
                role="alert"
              >
                <AlertCircle className="w-5 h-5"/>
                <span className="block sm:inline">{error}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {result ? (
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm"
            >
              <h2 className="text-xl font-bold mb-4">Analysis Complete</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                <ScoreCard title="Focus Score" score={Math.round(result.focus_score)} icon={Activity} color="bg-blue-500" />
                <ScoreCard title="Confidence Score" score={Math.round(result.confidence_score)} icon={Volume2} color="bg-green-500" />
                <ScoreCard title="Clarity Score" score={Math.round(result.clarity_score)} icon={Brain} color="bg-purple-500" />
              </div>
              <div className="bg-slate-50 p-4 rounded-lg border border-slate-200">
                <h3 className="font-bold text-lg mb-2 flex items-center gap-2">
                  Cognitive Drift: 
                  <span className={cn(
                    "px-2 py-1 rounded-md text-sm",
                    result.drift_level === 'Low' && 'bg-green-100 text-green-800',
                    result.drift_level === 'Medium' && 'bg-yellow-100 text-yellow-800',
                    result.drift_level === 'High' && 'bg-red-100 text-red-800',
                  )}>
                    {result.drift_level}
                  </span>
                </h3>
                <p className="text-slate-600">{result.suggestion}</p>
              </div>
            </motion.div>
          ) : (
             <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col items-center justify-center text-center h-full">
                <div className="bg-slate-100 p-4 rounded-full mb-4">
                  <TrendingUp className="w-8 h-8 text-slate-500" />
                </div>
                <h2 className="text-xl font-bold text-slate-800">Awaiting Analysis</h2>
                <p className="text-slate-500 mt-1">Your results will appear here once you submit an input.</p>
            </div>
          )}

          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h2 className="text-xl font-bold flex items-center gap-2"><History className="w-6 h-6 text-slate-400"/>Cognitive Trends</h2>
              <button
                onClick={() => setShowHistory(v => !v)}
                className="text-sm font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-3 py-2 rounded-md transition"
              >
                {showHistory ? "Hide history" : "Show history"}
              </button>
            </div>
            {trends.length > 0 ? (
              <ResponsiveContainer width="100%" height={250}>
                <AreaChart data={trends} margin={{ top: 5, right: 20, left: -10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis 
                    dataKey="timestamp" 
                    tickFormatter={(time) => new Date(time).toLocaleTimeString()}
                    fontSize={12}
                    tick={{ fill: '#64748b' }}
                    axisLine={{ stroke: '#cbd5e1' }}
                    tickLine={{ stroke: '#cbd5e1' }}
                  />
                  <YAxis 
                    domain={[0, 100]} 
                    fontSize={12}
                    tick={{ fill: '#64748b' }}
                    axisLine={{ stroke: '#cbd5e1' }}
                    tickLine={{ stroke: '#cbd5e1' }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'rgba(255, 255, 255, 0.8)',
                      backdropFilter: 'blur(4px)',
                      border: '1px solid #e2e8f0',
                      borderRadius: '0.75rem',
                      boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
                    }}
                  />
                  <defs>
                    <linearGradient id="colorFocus" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.8}/>
                      <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
                    </linearGradient>
                     <linearGradient id="colorConfidence" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#22c55e" stopOpacity={0.8}/>
                      <stop offset="95%" stopColor="#22c55e" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <Area type="monotone" dataKey="focus_score" name="Focus" stroke="#3b82f6" fill="url(#colorFocus)" strokeWidth={2} />
                  <Area type="monotone" dataKey="confidence_score" name="Confidence" stroke="#22c55e" fill="url(#colorConfidence)" strokeWidth={2} />
                  <Area type="monotone" dataKey="clarity_score" name="Clarity" stroke="#8b5cf6" fill="transparent" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-center py-10">
                <p className="text-slate-500">No trend data yet. Complete an analysis to see your progress.</p>
              </div>
            )}

            {showHistory && trends.length > 0 && (
              <div className="mt-6 border-t border-slate-200 pt-4">
                <div className="grid grid-cols-12 gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wider px-2">
                  <div className="col-span-4">Topic</div>
                  <div className="col-span-3">Time</div>
                  <div className="col-span-3">Scores</div>
                  <div className="col-span-2">Drift</div>
                </div>
                <div className="mt-2 max-h-72 overflow-auto rounded-lg border border-slate-200">
                  {[...trends].reverse().slice(0, 20).map((row) => (
                    <div
                      key={row.id}
                      className="grid grid-cols-12 gap-2 px-2 py-3 border-b border-slate-200 last:border-b-0 bg-white"
                    >
                      <div className="col-span-4 text-sm font-medium text-slate-900 truncate" title={row.reference_concept || "(Unknown)"}>
                        {row.reference_concept || "(Unknown topic)"}
                      </div>
                      <div className="col-span-3 text-sm text-slate-600">
                        {new Date(row.timestamp).toLocaleString()}
                      </div>
                      <div className="col-span-3 text-sm text-slate-700">
                        F {Math.round(row.focus_score)} · C {Math.round(row.confidence_score)} · Cl {Math.round(row.clarity_score)}
                      </div>
                      <div className="col-span-2 text-sm">
                        <span className={cn(
                          "px-2 py-1 rounded-md",
                          row.drift_level === 'Low' && 'bg-green-100 text-green-800',
                          row.drift_level === 'Medium' && 'bg-yellow-100 text-yellow-800',
                          row.drift_level === 'High' && 'bg-red-100 text-red-800',
                        )}>
                          {row.drift_level}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-xs text-slate-500">Showing last 20 analyses.</p>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
