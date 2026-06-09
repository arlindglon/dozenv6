// Danger Dozen Pattern Engine - Smart + MISS Prediction System
// 12 patterns, Smart Mode (75%+ win), MISS Mode (reverse bet 3x)

// ============================================================
// Helper Functions
// ============================================================

export function getDozen(n: number): number {
  if (n === 0) return 0;
  if (n >= 1 && n <= 12) return 1;
  if (n >= 13 && n <= 24) return 2;
  if (n >= 25 && n <= 36) return 3;
  return 0;
}

export function isRed(n: number): boolean {
  return [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36].includes(n);
}

export function isBlack(n: number): boolean {
  return [2, 4, 6, 8, 10, 11, 13, 15, 17, 20, 22, 24, 26, 28, 29, 31, 33, 35].includes(n);
}

const isD1 = (n: number) => n > 0 && n < 13;
const isD2 = (n: number) => n > 12 && n < 25;
const isD3 = (n: number) => n > 24 && n < 37;

// Get the single opposite dozen (the one NOT in the array)
function getOppositeDozen(dozens: number[]): number {
  const all = [1, 2, 3];
  return all.find(d => !dozens.includes(d))!;
}

// ============================================================
// Pattern Definitions (12 patterns from original PHP)
// ============================================================

export interface PatternDef {
  id: string;
  name: string;
  code: string;
  triggerDesc: string;
  predictionLabel: string;
  predictionDozens: number[];
  check: (n6: number, n5: number) => boolean;
}

export const PATTERNS: PatternDef[] = [
  { id: 'p1', name: 'Pattern 1', code: 'new', triggerDesc: 'D1 → D2', predictionLabel: '1st and 2nd', predictionDozens: [1, 2], check: (n6, n5) => isD1(n6) && isD2(n5) },
  { id: 'p2', name: 'Pattern 2', code: 'i', triggerDesc: 'D2 → D3', predictionLabel: '2nd and 3rd', predictionDozens: [2, 3], check: (n6, n5) => isD2(n6) && isD3(n5) },
  { id: 'p3', name: 'Pattern 3', code: 'j', triggerDesc: 'D1 → D3', predictionLabel: '1st and 3rd', predictionDozens: [1, 3], check: (n6, n5) => isD1(n6) && isD3(n5) },
  { id: 'p4', name: 'Pattern 4', code: 'k', triggerDesc: 'D3 → D2', predictionLabel: '2nd and 3rd', predictionDozens: [2, 3], check: (n6, n5) => isD3(n6) && isD2(n5) },
  { id: 'p5', name: 'Pattern 5', code: 'll', triggerDesc: 'D3 → D1', predictionLabel: '1st and 3rd', predictionDozens: [1, 3], check: (n6, n5) => isD3(n6) && isD1(n5) },
  { id: 'p6', name: 'Pattern 6', code: 'm', triggerDesc: 'D2 → D1', predictionLabel: '1st and 2nd', predictionDozens: [1, 2], check: (n6, n5) => isD2(n6) && isD1(n5) },
  { id: 'p7', name: 'Pattern 7', code: 'n', triggerDesc: 'D1 → D1', predictionLabel: '1st and 2nd', predictionDozens: [1, 2], check: (n6, n5) => isD1(n6) && isD1(n5) },
  { id: 'p8', name: 'Pattern 8', code: 'o', triggerDesc: 'D2 → D2', predictionLabel: '2nd and 3rd', predictionDozens: [2, 3], check: (n6, n5) => isD2(n6) && isD2(n5) },
  { id: 'p9', name: 'Pattern 9', code: 'p', triggerDesc: 'D1 → D1', predictionLabel: '1st and 3rd', predictionDozens: [1, 3], check: (n6, n5) => isD1(n6) && isD1(n5) },
  { id: 'p10', name: 'Pattern 10', code: 'q', triggerDesc: 'D3 → D3', predictionLabel: '2nd and 3rd', predictionDozens: [2, 3], check: (n6, n5) => isD3(n6) && isD3(n5) },
  { id: 'p11', name: 'Pattern 11', code: 'r', triggerDesc: 'D3 → D3', predictionLabel: '1st and 3rd', predictionDozens: [1, 3], check: (n6, n5) => isD3(n6) && isD3(n5) },
  { id: 'p12', name: 'Pattern 12', code: 's', triggerDesc: 'D2 → D2', predictionLabel: '1st and 2nd', predictionDozens: [1, 2], check: (n6, n5) => isD2(n6) && isD2(n5) },
];

// ============================================================
// Types
// ============================================================

export interface HistoryEntry {
  id: number;
  result: string;
  triggerNumber: number;
  isWin: boolean | null;
  score: number;
  patternCode: string;
  predictedDozens: number[];
  confidence: number;
  mode: 'normal' | 'miss';
}

export interface PatternStats {
  wins: number;
  losses: number;
  total: number;
  winRate: number;
}

interface PredictionResult {
  label: string;
  code: string;
  dozens: number[];
  patternId: string;
  confidence: number;
  mode: 'normal' | 'miss';
}

// ============================================================
// Engine
// ============================================================

export class PatternEngine {
  private spins: number[] = [];
  private history: HistoryEntry[] = [];
  private counter = 0;
  private score = 0;
  private wins = 0;
  private losses = 0;
  private currentPrediction: PredictionResult | null = null;
  private enabledPatterns: Set<string> = new Set(PATTERNS.map(p => p.id));
  private smartMode: boolean = true;
  private missMode: boolean = false;
  private patternStats: Map<string, { wins: number; losses: number }> = new Map();

  constructor() {
    for (const p of PATTERNS) {
      this.patternStats.set(p.id, { wins: 0, losses: 0 });
    }
  }

  // ---- Getters ----
  getSpins(): number[] { return [...this.spins]; }
  getHistory(): HistoryEntry[] { return [...this.history]; }
  getScore(): number { return this.score; }
  getWins(): number { return this.wins; }
  getLosses(): number { return this.losses; }
  getCurrentPrediction() { return this.currentPrediction; }
  getEnabledPatterns(): string[] { return [...this.enabledPatterns]; }
  getSmartMode(): boolean { return this.smartMode; }
  getMissMode(): boolean { return this.missMode; }

  getPatternStates(): Record<string, boolean> {
    const states: Record<string, boolean> = {};
    for (const p of PATTERNS) states[p.id] = this.enabledPatterns.has(p.id);
    return states;
  }

  getPatternStats(): Record<string, PatternStats> {
    const stats: Record<string, PatternStats> = {};
    for (const p of PATTERNS) {
      const s = this.patternStats.get(p.id)!;
      const total = s.wins + s.losses;
      stats[p.id] = { wins: s.wins, losses: s.losses, total, winRate: total > 0 ? Math.round((s.wins / total) * 100) : 0 };
    }
    return stats;
  }

  // ---- Mode Toggles ----
  setSmartMode(enabled: boolean) {
    this.smartMode = enabled;
    this.reevaluatePrediction();
    return { smartMode: this.smartMode, currentPrediction: this.currentPrediction, history: this.history };
  }

  setMissMode(enabled: boolean) {
    this.missMode = enabled;
    this.reevaluatePrediction();
    return { missMode: this.missMode, currentPrediction: this.currentPrediction, history: this.history };
  }

  // ---- Pattern Toggle ----
  togglePattern(id: string) {
    const wasEnabled = this.enabledPatterns.has(id);
    if (wasEnabled) this.enabledPatterns.delete(id);
    else this.enabledPatterns.add(id);
    this.reevaluatePrediction();
    return { enabled: !wasEnabled, patternStates: this.getPatternStates(), currentPrediction: this.currentPrediction, history: this.history, patternStats: this.getPatternStats() };
  }

  setAllPatterns(enabled: boolean) {
    if (enabled) for (const p of PATTERNS) this.enabledPatterns.add(p.id);
    else this.enabledPatterns.clear();
    this.reevaluatePrediction();
    return { patternStates: this.getPatternStates(), currentPrediction: this.currentPrediction, history: this.history, patternStats: this.getPatternStats() };
  }

  // ---- Scoring Logic ----
  private scoreCandidate(pattern: PatternDef, n1: number): number {
    let score = 65;

    const stats = this.patternStats.get(pattern.id)!;
    const total = stats.wins + stats.losses;

    if (this.missMode) {
      // MISS MODE: higher score = more likely to MISS
      if (total >= 5) {
        // Miss rate as confidence
        const missRate = stats.losses / total;
        score = Math.round(missRate * 100);
      } else if (total >= 3) {
        const missRate = stats.losses / total;
        score = Math.round(35 * 0.5 + missRate * 100 * 0.5);
      } else {
        score = 35; // base miss probability
      }

      // Factor: Recent numbers AGAINST predicted dozens (good for miss)
      if (this.spins.length >= 4) {
        const recent = this.spins.slice(-6);
        let against = 0;
        for (const n of recent) {
          const d = getDozen(n);
          if (d !== 0 && !pattern.predictionDozens.includes(d)) against++;
        }
        const againstRate = against / recent.length;
        if (againstRate >= 0.5) score = Math.min(97, score + 10);
        else if (againstRate >= 0.33) score = Math.min(95, score + 5);
        else if (againstRate < 0.17) score = Math.max(20, score - 15);
      }

      // Factor: Last 3 numbers streak AGAINST prediction (good for miss)
      if (this.spins.length >= 3) {
        const last3 = this.spins.slice(-3).map(n => getDozen(n)).filter(d => d !== 0);
        if (last3.length >= 2) {
          const allAgainst = last3.every(d => !pattern.predictionDozens.includes(d));
          if (allAgainst) score = Math.min(97, score + 8);
        }
      }

      // Zero bonus in miss mode (zero always misses all dozen predictions)
      if (n1 === 0) score = Math.min(97, score + 15);

    } else {
      // NORMAL MODE: higher score = more likely to WIN
      if (total >= 5) {
        const wr = stats.wins / total;
        score = Math.round(wr * 100);
      } else if (total >= 3) {
        const wr = stats.wins / total;
        score = Math.round(65 * 0.5 + wr * 100 * 0.5);
      }

      // Recent dozen frequency support
      if (this.spins.length >= 4) {
        const recent = this.spins.slice(-6);
        let matches = 0;
        for (const n of recent) {
          if (pattern.predictionDozens.includes(getDozen(n))) matches++;
        }
        const supportRate = matches / recent.length;
        if (supportRate >= 0.6) score = Math.min(97, score + 8);
        else if (supportRate >= 0.4) score = Math.min(95, score + 3);
        else if (supportRate < 0.2) score = Math.max(20, score - 15);
      }

      // Streak analysis
      if (this.spins.length >= 3) {
        const last3 = this.spins.slice(-3).map(n => getDozen(n)).filter(d => d !== 0);
        if (last3.length >= 2) {
          const allInPrediction = last3.every(d => pattern.predictionDozens.includes(d));
          if (allInPrediction) score = Math.min(97, score + 5);
        }
      }

      // Zero penalty
      if (n1 === 0) score = Math.max(30, score - 10);
    }

    return score;
  }

  // ---- Predict ----
  private smartPredict(): PredictionResult | null {
    if (this.spins.length < 2) return null;

    const n1 = this.spins[this.spins.length - 1];
    const n2 = this.spins[this.spins.length - 2];

    const candidates: { pattern: PatternDef; score: number }[] = [];

    for (const p of PATTERNS) {
      if (!this.enabledPatterns.has(p.id)) continue;
      if (!p.check(n1, n2)) continue;
      const score = this.scoreCandidate(p, n1);
      candidates.push({ pattern: p, score });
    }

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];

    // Smart Mode threshold (after 8 spins)
    if (this.smartMode && this.spins.length >= 8 && best.score < 75) {
      return null;
    }

    if (this.missMode) {
      // MISS MODE: predict the OPPOSITE dozen
      const oppositeDozen = getOppositeDozen(best.pattern.predictionDozens);
      const dozenLabels: Record<number, string> = { 1: '1st Dozen', 2: '2nd Dozen', 3: '3rd Dozen' };
      return {
        label: `MISS → ${dozenLabels[oppositeDozen]}`,
        code: best.pattern.code,
        dozens: [oppositeDozen],
        patternId: best.pattern.id,
        confidence: best.score,
        mode: 'miss',
      };
    }

    return {
      label: best.pattern.predictionLabel,
      code: best.pattern.code,
      dozens: best.pattern.predictionDozens,
      patternId: best.pattern.id,
      confidence: best.score,
      mode: 'normal',
    };
  }

  // ---- Re-evaluate ----
  private reevaluatePrediction(): void {
    this.currentPrediction = this.smartPredict();
    if (this.history.length > 0) {
      const last = this.history[this.history.length - 1];
      if (last.isWin === null) {
        if (this.currentPrediction) {
          last.result = `${this.currentPrediction.label} (${this.currentPrediction.code})`;
          last.patternCode = this.currentPrediction.code;
          last.predictedDozens = this.currentPrediction.dozens;
          last.confidence = this.currentPrediction.confidence;
          last.mode = this.currentPrediction.mode;
        } else {
          last.result = 'wait';
          last.patternCode = 'wait';
          last.predictedDozens = [];
          last.confidence = 0;
          last.mode = this.missMode ? 'miss' : 'normal';
        }
      }
    }
  }

  // ---- Add Spin ----
  addSpin(number: number) {
    let previousResult: { isWin: boolean; result: string; triggerNumber: number } | undefined;

    if (this.currentPrediction) {
      const dozen = getDozen(number);
      let isWin: boolean;

      if (this.currentPrediction.mode === 'miss') {
        // MISS MODE: win if number is NOT in original predicted dozens (i.e. in opposite dozen)
        if (dozen === 0) {
          isWin = false; // zero always loses
        } else {
          isWin = !this.currentPrediction.dozens.includes(dozen); // Wait, dozens already contains opposite
          // Actually in miss mode, dozens = [opposite], so isWin = dozen is in dozens
          isWin = this.currentPrediction.dozens.includes(dozen);
        }
        // Score: +3 for win (3x payout), -1 for loss
        if (isWin) { this.score += 3; this.wins++; }
        else { this.score -= 1; this.losses++; }
      } else {
        // NORMAL MODE
        isWin = this.currentPrediction.dozens.includes(dozen);
        if (isWin) { this.score++; this.wins++; }
        else { this.score--; this.losses++; }
      }

      // Track pattern performance (always in normal sense)
      const pid = this.currentPrediction.patternId;
      if (pid) {
        const stats = this.patternStats.get(pid);
        if (stats) {
          if (this.currentPrediction.mode === 'miss') {
            // In miss mode: WIN means pattern MISSED, LOSS means pattern was RIGHT
            if (isWin) stats.losses++; // pattern missed = pattern loss
            else stats.wins++; // pattern was right = pattern win
          } else {
            if (isWin) stats.wins++;
            else stats.losses++;
          }
        }
      }

      if (this.history.length > 0) {
        const last = this.history[this.history.length - 1];
        last.isWin = isWin;
        last.score = this.score;
      }

      previousResult = {
        isWin,
        result: `${this.currentPrediction.label} (${this.currentPrediction.code})`,
        triggerNumber: number,
      };
    }

    this.spins.push(number);
    this.currentPrediction = this.smartPredict();

    this.counter++;
    this.history.push({
      id: this.counter,
      result: this.currentPrediction
        ? `${this.currentPrediction.label} (${this.currentPrediction.code})`
        : 'wait',
      triggerNumber: number,
      isWin: null,
      score: this.score,
      patternCode: this.currentPrediction?.code || 'wait',
      predictedDozens: this.currentPrediction?.dozens || [],
      confidence: this.currentPrediction?.confidence || 0,
      mode: this.missMode ? 'miss' : 'normal',
    });

    return {
      previousResult,
      currentPrediction: this.currentPrediction,
      spins: this.spins.slice(-30),
      history: this.history,
      score: this.score,
      wins: this.wins,
      losses: this.losses,
      patternStates: this.getPatternStates(),
      patternStats: this.getPatternStats(),
      smartMode: this.smartMode,
      missMode: this.missMode,
    };
  }

  // ---- Undo ----
  undo() {
    if (this.spins.length === 0) {
      return { success: false, spins: [], history: [], score: this.score, wins: this.wins, losses: this.losses, currentPrediction: null, patternStats: this.getPatternStats(), smartMode: this.smartMode, missMode: this.missMode };
    }

    if (this.history.length > 0) {
      const lastEntry = this.history.pop()!;
      if (lastEntry.isWin === true) {
        // Revert score
        if (lastEntry.mode === 'miss') { this.score -= 3; this.wins--; }
        else { this.score--; this.wins--; }
        // Revert pattern stats
        if (lastEntry.patternCode && lastEntry.patternCode !== 'wait') {
          const pid = PATTERNS.find(p => p.code === lastEntry.patternCode)?.id;
          if (pid) {
            const stats = this.patternStats.get(pid);
            if (stats) {
              if (lastEntry.mode === 'miss') { if (stats.losses > 0) stats.losses--; }
              else { if (stats.wins > 0) stats.wins--; }
            }
          }
        }
      } else if (lastEntry.isWin === false) {
        if (lastEntry.mode === 'miss') { this.score += 1; this.losses--; }
        else { this.score++; this.losses--; }
        if (lastEntry.patternCode && lastEntry.patternCode !== 'wait') {
          const pid = PATTERNS.find(p => p.code === lastEntry.patternCode)?.id;
          if (pid) {
            const stats = this.patternStats.get(pid);
            if (stats) {
              if (lastEntry.mode === 'miss') { if (stats.wins > 0) stats.wins--; }
              else { if (stats.losses > 0) stats.losses--; }
            }
          }
        }
      }
    }

    this.spins.pop();
    this.currentPrediction = this.smartPredict();

    if (this.history.length > 0) {
      this.history[this.history.length - 1].isWin = null;
    }

    return {
      success: true,
      spins: this.spins.slice(-30),
      history: this.history,
      score: this.score,
      wins: this.wins,
      losses: this.losses,
      currentPrediction: this.currentPrediction,
      patternStats: this.getPatternStats(),
      smartMode: this.smartMode,
      missMode: this.missMode,
    };
  }

  // ---- Clear ----
  clear() {
    this.spins = [];
    this.history = [];
    this.counter = 0;
    this.score = 0;
    this.wins = 0;
    this.losses = 0;
    this.currentPrediction = null;
    for (const p of PATTERNS) this.patternStats.set(p.id, { wins: 0, losses: 0 });
    return {
      spins: [], history: [], score: 0, wins: 0, losses: 0,
      currentPrediction: null, patternStats: this.getPatternStats(),
      smartMode: this.smartMode, missMode: this.missMode,
    };
  }
}
