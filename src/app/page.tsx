'use client';

import { useState, useCallback, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Card, CardContent, CardHeader, CardTitle, CardDescription,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Target, TrendingUp, TrendingDown, RotateCcw, Trash2, Zap,
  BarChart3, Activity, Brain, Shield, ChevronUp, ChevronDown,
  Upload, History, Sparkles, AlertCircle, CheckCircle2, XCircle,
  Minus, Gauge, Crown, Flame, Snowflake, Waves, Eye, Filter,
  Database, ShieldCheck, BookOpen, Lightbulb, Settings, Server,
  RefreshCw, Link2, Wifi, WifiOff, Timer, Trophy,
} from 'lucide-react';
import {
  Dozen, Prediction, SystemPrediction, PatternType,
  getDozen, isRed, isBlack, DOZEN_COLORS, DOZEN_BG_COLORS,
  DOZEN_LABELS, formatPrediction, RED_NUMBERS, BLACK_NUMBERS,
} from '@/lib/roulette/types';

// =============================================================================
// Types
// =============================================================================

interface PreviousResult {
  system1: boolean;
  system2: boolean;
  system3: boolean;
  combined: boolean;
  previousNumber: number;
}

interface SystemStats {
  total: number;
  correct: number;
  streak: number;
  bestStreak: number;
}

interface ApiStats {
  system1: SystemStats;
  system2: SystemStats;
  system3: SystemStats;
  combined: SystemStats;
}

interface SpinData {
  number: number;
  dozen: Dozen;
  timestamp: number;
}

interface ApiHistoryEntry {
  uniqueId: number;
  result: string;
  triggerNumber: number;
  totalNumber: number;
  isWin: boolean;
  explanation: string;
  system1Result: string;
  system2Result: string;
  system3Result: string;
  combinedResult: string;
  patternType: PatternType;
}

interface MetaInfo {
  dominantSource: string;
  agreementLevel: number;
  entropyScore: number;
  signalQuality: number;
  bayesianConfidence: number;
  anomalyDetected: boolean;
  metaSelectedSystem: string;
  fusionWeights: Record<string, number>;
}

interface LearningInsights {
  totalPatterns: number;
  totalMissPatterns: number;
  preventionRules: { condition: string; action: string; confidence: number; source: string }[];
  confidenceAdjustment: number;
  dozenBlacklist: number[];
  dozenBoost: number[];
}

interface PersistentStats {
  totalSpins: number;
  totalPredictions: number;
  totalWins: number;
  totalMisses: number;
  globalWinRate: number;
  totalPatternsLearned: number;
  totalMissPatterns: number;
  bestSystem: string;
  recentWinRate: number;
}

// =============================================================================
// Helper: Number Button
// =============================================================================

function NumberButton({ num, onClick, disabled }: {
  num: number; onClick: (n: number) => void; disabled?: boolean;
}) {
  const isZero = num === 0;
  const isRedNum = isRed(num);
  const bgClass = isZero
    ? 'bg-green-600 hover:bg-green-700'
    : isRedNum
    ? 'bg-red-600 hover:bg-red-700'
    : 'bg-zinc-800 hover:bg-zinc-900';

  return (
    <motion.button
      whileHover={{ scale: 1.1 }}
      whileTap={{ scale: 0.9 }}
      disabled={disabled}
      onClick={() => onClick(num)}
      className={`${bgClass} text-white font-bold rounded-lg w-9 h-9 sm:w-10 sm:h-10 text-xs sm:text-sm flex items-center justify-center transition-colors disabled:opacity-50 shadow-md`}
    >
      {num}
    </motion.button>
  );
}

// =============================================================================
// Helper: Dozen Badge
// =============================================================================

function DozenBadge({ dozen, size = 'sm' }: { dozen: number; size?: 'sm' | 'lg' }) {
  const colors: Record<number, string> = {
    0: 'bg-gray-500 text-white',
    1: 'bg-emerald-500 text-white',
    2: 'bg-amber-500 text-white',
    3: 'bg-rose-500 text-white',
  };
  const labels: Record<number, string> = { 0: '0', 1: 'D1', 2: 'D2', 3: 'D3' };
  const sizeClass = size === 'lg' ? 'px-3 py-1 text-sm' : 'px-2 py-0.5 text-xs';
  return (
    <span className={`inline-flex items-center justify-center rounded font-bold ${sizeClass} ${colors[dozen] || 'bg-gray-300'}`}>
      {labels[dozen]}
    </span>
  );
}

// =============================================================================
// Helper: Stat Card
// =============================================================================

function StatCard({ label, value, icon: Icon, color }: {
  label: string; value: string | number; icon: React.ElementType; color: string;
}) {
  return (
    <Card className="p-3 shadow-sm">
      <div className="flex items-center justify-between">
        <div className="space-y-0.5">
          <p className="text-[10px] sm:text-xs text-muted-foreground">{label}</p>
          <p className={`text-lg sm:text-2xl font-bold ${color}`}>{value}</p>
        </div>
        <Icon className={`w-4 h-4 sm:w-5 sm:h-5 ${color}`} />
      </div>
    </Card>
  );
}

// =============================================================================
// Helper: AI System Card
// =============================================================================

function AISystemCard({ icon: Icon, title, metric, status, statusColor }: {
  icon: React.ElementType; title: string; metric: string;
  status: string; statusColor: string;
}) {
  return (
    <Card className="p-3 shadow-sm">
      <div className="flex items-start gap-2">
        <Icon className="w-4 h-4 mt-0.5 text-muted-foreground shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold truncate">{title}</p>
          <p className="text-[10px] text-muted-foreground mt-0.5">{metric}</p>
          <Badge className={`text-[10px] mt-1 ${statusColor}`}>{status}</Badge>
        </div>
      </div>
    </Card>
  );
}

// =============================================================================
// Main Page
// =============================================================================

export default function RoulettePage() {
  // ---- State ----
  const [spins, setSpins] = useState<SpinData[]>([]);
  const [history, setHistory] = useState<ApiHistoryEntry[]>([]);
  const [prediction, setPrediction] = useState<SystemPrediction | null>(null);
  const [previousResult, setPreviousResult] = useState<PreviousResult | null>(null);
  const [stats, setStats] = useState<ApiStats>({
    system1: { total: 0, correct: 0, streak: 0, bestStreak: 0 },
    system2: { total: 0, correct: 0, streak: 0, bestStreak: 0 },
    system3: { total: 0, correct: 0, streak: 0, bestStreak: 0 },
    combined: { total: 0, correct: 0, streak: 0, bestStreak: 0 },
  });
  const [totalSpins, setTotalSpins] = useState(0);
  const [winRate, setWinRate] = useState(0);
  const [score, setScore] = useState(0);
  const [dozenDistribution, setDozenDistribution] = useState<Record<number, number>>({ 0: 0, 1: 0, 2: 0, 3: 0 });
  const [recentWinRate, setRecentWinRate] = useState(0);
  const [metaInfo, setMetaInfo] = useState<MetaInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [bulkInput, setBulkInput] = useState('');
  const [resultFlash, setResultFlash] = useState<'win' | 'loss' | null>(null);
  const [lastAddedNumber, setLastAddedNumber] = useState<number | null>(null);
  const [entropyScore, setEntropyScore] = useState(1.585);
  const [signalQuality, setSignalQuality] = useState(0.5);
  const [anomalyDetected, setAnomalyDetected] = useState(false);
  const [oscillationDetected, setOscillationDetected] = useState(false);
  const [chiSquareSignificant, setChiSquareSignificant] = useState(false);
  const [bayesianEvidence, setBayesianEvidence] = useState(0);
  const [metaBestSystem, setMetaBestSystem] = useState('combined');
  // Stable session ID — persists in localStorage so page reloads reuse the same session
  const [sessionId] = useState(() => {
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('roulette-session-id');
      if (stored) return stored;
      const newId = `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem('roulette-session-id', newId);
      return newId;
    }
    return `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  });
  const [learningInsights, setLearningInsights] = useState<LearningInsights | null>(null);
  const [persistentStats, setPersistentStats] = useState<PersistentStats | null>(null);
  const [historicalSpinsLoaded, setHistoricalSpinsLoaded] = useState(0);
  const [loadHistoryResult, setLoadHistoryResult] = useState<{ success: boolean; spinsLoaded?: number; error?: string } | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [setupDbResult, setSetupDbResult] = useState<{ success: boolean; message?: string; error?: string; missingTables?: string[]; hint?: string } | null>(null);
  const [loadingSetupDb, setLoadingSetupDb] = useState(false);

  // Auto-train & recovery status
  const [autoTrainStatus, setAutoTrainStatus] = useState<{
    lastPredictionVerified: boolean;
    winsThisVerification: number;
    missesThisVerification: number;
    patternMemorySaved: boolean;
    totalSpinsInEngine: number;
    xgboostAutoTrained: boolean;
    consecutiveMisses: number;
    recoveryMode: boolean;
  } | null>(null);

  // Database health status
  const [dbHealth, setDbHealth] = useState<{
    dbFileExists: boolean;
    dbFileSize: number;
    totalSpinsInDB: number;
    totalPredictions: number;
    totalPatterns: number;
    totalMissPatterns: number;
    status: string;
  } | null>(null);

  // XGBoost Settings State
  const [xgboostServerUrl, setXgboostServerUrl] = useState('');
  const [xgboostEnabled, setXgboostEnabled] = useState(false);
  const [xgboostStatus, setXgboostStatus] = useState<Record<string, unknown> | null>(null);
  const [xgboostTraining, setXgboostTraining] = useState(false);
  const [xgboostTrainResult, setXgboostTrainResult] = useState<{ success: boolean; accuracy?: number; error?: string; trainingSpins?: number } | null>(null);
  const [testingConnection, setTestingConnection] = useState(false);
  const [trainingSpinCount, setTrainingSpinCount] = useState<number>(0); // 0 = ALL spins

  // Load settings and DB health on mount
  useEffect(() => {
    const loadSettings = async () => {
      try {
        const res = await fetch('/api/roulette', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'getSettings' }),
        });
        const data = await res.json();
        if (data.success && data.settings) {
          setXgboostServerUrl(data.settings.xgboostServerUrl || '');
          setXgboostEnabled(data.settings.xgboostEnabled || false);
          if (data.xgboostStatus) setXgboostStatus(data.xgboostStatus);
        }
      } catch (err) {
        console.error('Failed to load settings:', err);
      }
    };

    const checkDbHealth = async () => {
      try {
        const res = await fetch('/api/roulette', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'verifyDatabase' }),
        });
        const data = await res.json();
        if (data.success && data.health) {
          setDbHealth(data.health);
        }
      } catch (err) {
        console.error('DB health check failed:', err);
      }
    };

    loadSettings();
    checkDbHealth();
  }, []);

  // ---- API Call ----
  const apiCall = useCallback(async (body: Record<string, unknown>) => {
    setLoading(true);
    try {
      const res = await fetch('/api/roulette', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, sessionId }),
      });
      const data = await res.json();
      if (data.success || data.spins) {
        // Update all state from API response
        if (data.spins) {
          setSpins(data.spins.map((s: SpinData) => ({
            number: s.number ?? s,
            dozen: getDozen(s.number ?? s),
            timestamp: s.timestamp ?? Date.now(),
          })));
        }
        if (data.totalSpins !== undefined) setTotalSpins(data.totalSpins);
        if (data.prediction) setPrediction(data.prediction);
        if (data.history) setHistory(data.history);
        if (data.dozenDistribution) setDozenDistribution(data.dozenDistribution);
        if (data.recentWinRate !== undefined) setRecentWinRate(data.recentWinRate);
        if (data.metaInfo) setMetaInfo(data.metaInfo);

        // Stats
        if (data.stats) {
          const s = data.stats;
          if (s.totalSpins !== undefined) setTotalSpins(s.totalSpins);
          if (s.winRate !== undefined) setWinRate(s.winRate);
          if (s.score !== undefined) setScore(s.score);
          if (s.entropy) setEntropyScore(s.entropy.recentEntropy ?? 1.585);
          if (s.anomaly) setAnomalyDetected(s.anomaly.isAnomaly ?? false);
          if (s.oscillation) setOscillationDetected(s.oscillation.detected ?? false);
          if (s.chiSquare) setChiSquareSignificant(s.chiSquare.isSignificant ?? false);
          if (s.bayesian) setBayesianEvidence(s.bayesian.evidenceCount ?? 0);
          if (s.metaLearner) setMetaBestSystem(s.metaLearner.bestSubsystem ?? 'combined');
          if (s.entropy) {
            setSignalQuality(1 - (s.entropy.recentEntropy ?? 1.585) / 1.585);
          }
        }

        // Learning insights
        if (data.learningInsights) {
          setLearningInsights(data.learningInsights);
        }

        // Persistent stats
        if (data.persistentStats) {
          setPersistentStats(data.persistentStats);
        }

        // Historical spins loaded (cross-session learning)
        if (data.historicalSpinsLoaded !== undefined) {
          setHistoricalSpinsLoaded(data.historicalSpinsLoaded);
        }

        // Auto-train status
        if (data.autoTrainStatus) {
          setAutoTrainStatus(data.autoTrainStatus);
        }

        // Previous result
        if (data.previousResult) {
          const pr = data.previousResult;
          const predDozens = data.prediction
            ? {
                s1: data.prediction.system1?.dozens ?? [],
                s2: data.prediction.system2?.dozens ?? [],
                s3: data.prediction.system3?.dozens ?? [],
                combined: data.prediction.combined?.dozens ?? [],
              }
            : { s1: [], s2: [], s3: [], combined: [] };
          const prevDozen = getDozen(pr.previousNumber ?? 0);
          setPreviousResult({
            system1: predDozens.s1.includes(prevDozen),
            system2: predDozens.s2.includes(prevDozen),
            system3: predDozens.s3.includes(prevDozen),
            combined: predDozens.combined.includes(prevDozen),
            previousNumber: pr.previousNumber ?? 0,
          });

          setResultFlash(pr.isWin ? 'win' : 'loss');
          setTimeout(() => setResultFlash(null), 1500);
        }

        // Compute per-system stats from history
        if (data.history && Array.isArray(data.history) && data.history.length > 0) {
          const h = data.history as ApiHistoryEntry[];
          const computeSys = (getResult: (e: ApiHistoryEntry) => string): SystemStats => {
            const evaluated = h.filter(e => e.result === 'WIN' || e.result === 'MISS');
            const total = evaluated.length;
            const correct = evaluated.filter(e => e.isWin).length;
            let streak = 0;
            let bestStreak = 0;
            let current = 0;
            for (const e of [...evaluated].reverse()) {
              if (e.isWin) { current++; bestStreak = Math.max(bestStreak, current); }
              else { current = 0; }
            }
            streak = current;
            return { total, correct, streak, bestStreak };
          };
          setStats({
            system1: computeSys(e => e.system1Result),
            system2: computeSys(e => e.system2Result),
            system3: computeSys(e => e.system3Result),
            combined: computeSys(e => e.combinedResult),
          });
          const wins = h.filter(e => e.isWin).length;
          const total = h.filter(e => e.result === 'WIN' || e.result === 'MISS').length;
          setWinRate(total > 0 ? wins / total : 0);
        }
      }
      return data;
    } catch (err) {
      console.error('API error:', err);
      return null;
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  // ---- Actions ----
  const addSpin = useCallback((num: number) => {
    setLastAddedNumber(num);
    apiCall({ action: 'addSpin', number: num });
  }, [apiCall]);

  const addBulkSpins = useCallback(() => {
    const nums = bulkInput.split(/[\n,\s]+/).map(s => parseInt(s.trim())).filter(n => !isNaN(n) && n >= 0 && n <= 36);
    if (nums.length === 0) return;
    apiCall({ action: 'addBulkSpins', numbers: nums });
    setBulkInput('');
  }, [bulkInput, apiCall]);

  const undo = useCallback(() => {
    apiCall({ action: 'undo' }).then(() => setPreviousResult(null));
  }, [apiCall]);

  const clearAll = useCallback(() => {
    apiCall({ action: 'clear' }).then(() => {
      setSpins([]); setHistory([]); setPrediction(null);
      setPreviousResult(null); setTotalSpins(0); setWinRate(0);
      setScore(0); setLastAddedNumber(null); setMetaInfo(null);
      setDozenDistribution({ 0: 0, 1: 0, 2: 0, 3: 0 });
      setRecentWinRate(0); setEntropyScore(1.585);
      setSignalQuality(0.5); setAnomalyDetected(false);
      setOscillationDetected(false); setChiSquareSignificant(false);
      setBayesianEvidence(0); setMetaBestSystem('combined');
      setLearningInsights(null);
      setStats({
        system1: { total: 0, correct: 0, streak: 0, bestStreak: 0 },
        system2: { total: 0, correct: 0, streak: 0, bestStreak: 0 },
        system3: { total: 0, correct: 0, streak: 0, bestStreak: 0 },
        combined: { total: 0, correct: 0, streak: 0, bestStreak: 0 },
      });
    });
  }, [apiCall]);

  // ---- XGBoost Settings Actions ----
  const testConnection = useCallback(async () => {
    setTestingConnection(true);
    try {
      const res = await fetch('/api/roulette', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'testXGBoostConnection', serverUrl: xgboostServerUrl }),
      });
      const data = await res.json();
      setXgboostStatus(data.status || null);
    } catch {
      setXgboostStatus(null);
    } finally {
      setTestingConnection(false);
    }
  }, [xgboostServerUrl]);

  const saveSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/roulette', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'saveSettings', xgboostServerUrl, xgboostEnabled }),
      });
      const data = await res.json();
      if (data.connectionStatus) setXgboostStatus(data.connectionStatus);
    } catch (err) {
      console.error('Save settings error:', err);
    }
  }, [xgboostServerUrl, xgboostEnabled]);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    setLoadHistoryResult(null);
    try {
      const res = await fetch('/api/roulette', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'loadHistory', sessionId }),
      });
      const data = await res.json();
      if (data.success) {
        setLoadHistoryResult({ success: true, spinsLoaded: data.spinsLoaded ?? data.historicalSpinsLoaded ?? 0 });
        if (data.historicalSpinsLoaded !== undefined) {
          setHistoricalSpinsLoaded(data.historicalSpinsLoaded);
        }
        // Refresh persistent stats after loading history
        if (data.persistentStats) setPersistentStats(data.persistentStats);
      } else {
        setLoadHistoryResult({ success: false, error: data.error || 'Failed to load history' });
      }
    } catch (err) {
      setLoadHistoryResult({ success: false, error: String(err) });
    } finally {
      setLoadingHistory(false);
    }
  }, [sessionId]);

  const setupDatabase = useCallback(async () => {
    setLoadingSetupDb(true);
    setSetupDbResult(null);
    try {
      const res = await fetch('/api/roulette', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'setupDatabase' }),
      });
      const data = await res.json();
      setSetupDbResult({
        success: data.success,
        message: data.message,
        error: data.error,
        missingTables: data.missingTables,
        hint: data.hint,
      });
      // If setup was successful, auto-reload history
      if (data.success && data.createdTables) {
        setTimeout(() => loadHistory(), 500);
      }
    } catch (err) {
      setSetupDbResult({ success: false, error: String(err) });
    } finally {
      setLoadingSetupDb(false);
    }
  }, [loadHistory]);

  const trainXGBoost = useCallback(async () => {
    setXgboostTraining(true);
    setXgboostTrainResult(null);
    try {
      const res = await fetch('/api/roulette', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'trainXGBoost', trainingSpins: trainingSpinCount }),
      });
      const data = await res.json();
      setXgboostTrainResult(data);
      // Refresh status after training
      if (data.success) {
        const statusRes = await fetch('/api/roulette', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'testXGBoostConnection' }),
        });
        const statusData = await statusRes.json();
        if (statusData.status) setXgboostStatus(statusData.status);
      }
    } catch (err) {
      setXgboostTrainResult({ success: false, error: String(err) });
    } finally {
      setXgboostTraining(false);
    }
  }, [trainingSpinCount]);

  // ---- Computed Values ----
  const winRatePercent = useMemo(() => (winRate * 100).toFixed(1), [winRate]);
  const aiScore = useMemo(() => score, [score]);
  const bestStreak = useMemo(() => Math.max(stats.combined.bestStreak, stats.system1.bestStreak, stats.system2.bestStreak, stats.system3.bestStreak), [stats]);
  const combinedConfidence = prediction?.combined?.confidence ?? 0;

  const dozenColor = (d: number) =>
    d === 1 ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
    : d === 2 ? 'bg-amber-100 text-amber-800 border border-amber-300'
    : d === 3 ? 'bg-rose-100 text-rose-800 border border-rose-300'
    : 'bg-gray-100 text-gray-800 border border-gray-300';

  const dozenColorSolid = (d: number) =>
    d === 1 ? 'bg-emerald-500'
    : d === 2 ? 'bg-amber-500'
    : d === 3 ? 'bg-rose-500'
    : 'bg-gray-500';

  const dozenLabel = (d: number) => DOZEN_LABELS[d] || `Dozen ${d}`;

  const dozenShortLabel = (d: number) =>
    d === 1 ? '1st (1-12)'
    : d === 2 ? '2nd (13-24)'
    : d === 3 ? '3rd (25-36)'
    : 'Zero';

  const patternTypeLabel = (pt: PatternType): string => {
    const map: Record<string, string> = {
      beem: 'BEEM', new: 'Two-Dozen', i: 'Same-Dozen', j: 'Deep4',
      k: 'Markov', ll: 'Pattern L', m: 'Pattern M', n: 'Pattern N',
      o: 'Pattern O', p: 'Pattern P', q: 'Pattern Q', r: 'Pattern R',
      s: 'Pattern S', wait: 'Waiting', 'hot-streak': 'Hot Streak',
      'cold-streak': 'Cold Streak', 'ai-learned': 'AI Learned',
      'gap-last': 'Gap (Last)', 'gap-secondary': 'Gap (Secondary)',
      'recurring-override': 'Recurring', 'critical-recovery': 'Recovery',
      'critical-gap': 'Critical Gap', bayesian: 'Bayesian',
      'entropy-filtered': 'Entropy', 'meta-selected': 'Meta',
      oscillation: 'Oscillation', 'chi-squared': 'Chi-Square',
      'ensemble-fusion': 'Fusion',
    };
    return map[pt] || pt;
  };

  const totalDozenSpins = useMemo(() => {
    return (dozenDistribution[1] || 0) + (dozenDistribution[2] || 0) + (dozenDistribution[3] || 0);
  }, [dozenDistribution]);

  // ---- Render ----
  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-br from-slate-50 via-white to-slate-100 text-gray-900">
      {/* Flash Overlay */}
      <AnimatePresence>
        {resultFlash && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.15 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.5 }}
            className={`fixed inset-0 z-40 pointer-events-none ${resultFlash === 'win' ? 'bg-green-500' : 'bg-red-500'}`}
          />
        )}
      </AnimatePresence>

      {/* ===================== HEADER ===================== */}
      <header className="border-b backdrop-blur-xl sticky top-0 z-50 bg-white/80 border-gray-200">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center shadow-lg bg-gradient-to-br from-emerald-500 to-amber-500">
              <Crown className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold bg-gradient-to-r from-emerald-600 to-amber-600 bg-clip-text text-transparent">
                Roulette AI Predictor v4.1
              </h1>
              <p className="text-[11px] text-gray-500 hidden sm:block">
                Auto-Train + DB Persist + Recovery Mode + XGBoost AI
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Badge className="text-xs bg-emerald-100 text-emerald-700 border border-emerald-200">
              <Zap className="w-3 h-3 mr-1" />AI Active
            </Badge>
            <Badge className="text-xs bg-amber-100 text-amber-700 border border-amber-200">
              <Brain className="w-3 h-3 mr-1" />22 Systems
            </Badge>
            <Badge className={`text-xs border ${dbHealth?.status === 'healthy' ? 'bg-green-100 text-green-700 border-green-200' : 'bg-red-100 text-red-700 border-red-200'}`}>
              <Database className="w-3 h-3 mr-1" />{dbHealth ? `DB: ${dbHealth.totalSpinsInDB} spins` : 'DB: Checking...'}
            </Badge>
            <Badge className="text-xs bg-orange-100 text-orange-700 border border-orange-200">
              <Zap className="w-3 h-3 mr-1" />XGBoost
            </Badge>
            {autoTrainStatus?.recoveryMode && (
              <Badge className="text-xs bg-red-100 text-red-700 border border-red-200 animate-pulse">
                <AlertCircle className="w-3 h-3 mr-1" />RECOVERY ({autoTrainStatus.consecutiveMisses} misses)
              </Badge>
            )}
            {historicalSpinsLoaded > 0 && (
              <Badge className="text-xs bg-teal-100 text-teal-700 border border-teal-200">
                <Link2 className="w-3 h-3 mr-1" />{historicalSpinsLoaded} from history
              </Badge>
            )}
          </div>
        </div>
      </header>

      {/* ===================== MAIN ===================== */}
      <main className="flex-1 max-w-6xl mx-auto w-full px-4 py-4 space-y-4">

        {/* ---- Top Stats Bar ---- */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
          <StatCard label="Total Spins" value={totalSpins} icon={Activity} color="text-emerald-600" />
          <StatCard
            label="Win Rate"
            value={`${winRatePercent}%`}
            icon={Target}
            color={parseFloat(winRatePercent) >= 66.6 ? 'text-emerald-600' : parseFloat(winRatePercent) >= 50 ? 'text-amber-600' : 'text-rose-600'}
          />
          <StatCard
            label="AI Score"
            value={aiScore > 0 ? `+${aiScore}` : `${aiScore}`}
            icon={Brain}
            color={aiScore > 0 ? 'text-emerald-600' : aiScore < 0 ? 'text-rose-600' : 'text-gray-500'}
          />
          <StatCard label="Best Streak" value={bestStreak} icon={Flame} color="text-amber-600" />
        </div>

        {/* Cross-Session Memory Indicator + Auto-Train Status */}
        {(historicalSpinsLoaded > 0 || autoTrainStatus) && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg bg-teal-50 border border-teal-200"
          >
            <Database className="w-4 h-4 text-teal-600 shrink-0" />
            {historicalSpinsLoaded > 0 && (
              <span className="text-xs text-teal-700 font-medium">
                Cross-Session: {historicalSpinsLoaded} spins loaded
              </span>
            )}
            {autoTrainStatus && (
              <>
                <span className="text-xs text-teal-600 mx-1">|</span>
                <span className="text-xs text-teal-700 font-medium">
                  Auto-Train: {autoTrainStatus.patternMemorySaved ? '✅ Saved' : '⏳ Pending'}
                </span>
                {autoTrainStatus.consecutiveMisses > 0 && (
                  <Badge className={`text-[10px] ${autoTrainStatus.recoveryMode ? 'bg-red-100 text-red-700 border border-red-300' : 'bg-amber-100 text-amber-700 border border-amber-300'}`}>
                    {autoTrainStatus.recoveryMode ? `🔴 Recovery (${autoTrainStatus.consecutiveMisses} misses)` : `⚠️ ${autoTrainStatus.consecutiveMisses} misses`}
                  </Badge>
                )}
                {dbHealth && (
                  <Badge className={`text-[10px] ${dbHealth.status === 'healthy' ? 'bg-green-100 text-green-700 border border-green-300' : 'bg-red-100 text-red-700 border border-red-300'}`}>
                    💾 DB: {dbHealth.totalSpinsInDB} spins
                  </Badge>
                )}
              </>
            )}
          </motion.div>
        )}

        {/* ---- Main Grid ---- */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">

          {/* ========== LEFT COLUMN (5 cols) ========== */}
          <div className="lg:col-span-5 space-y-4">

            {/* Number Input Card */}
            <Card className="border-gray-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Target className="w-4 h-4 text-emerald-600" />
                  Enter Roulette Number
                </CardTitle>
                <CardDescription className="text-xs text-gray-500">Click a number or use bulk input</CardDescription>
              </CardHeader>
              <CardContent className="px-4 pb-4">
                <div className="flex flex-wrap gap-1.5 justify-center">
                  <NumberButton num={0} onClick={addSpin} disabled={loading} />
                  {Array.from({ length: 36 }, (_, i) => i + 1).map(num => (
                    <NumberButton key={num} num={num} onClick={addSpin} disabled={loading} />
                  ))}
                </div>
                <Separator className="my-3" />
                <div className="space-y-2">
                  <label className="text-xs text-gray-500 font-medium">Bulk Input (comma or newline separated)</label>
                  <Textarea
                    placeholder="e.g., 5, 14, 23, 32, 7, 19"
                    value={bulkInput}
                    onChange={e => setBulkInput(e.target.value)}
                    className="bg-gray-50 border-gray-200 text-sm" rows={2}
                  />
                  <div className="flex gap-2">
                    <Button onClick={addBulkSpins} disabled={loading || !bulkInput.trim()} className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white" size="sm">
                      <Upload className="w-3 h-3 mr-1" />Add All
                    </Button>
                    <Button onClick={undo} disabled={loading || totalSpins === 0} variant="outline" size="sm" className="border-gray-300">
                      <RotateCcw className="w-3 h-3 mr-1" />Undo
                    </Button>
                    <Button onClick={clearAll} disabled={loading || totalSpins === 0} variant="outline" size="sm" className="border-red-300 text-red-600 hover:bg-red-50">
                      <Trash2 className="w-3 h-3 mr-1" />Clear
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Last Added Number */}
            <AnimatePresence mode="wait">
              {lastAddedNumber !== null && (
                <motion.div
                  key={lastAddedNumber}
                  initial={{ scale: 0.5, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.5, opacity: 0 }}
                  className="flex items-center justify-center gap-2 py-1"
                >
                  <span className="text-xs text-gray-400">Last entered:</span>
                  <motion.div
                    initial={{ rotateY: 0 }}
                    animate={{ rotateY: 360 }}
                    transition={{ duration: 0.5 }}
                    className={`w-10 h-10 rounded-full flex items-center justify-center text-white font-bold text-sm shadow-lg ${
                      lastAddedNumber === 0 ? 'bg-green-600' : isRed(lastAddedNumber) ? 'bg-red-600' : 'bg-zinc-800'
                    }`}
                  >
                    {lastAddedNumber}
                  </motion.div>
                  <DozenBadge dozen={getDozen(lastAddedNumber)} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* ========== RIGHT COLUMN (7 cols) ========== */}
          <div className="lg:col-span-7 space-y-4">

            {/* ---- AI Combined Prediction Card ---- */}
            <AnimatePresence mode="wait">
              <motion.div key={prediction?.patternKey || 'none'} layout>
                <Card className={`shadow-md border-2 overflow-hidden relative ${
                  previousResult
                    ? previousResult.combined ? 'border-emerald-400' : 'border-rose-400'
                    : prediction ? 'border-emerald-300' : 'border-gray-200'
                }`}>
                  <div className="absolute inset-0 bg-gradient-to-r from-emerald-500/5 via-transparent to-amber-500/5" />
                  <CardHeader className="pb-2 pt-4 px-4 relative">
                    <CardTitle className="text-base flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-emerald-600" />
                      AI Combined Prediction
                      {prediction && (
                        <Badge variant="outline" className="text-[10px] border-gray-300 ml-auto">
                          {patternTypeLabel(prediction.patternType)}
                        </Badge>
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="relative pb-4 px-4">
                    {prediction ? (
                      <div className="space-y-3">
                        {/* Predicted Dozens */}
                        <div className="flex items-center gap-3 flex-wrap">
                          {prediction.combined.dozens.map(d => (
                            <motion.div
                              key={d}
                              initial={{ scale: 0.8, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              className={`px-5 py-2.5 rounded-xl text-base font-bold shadow-lg ${dozenColor(d)}`}
                            >
                              {dozenShortLabel(d)}
                            </motion.div>
                          ))}
                        </div>

                        {/* Confidence Progress */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-gray-500">Confidence</span>
                            <span className={`font-bold ${
                              combinedConfidence >= 0.7 ? 'text-emerald-600'
                              : combinedConfidence >= 0.5 ? 'text-amber-600'
                              : 'text-gray-500'
                            }`}>
                              {(combinedConfidence * 100).toFixed(0)}%
                            </span>
                          </div>
                          <Progress value={combinedConfidence * 100} className="h-2" />
                        </div>

                        {/* Pattern + Previous Result */}
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge className="text-xs bg-emerald-100 text-emerald-700 border border-emerald-200">
                            {formatPrediction(prediction.combined.dozens)}
                          </Badge>
                          {prediction.combined.source && (
                            <Badge variant="outline" className="text-[10px] border-gray-300">
                              Source: {prediction.combined.source}
                            </Badge>
                          )}
                          {previousResult && (
                            <motion.div
                              initial={{ scale: 0 }}
                              animate={{ scale: 1 }}
                              className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                                previousResult.combined
                                  ? 'bg-emerald-500 text-white'
                                  : 'bg-rose-500 text-white'
                              }`}
                            >
                              {previousResult.combined ? 'WIN' : 'MISS'}
                            </motion.div>
                          )}
                        </div>

                        {/* Meta Info Section */}
                        {metaInfo && (
                          <div className="bg-gray-50 rounded-lg p-3 space-y-2">
                            <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Meta Analysis</p>
                            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                              <div className="flex justify-between">
                                <span className="text-gray-500">Dominant Source</span>
                                <span className="font-medium">{metaInfo.dominantSource}</span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-gray-500">Agreement</span>
                                <span className="font-medium">{(metaInfo.agreementLevel * 100).toFixed(0)}%</span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-gray-500">Entropy</span>
                                <span className="font-medium">{metaInfo.entropyScore.toFixed(3)}</span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-gray-500">Signal Quality</span>
                                <span className="font-medium">{(metaInfo.signalQuality * 100).toFixed(0)}%</span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-gray-500">Bayesian Conf.</span>
                                <span className="font-medium">{(metaInfo.bayesianConfidence * 100).toFixed(0)}%</span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-gray-500">Meta System</span>
                                <span className="font-medium">{metaInfo.metaSelectedSystem}</span>
                              </div>
                            </div>
                            {metaInfo.anomalyDetected && (
                              <div className="mt-1">
                                <Badge className="text-[10px] bg-rose-100 text-rose-700 border border-rose-200">
                                  <AlertCircle className="w-3 h-3 mr-1" />Anomaly Detected
                                </Badge>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center justify-center py-8 text-gray-400">
                        <div className="text-center">
                          <Target className="w-12 h-12 mx-auto mb-2 opacity-30" />
                          <p className="text-sm">Enter at least 3 numbers to get AI predictions</p>
                          <p className="text-xs text-gray-300 mt-1">The 19 AI systems will activate after pattern detection</p>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </motion.div>
            </AnimatePresence>

            {/* ---- 3 System Prediction Cards ---- */}
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {([
                { key: 'system1', label: 'System 1', pred: prediction?.system1, prevWin: previousResult?.system1, color: 'emerald', bgColor: 'bg-emerald-50 border-emerald-200', badgeColor: 'bg-emerald-500', progressColor: '[&>div]:bg-emerald-500' },
                { key: 'system2', label: 'System 2', pred: prediction?.system2, prevWin: previousResult?.system2, color: 'amber', bgColor: 'bg-amber-50 border-amber-200', badgeColor: 'bg-amber-500', progressColor: '[&>div]:bg-amber-500' },
                { key: 'system3', label: 'System 3', pred: prediction?.system3, prevWin: previousResult?.system3, color: 'rose', bgColor: 'bg-rose-50 border-rose-200', badgeColor: 'bg-rose-500', progressColor: '[&>div]:bg-rose-500' },
              ] as const).map(sys => (
                <Card key={sys.key} className={`border shadow-sm ${sys.bgColor}`}>
                  <CardContent className="p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold text-${sys.color}-700`}>{sys.label}</span>
                      {sys.prevWin !== undefined && (
                        <motion.span
                          initial={{ scale: 0 }}
                          animate={{ scale: 1 }}
                          className={`w-5 h-5 rounded-full flex items-center justify-center ${sys.prevWin ? 'bg-emerald-500' : 'bg-rose-500'}`}
                        >
                          {sys.prevWin ? <CheckCircle2 className="w-3 h-3 text-white" /> : <XCircle className="w-3 h-3 text-white" />}
                        </motion.span>
                      )}
                    </div>
                    {sys.pred ? (
                      <>
                        <div className="flex gap-1 flex-wrap">
                          {sys.pred.dozens.map(d => (
                            <DozenBadge key={d} dozen={d} size="sm" />
                          ))}
                        </div>
                        <Progress value={sys.pred.confidence * 100} className={`h-1.5 ${sys.progressColor}`} />
                        <div className="flex items-center justify-between">
                          <Badge variant="outline" className="text-[9px] border-gray-300 px-1">
                            {patternTypeLabel(sys.pred.patternType)}
                          </Badge>
                          <span className="text-[10px] font-bold text-gray-500">{(sys.pred.confidence * 100).toFixed(0)}%</span>
                        </div>
                      </>
                    ) : (
                      <div className="text-center py-3">
                        <Minus className="w-4 h-4 mx-auto text-gray-300" />
                        <p className="text-[10px] text-gray-400 mt-1">Waiting</p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </div>

        {/* ===================== BOTTOM TABS ===================== */}
        <Tabs defaultValue="history" className="w-full">
          <TabsList className="grid w-full grid-cols-5">
            <TabsTrigger value="history" className="text-xs sm:text-sm">
              <History className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" />
              History
            </TabsTrigger>
            <TabsTrigger value="statistics" className="text-xs sm:text-sm">
              <BarChart3 className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" />
              Statistics
            </TabsTrigger>
            <TabsTrigger value="systems" className="text-xs sm:text-sm">
              <Brain className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" />
              AI Systems
            </TabsTrigger>
            <TabsTrigger value="learning" className="text-xs sm:text-sm">
              <Lightbulb className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" />
              Learning
            </TabsTrigger>
            <TabsTrigger value="settings" className="text-xs sm:text-sm">
              <Settings className="w-3 h-3 sm:w-4 sm:h-4 mr-1 sm:mr-2" />
              Settings
            </TabsTrigger>
          </TabsList>

          {/* ---- HISTORY TAB ---- */}
          <TabsContent value="history" className="space-y-4">
            {/* Recent Spins Visual */}
            {spins.length > 0 && (
              <Card className="border-gray-200 shadow-sm">
                <CardHeader className="pb-2 pt-4 px-4">
                  <CardTitle className="text-sm">Recent Spins</CardTitle>
                  <CardDescription className="text-xs">Last 16 numbers</CardDescription>
                </CardHeader>
                <CardContent className="px-4 pb-4">
                  <div className="flex flex-wrap gap-2">
                    {spins.slice(-16).reverse().map((spin, idx) => {
                      const num = spin.number;
                      return (
                        <motion.div
                          key={`${num}-${idx}`}
                          initial={{ scale: 0 }}
                          animate={{ scale: 1 }}
                          transition={{ delay: idx * 0.03 }}
                          className="flex flex-col items-center gap-0.5"
                        >
                          <div className={`w-9 h-9 rounded-full flex items-center justify-center text-white font-bold text-xs shadow-md ${
                            num === 0 ? 'bg-green-600' : isRed(num) ? 'bg-red-600' : 'bg-zinc-800'
                          }`}>
                            {num}
                          </div>
                          <DozenBadge dozen={getDozen(num)} />
                        </motion.div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Prediction History Table */}
            <Card className="border-gray-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-sm flex items-center gap-2">
                      <History className="w-4 h-4 text-emerald-600" />
                      Prediction History
                    </CardTitle>
                    <CardDescription className="text-xs">WIN / MISS tracking</CardDescription>
                  </div>
                  <Badge variant="outline" className="border-emerald-300 text-emerald-600 text-xs">
                    Total: {history.length}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="px-4 pb-4">
                {history.length === 0 ? (
                  <div className="text-center py-8 text-gray-500 text-sm">
                    Enter numbers to see prediction history
                  </div>
                ) : (
                  <ScrollArea className="max-h-96">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-white z-10">
                        <tr className="border-b border-gray-200">
                          <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs w-10">#</th>
                          <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Result</th>
                          <th className="text-center py-2 px-2 text-gray-500 font-medium text-xs w-14">Trig</th>
                          <th className="text-center py-2 px-2 text-gray-500 font-medium text-xs w-14">Total</th>
                          <th className="text-left py-2 px-2 text-gray-500 font-medium text-xs">Explanation</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...history].reverse().map((entry) => {
                          const rowBg = entry.isWin ? 'bg-emerald-50' : 'bg-rose-50';
                          return (
                            <motion.tr
                              key={entry.uniqueId}
                              initial={{ opacity: 0, x: -10 }}
                              animate={{ opacity: 1, x: 0 }}
                              className={`border-b border-gray-100 ${rowBg}`}
                            >
                              <td className="py-1.5 px-2 text-xs font-medium text-gray-600">{entry.uniqueId}</td>
                              <td className="py-1.5 px-2">
                                <span className="inline-flex items-center gap-1 text-xs font-bold">
                                  {entry.isWin ? (
                                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                  ) : (
                                    <XCircle className="w-3 h-3 text-rose-600" />
                                  )}
                                  <span className={entry.isWin ? 'text-emerald-700' : 'text-rose-700'}>
                                    {entry.result}
                                  </span>
                                </span>
                              </td>
                              <td className="text-center py-1.5 px-2">
                                <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full text-xs font-bold text-white ${
                                  entry.triggerNumber === 0 ? 'bg-green-700' : isRed(entry.triggerNumber) ? 'bg-red-700' : 'bg-zinc-700'
                                }`}>
                                  {entry.triggerNumber}
                                </span>
                              </td>
                              <td className="text-center py-1.5 px-2 text-xs text-gray-500">{entry.totalNumber}</td>
                              <td className="py-1.5 px-2 text-xs text-gray-600 truncate max-w-[200px]">{entry.explanation}</td>
                            </motion.tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </ScrollArea>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ---- STATISTICS TAB ---- */}
          <TabsContent value="statistics" className="space-y-4">
            {/* All-Time Persistent Stats */}
            {persistentStats && (
              <Card className="border-teal-200 shadow-sm">
                <CardHeader className="pb-2 pt-4 px-4">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-teal-600" />
                    All-Time Statistics
                    <Badge className="text-[10px] bg-teal-100 text-teal-700 border border-teal-300 ml-auto">
                      Persistent
                    </Badge>
                  </CardTitle>
                  <CardDescription className="text-xs">Cumulative statistics across all sessions — saved to database</CardDescription>
                </CardHeader>
                <CardContent className="px-4 pb-4">
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    <div className="bg-teal-50 rounded-lg p-2 text-center">
                      <p className="text-lg font-bold text-teal-700">{persistentStats.totalSpins}</p>
                      <p className="text-[9px] text-teal-600">Total Spins</p>
                    </div>
                    <div className="bg-emerald-50 rounded-lg p-2 text-center">
                      <p className="text-lg font-bold text-emerald-700">{persistentStats.totalPredictions}</p>
                      <p className="text-[9px] text-emerald-600">Total Predictions</p>
                    </div>
                    <div className="bg-amber-50 rounded-lg p-2 text-center">
                      <p className="text-lg font-bold text-amber-700">{(persistentStats.globalWinRate * 100).toFixed(1)}%</p>
                      <p className="text-[9px] text-amber-600">Global Win Rate</p>
                    </div>
                    <div className="bg-purple-50 rounded-lg p-2 text-center">
                      <p className="text-lg font-bold text-purple-700">{persistentStats.totalPatternsLearned}</p>
                      <p className="text-[9px] text-purple-600">Patterns Learned</p>
                    </div>
                    <div className="bg-orange-50 rounded-lg p-2 text-center">
                      <p className="text-lg font-bold text-orange-700">{persistentStats.totalMissPatterns}</p>
                      <p className="text-[9px] text-orange-600">Miss Patterns</p>
                    </div>
                    <div className="bg-rose-50 rounded-lg p-2 text-center">
                      <p className="text-sm font-bold text-rose-700">{persistentStats.bestSystem || '—'}</p>
                      <p className="text-[9px] text-rose-600">Best System</p>
                    </div>
                  </div>
                  {historicalSpinsLoaded > 0 && (
                    <div className="mt-2 flex items-center gap-2 bg-teal-50 rounded-md p-2">
                      <Timer className="w-3 h-3 text-teal-600 shrink-0" />
                      <span className="text-[10px] text-teal-700">
                        Includes {historicalSpinsLoaded} historical spins loaded from previous sessions
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Dozen Distribution */}
            <Card className="border-gray-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-emerald-600" />
                  Dozen Distribution
                </CardTitle>
              </CardHeader>
              <CardContent className="px-4 pb-4 space-y-3">
                {[1, 2, 3].map(d => {
                  const count = dozenDistribution[d] || 0;
                  const pct = totalDozenSpins > 0 ? (count / totalDozenSpins) * 100 : 0;
                  return (
                    <div key={d} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium">
                          <DozenBadge dozen={d} size="sm" />
                          <span className="ml-2 text-gray-600">{dozenLabel(d)}</span>
                        </span>
                        <span className="text-gray-500">{count} ({pct.toFixed(1)}%)</span>
                      </div>
                      <div className="relative h-3 bg-gray-100 rounded-full overflow-hidden">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${pct}%` }}
                          transition={{ duration: 0.5, ease: 'easeOut' }}
                          className={`absolute inset-y-0 left-0 rounded-full ${dozenColorSolid(d)}`}
                        />
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>

            {/* AI Accuracy Target */}
            <Card className="border-gray-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Target className="w-4 h-4 text-amber-600" />
                  AI Accuracy Target
                </CardTitle>
              </CardHeader>
              <CardContent className="px-4 pb-4">
                <div className="flex items-center justify-center py-4">
                  <div className="text-center">
                    <motion.p
                      key={winRatePercent}
                      initial={{ scale: 0.8 }}
                      animate={{ scale: 1 }}
                      className={`text-5xl font-black ${
                        parseFloat(winRatePercent) >= 66.6 ? 'text-emerald-600'
                        : parseFloat(winRatePercent) >= 50 ? 'text-amber-600'
                        : 'text-rose-600'
                      }`}
                    >
                      {winRatePercent}%
                    </motion.p>
                    <p className="text-xs text-gray-500 mt-2">Target: 66.6%+ (2-dozen coverage)</p>
                    <div className="mt-3 flex items-center justify-center gap-4 text-xs">
                      <span className="text-emerald-600 font-medium">
                        <CheckCircle2 className="w-3 h-3 inline mr-1" />
                        {stats.combined.correct} Wins
                      </span>
                      <span className="text-rose-600 font-medium">
                        <XCircle className="w-3 h-3 inline mr-1" />
                        {stats.combined.total - stats.combined.correct} Losses
                      </span>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* System Comparison */}
            <Card className="border-gray-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Gauge className="w-4 h-4 text-emerald-600" />
                  System Comparison
                </CardTitle>
              </CardHeader>
              <CardContent className="px-4 pb-4">
                <ScrollArea className="max-h-64">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-white">
                      <tr className="border-b border-gray-200">
                        <th className="text-left py-2 px-2 text-xs font-medium text-gray-500">System</th>
                        <th className="text-center py-2 px-2 text-xs font-medium text-gray-500">Total</th>
                        <th className="text-center py-2 px-2 text-xs font-medium text-gray-500">Correct</th>
                        <th className="text-center py-2 px-2 text-xs font-medium text-gray-500">Win Rate</th>
                        <th className="text-center py-2 px-2 text-xs font-medium text-gray-500">Streak</th>
                        <th className="text-center py-2 px-2 text-xs font-medium text-gray-500">Best</th>
                      </tr>
                    </thead>
                    <tbody>
                      {([
                        { name: 'Combined', stat: stats.combined, color: 'bg-emerald-500' },
                        { name: 'System 1', stat: stats.system1, color: 'bg-emerald-400' },
                        { name: 'System 2', stat: stats.system2, color: 'bg-amber-400' },
                        { name: 'System 3', stat: stats.system3, color: 'bg-rose-400' },
                      ]).map(row => (
                        <tr key={row.name} className="border-b border-gray-100">
                          <td className="py-2 px-2 text-xs font-medium">
                            <span className={`inline-block w-2 h-2 rounded-full ${row.color} mr-1.5`} />
                            {row.name}
                          </td>
                          <td className="text-center py-2 px-2 text-xs">{row.stat.total}</td>
                          <td className="text-center py-2 px-2 text-xs">{row.stat.correct}</td>
                          <td className="text-center py-2 px-2 text-xs font-bold">
                            {row.stat.total > 0 ? ((row.stat.correct / row.stat.total) * 100).toFixed(1) + '%' : '—'}
                          </td>
                          <td className="text-center py-2 px-2 text-xs">{row.stat.streak}</td>
                          <td className="text-center py-2 px-2 text-xs font-medium text-amber-600">{row.stat.bestStreak}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollArea>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ---- AI SYSTEMS TAB ---- */}
          <TabsContent value="systems" className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
              {/* Bayesian Engine */}
              <AISystemCard
                icon={Brain}
                title="Bayesian Engine"
                metric={`Evidence: ${bayesianEvidence} observations`}
                status={bayesianEvidence >= 5 ? 'Active' : 'Warming Up'}
                statusColor={bayesianEvidence >= 5 ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}
              />
              {/* Markov Chain */}
              <AISystemCard
                icon={Waves}
                title="Markov Chain"
                metric={`${totalSpins} transitions tracked`}
                status={totalSpins >= 3 ? 'Active' : 'Waiting'}
                statusColor={totalSpins >= 3 ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}
              />
              {/* Gap Analyzer */}
              <AISystemCard
                icon={Filter}
                title="Gap Analyzer"
                metric={`Coldest: D${[1,2,3].sort((a,b) => (dozenDistribution[b]||0) - (dozenDistribution[a]||0))[2] || '-'}`}
                status={totalSpins >= 5 ? 'Active' : 'Waiting'}
                statusColor={totalSpins >= 5 ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}
              />
              {/* Oscillation Detector */}
              <AISystemCard
                icon={Activity}
                title="Oscillation Detector"
                metric="AB/ABA/ABAB patterns"
                status={oscillationDetected ? 'Detected' : 'Scanning'}
                statusColor={oscillationDetected ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}
              />
              {/* Chi-Square */}
              <AISystemCard
                icon={BarChart3}
                title="Chi-Square Test"
                metric="Goodness of fit analysis"
                status={chiSquareSignificant ? 'Significant' : 'Normal'}
                statusColor={chiSquareSignificant ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-500'}
              />
              {/* Entropy */}
              <AISystemCard
                icon={Eye}
                title="Entropy Analyzer"
                metric={`Score: ${entropyScore.toFixed(3)} bits`}
                status={
                  entropyScore < 1.1 ? 'Low Noise'
                  : entropyScore < 1.4 ? 'Medium'
                  : 'High Noise'
                }
                statusColor={
                  entropyScore < 1.1 ? 'bg-emerald-100 text-emerald-700'
                  : entropyScore < 1.4 ? 'bg-amber-100 text-amber-700'
                  : 'bg-rose-100 text-rose-700'
                }
              />
              {/* Meta-Learner */}
              <AISystemCard
                icon={Sparkles}
                title="Meta-Learner"
                metric={`Best: ${metaBestSystem}`}
                status={totalSpins >= 10 ? 'Learning' : 'Collecting'}
                statusColor={totalSpins >= 10 ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}
              />
              {/* Anomaly Detector */}
              <AISystemCard
                icon={AlertCircle}
                title="Anomaly Detector"
                metric="Performance monitoring"
                status={anomalyDetected ? 'ANOMALY' : 'Normal'}
                statusColor={anomalyDetected ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}
              />
            </div>

            {/* Additional System Info */}
            <Card className="border-gray-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-600" />
                  All 19 Active Systems
                </CardTitle>
                <CardDescription className="text-xs">Complete AI prediction subsystem list</CardDescription>
              </CardHeader>
              <CardContent className="px-4 pb-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {[
                    { name: 'BEEM Pattern System', active: true },
                    { name: 'Two-Dozen Pattern', active: true },
                    { name: 'Same-Dozen Pattern', active: true },
                    { name: 'Deep4 Pattern System', active: true },
                    { name: '1st Order Markov Chain', active: totalSpins >= 2 },
                    { name: '2nd Order Markov Chain', active: totalSpins >= 3 },
                    { name: 'Bayesian Inference', active: bayesianEvidence >= 5 },
                    { name: 'Gap Analysis Engine', active: totalSpins >= 3 },
                    { name: 'Streak Detection', active: totalSpins >= 3 },
                    { name: 'Oscillation Detector', active: totalSpins >= 4 },
                    { name: 'Chi-Square Test', active: totalSpins >= 10 },
                    { name: 'Meta-Learner', active: totalSpins >= 5 },
                    { name: 'Ensemble Fusion (Borda)', active: totalSpins >= 3 },
                    { name: 'Entropy Filter', active: totalSpins >= 3 },
                    { name: 'Confidence Calibrator', active: totalSpins >= 5 },
                    { name: 'Anomaly Detector', active: totalSpins >= 10 },
                    { name: 'Noise Reduction Filter', active: totalSpins >= 5 },
                    { name: 'EMA Weights', active: totalSpins >= 2 },
                    { name: 'Recovery Mode', active: totalSpins >= 3 },
                  ].map((sys, idx) => (
                    <div key={idx} className="flex items-center gap-2 py-1 px-2 rounded text-xs">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${sys.active ? 'bg-emerald-500' : 'bg-gray-300'}`} />
                      <span className={sys.active ? 'text-gray-700 font-medium' : 'text-gray-400'}>
                        {sys.name}
                      </span>
                      {sys.active ? (
                        <CheckCircle2 className="w-3 h-3 text-emerald-500 ml-auto shrink-0" />
                      ) : (
                        <Minus className="w-3 h-3 text-gray-300 ml-auto shrink-0" />
                      )}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ---- LEARNING TAB ---- */}
          <TabsContent value="learning" className="space-y-4">
            {/* Session vs Database Comparison */}
            <Card className="border-teal-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-teal-600" />
                  Session vs Database Comparison
                  {historicalSpinsLoaded > 0 && (
                    <Badge className="text-[10px] bg-teal-100 text-teal-700 border border-teal-300 ml-auto">
                      Cross-Session Learning Active
                    </Badge>
                  )}
                </CardTitle>
                <CardDescription className="text-xs">Compare current session data with all-time database totals</CardDescription>
              </CardHeader>
              <CardContent className="px-4 pb-4">
                <div className="grid grid-cols-2 gap-4">
                  {/* Session Column */}
                  <div className="space-y-2">
                    <div className="text-center">
                      <Badge className="text-[10px] bg-emerald-100 text-emerald-700 border border-emerald-200">
                        Current Session
                      </Badge>
                    </div>
                    <div className="bg-emerald-50 rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-emerald-700">{totalSpins}</p>
                      <p className="text-[10px] text-emerald-600">Session Spins</p>
                    </div>
                    <div className="bg-emerald-50 rounded-lg p-2 text-center">
                      <p className="text-sm font-bold text-emerald-700">{stats.combined.total}</p>
                      <p className="text-[10px] text-emerald-600">Session Predictions</p>
                    </div>
                    <div className="bg-emerald-50 rounded-lg p-2 text-center">
                      <p className="text-sm font-bold text-emerald-700">{stats.combined.correct}</p>
                      <p className="text-[10px] text-emerald-600">Session Wins</p>
                    </div>
                    <div className="bg-emerald-50 rounded-lg p-2 text-center">
                      <p className="text-sm font-bold text-emerald-700">
                        {stats.combined.total > 0 ? ((stats.combined.correct / stats.combined.total) * 100).toFixed(1) + '%' : '—'}
                      </p>
                      <p className="text-[10px] text-emerald-600">Session Win Rate</p>
                    </div>
                  </div>
                  {/* Database Column */}
                  <div className="space-y-2">
                    <div className="text-center">
                      <Badge className="text-[10px] bg-purple-100 text-purple-700 border border-purple-200">
                        All Time (DB)
                      </Badge>
                    </div>
                    <div className="bg-purple-50 rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-purple-700">{persistentStats?.totalSpins ?? 0}</p>
                      <p className="text-[10px] text-purple-600">Total Database Spins</p>
                    </div>
                    <div className="bg-purple-50 rounded-lg p-2 text-center">
                      <p className="text-sm font-bold text-purple-700">{persistentStats?.totalPredictions ?? 0}</p>
                      <p className="text-[10px] text-purple-600">Total Predictions</p>
                    </div>
                    <div className="bg-purple-50 rounded-lg p-2 text-center">
                      <p className="text-sm font-bold text-purple-700">{persistentStats?.totalWins ?? 0}</p>
                      <p className="text-[10px] text-purple-600">Total Wins</p>
                    </div>
                    <div className="bg-purple-50 rounded-lg p-2 text-center">
                      <p className="text-sm font-bold text-purple-700">
                        {persistentStats ? (persistentStats.globalWinRate * 100).toFixed(1) + '%' : '—'}
                      </p>
                      <p className="text-[10px] text-purple-600">Global Win Rate</p>
                    </div>
                  </div>
                </div>
                {/* Historical spins loaded indicator */}
                {historicalSpinsLoaded > 0 && (
                  <div className="mt-3 bg-teal-50 rounded-lg p-2 flex items-center gap-2">
                    <Database className="w-4 h-4 text-teal-600 shrink-0" />
                    <span className="text-[10px] text-teal-700 font-medium">
                      {historicalSpinsLoaded} historical spins loaded into engine — Cross-Session Learning is active
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Persistent Stats */}
            <Card className="border-purple-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Database className="w-4 h-4 text-purple-600" />
                  Persistent Database Stats
                  <Badge className="text-[10px] bg-purple-100 text-purple-700 border border-purple-200 ml-auto">
                    Survives Restart
                  </Badge>
                </CardTitle>
                <CardDescription className="text-xs">All data saved to SQLite database — survives server restart & new sessions</CardDescription>
              </CardHeader>
              <CardContent className="px-4 pb-4">
                {persistentStats ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="bg-purple-50 rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-purple-700">{persistentStats.totalSpins}</p>
                      <p className="text-[10px] text-purple-600">All-Time Spins</p>
                    </div>
                    <div className="bg-emerald-50 rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-emerald-700">{persistentStats.totalWins}</p>
                      <p className="text-[10px] text-emerald-600">All-Time Wins</p>
                    </div>
                    <div className="bg-rose-50 rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-rose-700">{persistentStats.totalMisses}</p>
                      <p className="text-[10px] text-rose-600">All-Time Misses</p>
                    </div>
                    <div className="bg-amber-50 rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-amber-700">{(persistentStats.globalWinRate * 100).toFixed(1)}%</p>
                      <p className="text-[10px] text-amber-600">Global Win Rate</p>
                    </div>
                    <div className="bg-blue-50 rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-blue-700">{persistentStats.totalPatternsLearned}</p>
                      <p className="text-[10px] text-blue-600">Patterns Learned</p>
                    </div>
                    <div className="bg-orange-50 rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-orange-700">{persistentStats.totalMissPatterns}</p>
                      <p className="text-[10px] text-orange-600">Miss Patterns Tracked</p>
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-4 text-gray-400 text-sm">
                    Enter numbers to start building persistent learning data
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Miss Prevention System */}
            <Card className="border-orange-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-orange-600" />
                  Miss Pattern Prevention
                  <Badge className="text-[10px] bg-orange-100 text-orange-700 border border-orange-200 ml-auto">
                    Learns from Mistakes
                  </Badge>
                </CardTitle>
                <CardDescription className="text-xs">AI analyzes WHY misses happen and generates rules to prevent them</CardDescription>
              </CardHeader>
              <CardContent className="px-4 pb-4 space-y-3">
                {learningInsights ? (
                  <>
                    {/* Dozen Blacklist/Boost */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-rose-50 rounded-lg p-3">
                        <p className="text-[10px] font-bold text-rose-600 uppercase mb-2">Dozens to AVOID</p>
                        {learningInsights.dozenBlacklist.length > 0 ? (
                          <div className="flex gap-2">
                            {learningInsights.dozenBlacklist.map(d => (
                              <span key={d} className="px-3 py-1.5 rounded-lg bg-rose-200 text-rose-800 text-sm font-bold">D{d}</span>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-rose-400">No blacklist yet</p>
                        )}
                      </div>
                      <div className="bg-emerald-50 rounded-lg p-3">
                        <p className="text-[10px] font-bold text-emerald-600 uppercase mb-2">Dozens to BOOST</p>
                        {learningInsights.dozenBoost.length > 0 ? (
                          <div className="flex gap-2">
                            {learningInsights.dozenBoost.map(d => (
                              <span key={d} className="px-3 py-1.5 rounded-lg bg-emerald-200 text-emerald-800 text-sm font-bold">D{d}</span>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-emerald-400">No boost yet</p>
                        )}
                      </div>
                    </div>

                    {/* Confidence Adjustment */}
                    <div className="bg-gray-50 rounded-lg p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-gray-600 font-medium">Confidence Adjustment</span>
                        <span className={`text-sm font-bold ${learningInsights.confidenceAdjustment < 0 ? 'text-rose-600' : learningInsights.confidenceAdjustment > 0 ? 'text-emerald-600' : 'text-gray-600'}`}>
                          {learningInsights.confidenceAdjustment > 0 ? '+' : ''}{(learningInsights.confidenceAdjustment * 100).toFixed(0)}%
                        </span>
                      </div>
                      <p className="text-[10px] text-gray-500 mt-1">
                        {learningInsights.confidenceAdjustment < -0.05 ? 'Losing streak — AI is being more cautious' : learningInsights.confidenceAdjustment > 0.05 ? 'Winning trend — AI confidence boosted' : 'Normal confidence levels'}
                      </p>
                    </div>

                    {/* Prevention Rules */}
                    {learningInsights.preventionRules.length > 0 && (
                      <div className="bg-orange-50 rounded-lg p-3">
                        <p className="text-[10px] font-bold text-orange-600 uppercase mb-2">Active Prevention Rules</p>
                        <div className="space-y-2">
                          {learningInsights.preventionRules.map((rule, idx) => (
                            <div key={idx} className="bg-white rounded-md p-2 text-xs">
                              <div className="flex items-center justify-between mb-1">
                                <span className="font-medium text-orange-700">Rule #{idx + 1}</span>
                                <Badge className="text-[9px] bg-orange-100 text-orange-700">{(rule.confidence * 100).toFixed(0)}% conf</Badge>
                              </div>
                              <p className="text-[10px] text-gray-600">IF: {rule.condition}</p>
                              <p className="text-[10px] text-orange-700 font-medium">THEN: {rule.action}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Stats summary */}
                    <div className="flex gap-3 text-center">
                      <div className="flex-1 bg-purple-50 rounded-lg p-2">
                        <p className="text-lg font-bold text-purple-700">{learningInsights.totalPatterns}</p>
                        <p className="text-[10px] text-purple-600">Patterns</p>
                      </div>
                      <div className="flex-1 bg-orange-50 rounded-lg p-2">
                        <p className="text-lg font-bold text-orange-700">{learningInsights.totalMissPatterns}</p>
                        <p className="text-[10px] text-orange-600">Miss Types</p>
                      </div>
                      <div className="flex-1 bg-blue-50 rounded-lg p-2">
                        <p className="text-lg font-bold text-blue-700">{learningInsights.preventionRules.length}</p>
                        <p className="text-[10px] text-blue-600">Rules</p>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="text-center py-4 text-gray-400 text-sm">
                    Enter numbers to start learning from patterns
                  </div>
                )}
              </CardContent>
            </Card>

            {/* How It Works */}
            <Card className="border-gray-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-gray-600" />
                  How Learning Works
                </CardTitle>
              </CardHeader>
              <CardContent className="px-4 pb-4">
                <div className="space-y-2 text-xs text-gray-600">
                  <div className="flex gap-2 items-start">
                    <span className="bg-emerald-100 text-emerald-700 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-bold shrink-0">1</span>
                    <p><strong>Save</strong> — Each spin & prediction permanently saved to SQLite database</p>
                  </div>
                  <div className="flex gap-2 items-start">
                    <span className="bg-amber-100 text-amber-700 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-bold shrink-0">2</span>
                    <p><strong>Track</strong> — When prediction MISS, AI records: which context, which pattern, why it failed</p>
                  </div>
                  <div className="flex gap-2 items-start">
                    <span className="bg-orange-100 text-orange-700 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-bold shrink-0">3</span>
                    <p><strong>Analyze</strong> — Miss patterns analyzed to generate Prevention Rules</p>
                  </div>
                  <div className="flex gap-2 items-start">
                    <span className="bg-rose-100 text-rose-700 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-bold shrink-0">4</span>
                    <p><strong>Prevent</strong> — Same context again? AI knows which dozens to AVOID and BOOST</p>
                  </div>
                  <div className="flex gap-2 items-start">
                    <span className="bg-purple-100 text-purple-700 rounded-full w-5 h-5 flex items-center justify-center text-[10px] font-bold shrink-0">5</span>
                    <p><strong>Persist</strong> — Server restart or new session? Database remembers everything</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ---- SETTINGS TAB ---- */}
          <TabsContent value="settings" className="space-y-4">
            {/* Cross-Session / Reload History */}
            <Card className="border-teal-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-teal-600" />
                  Cross-Session Learning
                  {historicalSpinsLoaded > 0 ? (
                    <Badge className="text-[10px] bg-teal-100 text-teal-700 border border-teal-300 ml-auto">
                      Active
                    </Badge>
                  ) : (
                    <Badge className="text-[10px] bg-gray-100 text-gray-500 border border-gray-200 ml-auto">
                      No History
                    </Badge>
                  )}
                </CardTitle>
                <CardDescription className="text-xs">
                  Reload historical spins from previous sessions to enhance AI predictions
                </CardDescription>
              </CardHeader>
              <CardContent className="px-4 pb-4 space-y-3">
                <div className="flex items-center gap-3 bg-teal-50 rounded-lg p-3">
                  <Database className="w-5 h-5 text-teal-600 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-teal-700">Historical spins loaded: {historicalSpinsLoaded}</p>
                    <p className="text-[10px] text-teal-600">These spins are replayed through the AI engine for better predictions</p>
                  </div>
                </div>
                <Button
                  onClick={loadHistory}
                  disabled={loadingHistory}
                  className="w-full bg-teal-600 hover:bg-teal-700 text-white"
                  size="sm"
                >
                  {loadingHistory ? (
                    <>
                      <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
                      Loading History...
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3 h-3 mr-1" />
                      Reload History from Database
                    </>
                  )}
                </Button>
                {loadHistoryResult && (
                  <div className={`rounded-lg p-3 ${loadHistoryResult.success ? 'bg-emerald-50 border border-emerald-200' : 'bg-rose-50 border border-rose-200'}`}>
                    {loadHistoryResult.success ? (
                      <div className="flex items-center gap-2 text-xs">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span className="text-emerald-700 font-medium">
                          Loaded {loadHistoryResult.spinsLoaded} spins from history
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-xs">
                          <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          <span className="text-rose-700">{loadHistoryResult.error || 'Failed to load history'}</span>
                        </div>
                        {(loadHistoryResult.error?.includes('table') || loadHistoryResult.error?.includes('schema') || loadHistoryResult.error?.includes('Database')) && (
                          <Button
                            onClick={setupDatabase}
                            disabled={loadingSetupDb}
                            className="w-full bg-amber-600 hover:bg-amber-700 text-white"
                            size="sm"
                          >
                            {loadingSetupDb ? (
                              <>
                                <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
                                Setting up...
                              </>
                            ) : (
                              <>
                                <ShieldCheck className="w-3 h-3 mr-1" />
                                Setup Database Tables
                              </>
                            )}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {setupDbResult && (
                  <div className={`rounded-lg p-3 ${setupDbResult.success ? 'bg-emerald-50 border border-emerald-200' : 'bg-rose-50 border border-rose-200'}`}>
                    {setupDbResult.success ? (
                      <div className="flex items-center gap-2 text-xs">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span className="text-emerald-700 font-medium">{setupDbResult.message || 'Database setup complete!'}</span>
                      </div>
                    ) : (
                      <div className="space-y-1 text-xs">
                        <div className="flex items-center gap-2">
                          <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          <span className="text-rose-700">{setupDbResult.error}</span>
                        </div>
                        {setupDbResult.hint && (
                          <p className="text-rose-600 ml-6 text-[10px]">{setupDbResult.hint}</p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* XGBoost Server Configuration */}
            <Card className="border-gray-200 shadow-sm">
              <CardHeader className="pb-2 pt-4 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Server className="w-4 h-4 text-emerald-600" />
                  XGBoost AI Server Configuration
                  {/* Connection indicator */}
                  {xgboostStatus?.status === 'ok' ? (
                    <Badge className="text-[10px] bg-emerald-100 text-emerald-700 border border-emerald-300 ml-auto">
                      <Wifi className="w-3 h-3 mr-1" />Connected
                    </Badge>
                  ) : xgboostStatus ? (
                    <Badge className="text-[10px] bg-rose-100 text-rose-700 border border-rose-300 ml-auto">
                      <WifiOff className="w-3 h-3 mr-1" />Disconnected
                    </Badge>
                  ) : (
                    <Badge className="text-[10px] bg-gray-100 text-gray-500 border border-gray-200 ml-auto">
                      Not Tested
                    </Badge>
                  )}
                </CardTitle>
                <CardDescription className="text-xs">
                  Connect to Python XGBoost service for ML-powered predictions
                </CardDescription>
              </CardHeader>
              <CardContent className="px-4 pb-4 space-y-4">
                {/* Server URL Input */}
                <div className="space-y-2">
                  <label className="text-xs font-medium text-gray-700">Server URL</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={xgboostServerUrl}
                      onChange={e => setXgboostServerUrl(e.target.value)}
                      placeholder="http://localhost:3030"
                      className="flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                    <Button
                      onClick={testConnection}
                      disabled={testingConnection || !xgboostServerUrl}
                      variant="outline"
                      size="sm"
                      className="border-emerald-300 text-emerald-600 hover:bg-emerald-50"
                    >
                      {testingConnection ? (
                        <>
                          <div className="w-3 h-3 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin mr-1" />
                          Testing
                        </>
                      ) : (
                        <>
                          <Wifi className="w-3 h-3 mr-1" />
                          Test Connection
                        </>
                      )}
                    </Button>
                  </div>
                  <p className="text-[10px] text-gray-400">
                    Run start.bat or start.sh in mini-services/xgboost-service/ to start the Python server
                  </p>
                </div>

                {/* Connection Status & Model Info */}
                {xgboostStatus && (
                  <div className={`rounded-lg p-3 ${xgboostStatus.status === 'ok' ? 'bg-emerald-50 border border-emerald-200' : 'bg-rose-50 border border-rose-200'}`}>
                    <div className="flex items-center gap-2 mb-2">
                      {xgboostStatus.status === 'ok' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-600" />
                      )}
                      <span className={`text-sm font-semibold ${xgboostStatus.status === 'ok' ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {xgboostStatus.status === 'ok' ? 'Connected' : 'Connection Failed'}
                      </span>
                    </div>
                    {xgboostStatus.model && (
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs mt-2">
                        <div className="flex justify-between">
                          <span className="text-gray-500">Model Trained</span>
                          <span className="font-medium">{(xgboostStatus.model as Record<string, unknown>).is_trained ? 'Yes' : 'No'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">Version</span>
                          <span className="font-medium">{(xgboostStatus.model as Record<string, unknown>).model_version as string}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">Accuracy</span>
                          <span className="font-medium">{(xgboostStatus.model as Record<string, unknown>).training_accuracy ? `${((xgboostStatus.model as Record<string, unknown>).training_accuracy as number * 100).toFixed(1)}%` : 'N/A'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">Training Spins</span>
                          <span className="font-medium">{((xgboostStatus.model as Record<string, unknown>).training_spins as number) || 0}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">XGBoost Available</span>
                          <span className="font-medium">{xgboostStatus.xgboost_available ? 'Yes' : 'No'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">Features</span>
                          <span className="font-medium">{((xgboostStatus.model as Record<string, unknown>).feature_count as number) || 0}</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Enable/Disable Toggle */}
                <div className="flex items-center justify-between py-2 border-t border-gray-100">
                  <div>
                    <p className="text-sm font-medium flex items-center gap-2">
                      Enable XGBoost AI Predictions
                      {xgboostEnabled ? (
                        <Badge className="text-[9px] bg-emerald-100 text-emerald-700">ON</Badge>
                      ) : (
                        <Badge className="text-[9px] bg-gray-100 text-gray-500">OFF</Badge>
                      )}
                    </p>
                    <p className="text-[10px] text-gray-400">Use Python XGBoost model alongside built-in 19 systems</p>
                  </div>
                  <button
                    onClick={() => setXgboostEnabled(!xgboostEnabled)}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                      xgboostEnabled ? 'bg-emerald-500' : 'bg-gray-300'
                    }`}
                  >
                    <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      xgboostEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`} />
                  </button>
                </div>

                {/* Save Button */}
                <Button
                  onClick={saveSettings}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white"
                  size="sm"
                >
                  Save Settings
                </Button>

                {/* Train Model Section */}
                <div className="border-t border-gray-100 pt-4 space-y-3">
                  <div className="bg-amber-50 rounded-lg p-3 border border-amber-200">
                    <p className="text-sm font-semibold flex items-center gap-2">
                      <Brain className="w-4 h-4 text-amber-600" />
                      Train XGBoost Model
                    </p>
                    <p className="text-[10px] text-amber-700 mt-1">
                      Train the model using historical spins from the database. More spins = better learning! Requires 20+ spins.
                    </p>
                  </div>

                  {/* Training Spin Count Selector */}
                  <div className="bg-gray-50 rounded-lg p-3 border border-gray-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
                        <Timer className="w-3.5 h-3.5 text-gray-500" />
                        Training Spins
                      </p>
                      <Badge className={`text-[10px] ${
                        trainingSpinCount === 0 
                          ? 'bg-emerald-100 text-emerald-700 border border-emerald-300' 
                          : 'bg-amber-100 text-amber-700 border border-amber-300'
                      }`}>
                        {trainingSpinCount === 0 ? 'ALL Spins (Unlimited)' : `${trainingSpinCount.toLocaleString()} Spins`}
                      </Badge>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[
                        { value: 0, label: 'ALL' },
                        { value: 5000, label: '5K' },
                        { value: 10000, label: '10K' },
                        { value: 20000, label: '20K' },
                      ].map(opt => (
                        <button
                          key={opt.value}
                          onClick={() => setTrainingSpinCount(opt.value)}
                          className={`px-2 py-1.5 rounded-md text-[10px] font-bold transition-all ${
                            trainingSpinCount === opt.value
                              ? 'bg-emerald-500 text-white shadow-sm'
                              : 'bg-white text-gray-600 border border-gray-200 hover:border-emerald-300 hover:bg-emerald-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[
                        { value: 50000, label: '50K' },
                        { value: 100000, label: '100K' },
                        { value: 500000, label: '500K' },
                        { value: 1000000, label: '1M' },
                      ].map(opt => (
                        <button
                          key={opt.value}
                          onClick={() => setTrainingSpinCount(opt.value)}
                          className={`px-2 py-1.5 rounded-md text-[10px] font-bold transition-all ${
                            trainingSpinCount === opt.value
                              ? 'bg-emerald-500 text-white shadow-sm'
                              : 'bg-white text-gray-600 border border-gray-200 hover:border-emerald-300 hover:bg-emerald-50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <p className="text-[9px] text-gray-400">
                      💡 ALL = ডাটাবেসে যত spins আছে সব দিয়ে train হবে। বেশি data = ভালো accuracy!
                    </p>
                  </div>

                  <Button
                    onClick={trainXGBoost}
                    disabled={xgboostTraining || !xgboostServerUrl}
                    className="w-full bg-amber-600 hover:bg-amber-700 text-white"
                    size="sm"
                  >
                    {xgboostTraining ? (
                      <>
                        <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
                        Training Model...
                      </>
                    ) : (
                      <>
                        <Zap className="w-3 h-3 mr-1" />
                        Train Model Now ({trainingSpinCount === 0 ? 'ALL Spins' : `${trainingSpinCount.toLocaleString()} Spins`})
                      </>
                    )}
                  </Button>

                  {/* Training Result */}
                  {xgboostTrainResult && (
                    <div className={`rounded-lg p-3 ${xgboostTrainResult.success ? 'bg-emerald-50 border border-emerald-200' : 'bg-rose-50 border border-rose-200'}`}>
                      {xgboostTrainResult.success ? (
                        <div className="text-xs space-y-1">
                          <p className="font-semibold text-emerald-700 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />Training Successful!
                          </p>
                          <p>Accuracy: {((xgboostTrainResult.accuracy || 0) * 100).toFixed(1)}%</p>
                          <p>Training spins: {xgboostTrainResult.trainingSpins?.toLocaleString() || 'N/A'}</p>
                        </div>
                      ) : (
                        <p className="text-xs text-rose-700">{xgboostTrainResult.error || 'Training failed'}</p>
                      )}
                    </div>
                  )}
                </div>

                {/* How to Setup */}
                <div className="border-t border-gray-100 pt-4">
                  <p className="text-xs font-semibold text-gray-600 mb-2">Setup Instructions:</p>
                  <div className="space-y-1.5 text-[10px] text-gray-500">
                    <div className="flex gap-2 items-start">
                      <span className="bg-emerald-100 text-emerald-700 rounded-full w-4 h-4 flex items-center justify-center text-[9px] font-bold shrink-0">1</span>
                      <p>Navigate to <code className="bg-gray-100 px-1 rounded">mini-services/xgboost-service/</code></p>
                    </div>
                    <div className="flex gap-2 items-start">
                      <span className="bg-amber-100 text-amber-700 rounded-full w-4 h-4 flex items-center justify-center text-[9px] font-bold shrink-0">2</span>
                      <p>Run <code className="bg-gray-100 px-1 rounded">start.bat</code> (Windows) or <code className="bg-gray-100 px-1 rounded">start.sh</code> (Linux/Mac)</p>
                    </div>
                    <div className="flex gap-2 items-start">
                      <span className="bg-orange-100 text-orange-700 rounded-full w-4 h-4 flex items-center justify-center text-[9px] font-bold shrink-0">3</span>
                      <p>Copy the server URL (e.g., http://localhost:3030) and paste above</p>
                    </div>
                    <div className="flex gap-2 items-start">
                      <span className="bg-rose-100 text-rose-700 rounded-full w-4 h-4 flex items-center justify-center text-[9px] font-bold shrink-0">4</span>
                      <p>Click &quot;Test Connection&quot; to verify, then &quot;Save Settings&quot;</p>
                    </div>
                    <div className="flex gap-2 items-start">
                      <span className="bg-purple-100 text-purple-700 rounded-full w-4 h-4 flex items-center justify-center text-[9px] font-bold shrink-0">5</span>
                      <p>After 20+ spins, click &quot;Train Model Now&quot; to train XGBoost</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Persistent Database Stats */}
            {persistentStats && (
              <Card className="border-gray-200 shadow-sm">
                <CardHeader className="pb-2 pt-4 px-4">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Database className="w-4 h-4 text-purple-600" />
                    Database Statistics (Persistent)
                  </CardTitle>
                  <CardDescription className="text-xs">All data permanently saved in SQLite</CardDescription>
                </CardHeader>
                <CardContent className="px-4 pb-4">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="bg-gray-50 rounded-lg p-3 text-center">
                      <p className="text-lg font-bold text-emerald-600">{persistentStats.totalSpins}</p>
                      <p className="text-[10px] text-gray-500">Total Spins</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3 text-center">
                      <p className="text-lg font-bold text-amber-600">{persistentStats.totalPredictions}</p>
                      <p className="text-[10px] text-gray-500">Predictions</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3 text-center">
                      <p className="text-lg font-bold text-emerald-600">{persistentStats.totalWins}</p>
                      <p className="text-[10px] text-gray-500">Wins</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3 text-center">
                      <p className="text-lg font-bold text-rose-600">{persistentStats.totalMisses}</p>
                      <p className="text-[10px] text-gray-500">Misses</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3 text-center">
                      <p className="text-lg font-bold text-purple-600">{(persistentStats.globalWinRate * 100).toFixed(1)}%</p>
                      <p className="text-[10px] text-gray-500">Global Win Rate</p>
                    </div>
                    <div className="bg-gray-50 rounded-lg p-3 text-center">
                      <p className="text-lg font-bold text-gray-600">{persistentStats.totalPatternsLearned}</p>
                      <p className="text-[10px] text-gray-500">Patterns Learned</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </TabsContent>
        </Tabs>
      </main>

      {/* ===================== FOOTER ===================== */}
      <footer className="border-t bg-white border-gray-200 mt-auto">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
          <p className="text-xs text-gray-400">
            Danger Dozen v4.0 — 22 AI Systems + DB + XGBoost
          </p>
          <div className="flex items-center gap-2">
            <Badge className="text-[10px] bg-emerald-100 text-emerald-700 border border-emerald-200">
              <Zap className="w-2.5 h-2.5 mr-0.5" />
              22 Active
            </Badge>
            <Badge className="text-[10px] bg-purple-100 text-purple-700 border border-purple-200">
              <Database className="w-2.5 h-2.5 mr-0.5" />
              DB
            </Badge>
          </div>
        </div>
      </footer>
    </div>
  );
}
