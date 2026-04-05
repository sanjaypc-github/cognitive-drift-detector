export interface BehavioralMetrics {
  typingSpeed: number; // characters per minute
  pauseDuration: number; // ms
  backspaceCount: number; // count
  hesitationCount: number; // count (for speech)
  speechPauses: number; // count (for speech)
}

export interface AnalysisResult {
  focus_score: number;
  confidence_score: number;
  clarity_score: number;
  drift_level: "Low" | "Medium" | "High";
  suggestion: string;
  drift_index: number;
  diversity: number;
}

export interface TrendData {
  id: number;
  timestamp: string;
  focus_score: number;
  confidence_score: number;
  clarity_score: number;
  drift_level: string;
  suggestion: string;
  input_type: string;
  reference_concept?: string | null;
}
