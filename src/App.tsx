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

  useEffect(() => {
    fetchTrends();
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

  const calculateMetrics = async (ai: GoogleGenAI, text: string, reference: string, behavioral: BehavioralMetrics) => {
    const words = text.toLowerCase().match(/\b(\w+)\b/g) || [];
    const totalWords = words.length || 1;

    // 1. Hesitation Ratio (H)
    const hesitationWords = ["maybe", "think", "probably", "sure", "guess", "um", "uh", "ah", "wait", "actually", "basically", "like"];
    let hesitationCount = 0;
    const lowerText = text.toLowerCase();
    if (lowerText.includes("i think")) hesitationCount++;
    if (lowerText.includes("not sure")) hesitationCount++;
    if (lowerText.includes("i guess")) hesitationCount++;
    
    words.forEach(word => {
      if (hesitationWords.includes(word)) hesitationCount++;
    });
    const H = hesitationCount / totalWords;

    // 2. Vocabulary Diversity (D)
    const uniqueWords = new Set(words);
    const D = uniqueWords.size / totalWords;

    // 3. Repetition Ratio (R)
    const wordCounts: Record<string, number> = {};
    words.forEach(w => wordCounts[w] = (wordCounts[w] || 0) + 1);
    const repeatedWordsCount = words.filter(w => wordCounts[w] > 1).length;
    const R = repeatedWordsCount / totalWords;

    // 4. Concept Clarity (Similarity)
    let similarity = 0.5;
    try {
      if (reference && reference.trim().length > 0) {
        const [res1, res2] = await Promise.all([
          ai.models.embedContent({ model: "gemini-embedding-2-preview", contents: [text] }),
          ai.models.embedContent({ model: "gemini-embedding-2-preview", contents: [reference] })
        ]);
        
        if (res1?.embeddings?.[0]?.values && res2?.embeddings?.[0]?.values) {
          const vecA = res1.embeddings[0].values;
          const vecB = res2.embeddings[0].values;
          const dotProduct = vecA.reduce((sum, a, i) => sum + a * vecB[i], 0);
          const magA = Math.sqrt(vecA.reduce((sum, a) => sum + a * a, 0));
          const magB = Math.sqrt(vecB.reduce((sum, b) => sum + b * b, 0));
          similarity = dotProduct / (magA * magB);
        }
      }
    } catch (e) {
      console.error("Embedding error:", e);
    }

    // 5. Confidence Score
    const confidenceScore = Math.max(0, Math.min(100, 100 * (1 - H)));

    // 6. Focus Score
    const estimatedTotalTime = Math.max(1000, (totalWords / 2) * 1000); 
    const P = Math.min(1, behavioral.pauseDuration / (behavioral.pauseDuration + estimatedTotalTime));
    const focusScore = Math.max(0, Math.min(100, 100 * (1 - (R + P) / 2)));

    // 7. Cognitive Drift Index
    const alpha = 0.4, beta = 0.3, gamma = 0.3;
    const driftIndex = (alpha * H) + (beta * R) + (gamma * (1 - similarity));

    // 8. Drift Classification
    let driftLevel: "Low" | "Medium" | "High" = "Low";
    if (driftIndex > 0.6) driftLevel = "High";
    else if (driftIndex > 0.3) driftLevel = "Medium";

    return {
      focus_score: Math.round(focusScore),
      confidence_score: Math.round(confidenceScore),
      clarity_score: Math.round(similarity * 100),
      drift_level: driftLevel,
      drift_index: driftIndex,
      diversity: D
    };
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    setError(null);
    if (!typingStartTime.current) typingStartTime.current = Date.now();
    
    const now = Date.now();
    const pause = now - lastKeyTime.current;
    lastKeyTime.current = now;

    if (e.key === "Backspace") {
      setBehavioral(prev => ({ ...prev, backspaceCount: prev.backspaceCount + 1 }));
    }

    if (pause > 2000) {
      setBehavioral(prev => ({ ...prev, pauseDuration: prev.pauseDuration + pause }));
    }

    const durationMin = (now - typingStartTime.current) / 60000;
    const speed = durationMin > 0 ? text.length / durationMin : 0;
    setBehavioral(prev => ({ ...prev, typingSpeed: Math.round(speed) }));
  };

  const startRecording = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaRecorder.current = new MediaRecorder(stream);
      audioChunks.current = [];

      mediaRecorder.current.ondataavailable = (e) => {
        audioChunks.current.push(e.data);
      };

      mediaRecorder.current.onstop = async () => {
        const audioBlob = new Blob(audioChunks.current, { type: "audio/webm" });
        const reader = new FileReader();
        reader.readAsDataURL(audioBlob);
        reader.onloadend = () => {
          const base64 = (reader.result as string).split(",")[1];
          setAudioBase64(base64);
        };
      };

      mediaRecorder.current.start();
      setIsRecording(true);
    } catch (err) {
      console.error("Microphone access denied", err);
      setError("Microphone access denied. Please check your permissions.");
    }
  };

  const stopRecording = () => {
    if (mediaRecorder.current) {
      mediaRecorder.current.stop();
      setIsRecording(false);
    }
  };

  const analyze = async () => {
    setIsAnalyzing(true);
    setError(null);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });
      let analysisText = text;

      if (inputType === "voice" && audioBase64) {
        const transcriptionResponse = await ai.models.generateContent({
          model: "gemini-3-flash-preview",
          contents: {
            parts: [
              { text: "Transcribe this student explanation exactly as spoken, including filler words like um, uh, ah." },
              { inlineData: { mimeType: "audio/webm", data: audioBase64 } }
            ]
          }
        });
        analysisText = transcriptionResponse.text || "";
      }

      if (!analysisText || analysisText.trim().length === 0) {
        throw new Error("No text provided or transcribed");
      }

      const metrics = await calculateMetrics(ai, analysisText, referenceConcept, behavioral);
      
      const suggestionResponse = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: `
          The student just explained a concept. 
          Metrics: 
          - Focus: ${metrics.focus_score}%
          - Confidence: ${metrics.confidence_score}%
          - Clarity: ${metrics.clarity_score}%
          - Drift Level: ${metrics.drift_level}
          - Vocabulary Diversity: ${(metrics.diversity * 100).toFixed(1)}%
          
          Explanation: "${analysisText}"
          
          Provide a short (1 sentence) helpful suggestion for the student.
        `
      });

      const finalResult: AnalysisResult = {
        ...metrics,
        suggestion: suggestionResponse.text?.trim() || "Keep practicing your explanation!"
      };

      setResult(finalResult);

      // Store in DB
      await fetch("/api/store", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...finalResult,
          input_type: inputType
        })
      });

      fetchTrends();
    } catch (err: any) {
      console.error("Analysis failed", err);
      setError(err.message || "An unexpected error occurred during analysis.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const playSuggestion = async () => {
    if (!result?.suggestion) return;
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash-preview-tts",
        contents: [{ parts: [{ text: `Say clearly and encouragingly: ${result.suggestion}` }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: "Kore" },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (base64Audio) {
        const audioObj = new Audio(`data:audio/mp3;base64,${base64Audio}`);
        audioObj.play();
      }
    } catch (err) {
      console.error("TTS failed", err);
      setError("Failed to generate speech suggestion.");
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans selection:bg-indigo-100">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="bg-indigo-600 p-2 rounded-xl">
              <Brain className="w-6 h-6 text-white" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">Cognitive Drift Detector</h1>
          </div>
          <div className="flex items-center gap-4">
            <div className="hidden sm:flex items-center gap-2 px-3 py-1 bg-slate-100 rounded-full text-xs font-medium text-slate-600">
              <Activity className="w-3 h-3 text-emerald-500" />
              System Active
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Column: Input & Controls */}
        <div className="lg:col-span-7 space-y-6">
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <h2 className="font-semibold text-slate-800 flex items-center gap-2">
                <Send className="w-4 h-4 text-indigo-600" />
                Input Explanation
              </h2>
              <div className="flex bg-slate-100 p-1 rounded-lg">
                <button 
                  onClick={() => { setInputType("text"); setError(null); }}
                  className={cn(
                    "px-4 py-1.5 rounded-md text-sm font-medium transition-all",
                    inputType === "text" ? "bg-white text-indigo-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                  )}
                >
                  Text
                </button>
                <button 
                  onClick={() => { setInputType("voice"); setError(null); }}
                  className={cn(
                    "px-4 py-1.5 rounded-md text-sm font-medium transition-all",
                    inputType === "voice" ? "bg-white text-indigo-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                  )}
                >
                  Voice
                </button>
              </div>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                  Reference Concept (Optional)
                </label>
                <input 
                  type="text"
                  placeholder="e.g. Photosynthesis, Quantum Entanglement..."
                  value={referenceConcept}
                  onChange={(e) => { setReferenceConcept(e.target.value); setError(null); }}
                  className="w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all outline-none"
                />
              </div>

              {inputType === "text" ? (
                <textarea 
                  placeholder="Explain the concept in your own words..."
                  value={text}
                  onChange={(e) => { setText(e.target.value); setError(null); }}
                  onKeyDown={handleKeyDown}
                  className="w-full h-64 px-4 py-4 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all outline-none resize-none font-mono text-sm"
                />
              ) : (
                <div className="h-64 flex flex-col items-center justify-center bg-slate-50 border-2 border-dashed border-slate-200 rounded-xl gap-4">
                  <motion.button
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                    onClick={isRecording ? stopRecording : startRecording}
                    className={cn(
                      "w-20 h-20 rounded-full flex items-center justify-center transition-all shadow-lg",
                      isRecording ? "bg-rose-500 animate-pulse" : "bg-indigo-600"
                    )}
                  >
                    {isRecording ? <Square className="w-8 h-8 text-white fill-white" /> : <Mic className="w-8 h-8 text-white" />}
                  </motion.button>
                  <p className="text-sm font-medium text-slate-500">
                    {isRecording ? "Recording... Click to stop" : "Click to start recording"}
                  </p>
                  {audioBase64 && !isRecording && (
                    <div className="flex items-center gap-2 text-emerald-600 bg-emerald-50 px-3 py-1 rounded-full text-xs font-semibold">
                      <CheckCircle2 className="w-3 h-3" />
                      Audio Captured
                    </div>
                  )}
                </div>
              )}

              {error && (
                <div className="p-4 bg-rose-50 border border-rose-100 rounded-xl flex items-start gap-3 text-rose-600">
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  <div className="text-sm">
                    <p className="font-semibold">Analysis Error</p>
                    <p className="opacity-90">{error}</p>
                  </div>
                </div>
              )}

              <button 
                onClick={analyze}
                disabled={isAnalyzing || (inputType === "text" ? !text : !audioBase64)}
                className="w-full py-3 bg-indigo-600 text-white rounded-xl font-semibold flex items-center justify-center gap-2 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-md shadow-indigo-200"
              >
                {isAnalyzing ? (
                  <>
                    <RefreshCw className="w-5 h-5 animate-spin" />
                    Analyzing Cognitive State...
                  </>
                ) : (
                  <>
                    <TrendingUp className="w-5 h-5" />
                    Run Analysis
                  </>
                )}
              </button>
            </div>
          </section>

          {/* Trends Chart */}
          <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
            <div className="flex items-center justify-between mb-6">
              <h2 className="font-semibold text-slate-800 flex items-center gap-2">
                <History className="w-4 h-4 text-indigo-600" />
                Cognitive Trends
              </h2>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trends}>
                  <defs>
                    <linearGradient id="colorFocus" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#6366f1" stopOpacity={0.1}/>
                      <stop offset="95%" stopColor="#6366f1" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="timestamp" hide />
                  <YAxis hide domain={[0, 100]} />
                  <Tooltip 
                    contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)' }}
                  />
                  <Area type="monotone" dataKey="focus_score" stroke="#6366f1" fillOpacity={1} fill="url(#colorFocus)" strokeWidth={2} />
                  <Area type="monotone" dataKey="confidence_score" stroke="#10b981" fillOpacity={0} strokeWidth={2} />
                  <Area type="monotone" dataKey="clarity_score" stroke="#f59e0b" fillOpacity={0} strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>

        {/* Right Column: Results Dashboard */}
        <div className="lg:col-span-5 space-y-6">
          <AnimatePresence mode="wait">
            {result ? (
              <motion.div 
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="space-y-6"
              >
                {/* Drift Level Indicator */}
                <div className={cn(
                  "p-6 rounded-2xl border flex items-center justify-between",
                  result.drift_level === "Low" ? "bg-emerald-50 border-emerald-100" :
                  result.drift_level === "Medium" ? "bg-amber-50 border-amber-100" :
                  "bg-rose-50 border-rose-100"
                )}>
                  <div className="flex items-center gap-4">
                    <div className={cn(
                      "p-3 rounded-xl",
                      result.drift_level === "Low" ? "bg-emerald-500" :
                      result.drift_level === "Medium" ? "bg-amber-500" :
                      "bg-rose-500"
                    )}>
                      <Activity className="w-6 h-6 text-white" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-500 uppercase tracking-wider">Cognitive Drift</h3>
                      <p className={cn(
                        "text-2xl font-bold",
                        result.drift_level === "Low" ? "text-emerald-700" :
                        result.drift_level === "Medium" ? "text-amber-700" :
                        "text-rose-700"
                      )}>{result.drift_level} Level</p>
                    </div>
                  </div>
                  {result.drift_level === "High" && (
                    <AlertCircle className="w-8 h-8 text-rose-500 animate-bounce" />
                  )}
                </div>

                {/* Score Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <ScoreCard title="Focus" score={result.focus_score} icon={TrendingUp} color="bg-indigo-600" />
                  <ScoreCard title="Confidence" score={result.confidence_score} icon={Activity} color="bg-emerald-500" />
                  <ScoreCard title="Clarity" score={result.clarity_score} icon={Brain} color="bg-amber-500" />
                  <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col gap-2">
                    <h3 className="text-xs font-medium text-slate-500 uppercase tracking-wider">Lexical Richness</h3>
                    <div className="flex items-end gap-2">
                      <span className="text-2xl font-bold text-slate-900">{(result.diversity * 100).toFixed(1)}%</span>
                      <span className="text-xs text-slate-400 mb-1">Diversity Score</span>
                    </div>
                  </div>
                </div>

                {/* Suggestion Card */}
                <div className="bg-slate-900 p-6 rounded-2xl shadow-xl text-white relative overflow-hidden group">
                  <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:opacity-20 transition-opacity">
                    <Brain className="w-24 h-24" />
                  </div>
                  <div className="relative z-10 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold text-indigo-400 uppercase tracking-[0.2em]">AI Suggestion</h3>
                      <button 
                        onClick={playSuggestion}
                        className="p-2 bg-white/10 rounded-full hover:bg-white/20 transition-colors"
                      >
                        <Volume2 className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-lg font-medium leading-relaxed">
                      "{result.suggestion}"
                    </p>
                    <div className="flex items-center gap-2 text-xs text-slate-400 font-medium pt-4 border-t border-white/10">
                      <ChevronRight className="w-3 h-3" />
                      Based on linguistic markers and behavioral signals
                    </div>
                  </div>
                </div>
              </motion.div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center bg-white rounded-2xl border border-slate-200 border-dashed p-12 text-center gap-4">
                <div className="bg-slate-50 p-6 rounded-full">
                  <Activity className="w-12 h-12 text-slate-300" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-lg font-semibold text-slate-800">No Analysis Data</h3>
                  <p className="text-sm text-slate-500 max-w-xs mx-auto">
                    Complete an explanation to see your cognitive metrics and drift analysis here.
                  </p>
                </div>
              </div>
            )}
          </AnimatePresence>
        </div>
      </main>
    </div>
  );
}
