// =============================================================================
// Roulette AI Prediction Engine v4.0 — Enhanced with 12 Advanced Subsystems
// =============================================================================
// Retains all original combov4 systems:
//   - 3 Pattern Systems (BEEM, Two-Dozen, Same-Dozen)
//   - Deep4 Pattern System
//   - PatternLearner (hit/miss, weight adjustment *1.08 / *0.88)
//   - 1st & 2nd Order Markov Chains
//   - GapAnalyzer (gap analysis, due scores, overdue, coldest dozen)
//   - Dynamic System Weighting (70% recent + 30% overall)
//   - Recovery Mode (gap + recurring miss + last dozen)
//   - Same-Dozen Streak Detection (3+ in a row)
//   - Recurring Miss Dozen tracking
//   - Consensus Scoring with source tracking
//   - AI Learning Override (>1.3x weight replaces prediction)
//   - Recent Frequency Analysis (boost pairs with frequent dozens in last 10)
//   - Anti-consecutive-miss adjustment
//   - Serialization / Deserialization
//
// NEW Advanced Systems:
//   1. Bayesian Inference Engine
//   2. Exponential Moving Average (EMA) Weights
//   3. Shannon Entropy Signal Quality
//   4. Oscillation Detector
//   5. Chi-Square Goodness of Fit
//   6. Windowed Performance Tracking
//   7. Confidence Calibration System
//   8. Meta-Learner (System Selection Optimizer)
//   9. Advanced Ensemble Fusion (Borda Count)
//  10. Statistical Anomaly Detection
//  11. Decay-based Memory
//  12. Noise Reduction Filter
// =============================================================================

import {
  Dozen, Prediction, SystemPrediction, PatternType,
  SpinRecord, PatternMemoryEntry, MarkovNode,
  getDozen, formatPrediction,
  BayesianState, EntropyState, MetaLearnerState,
  OscillationState, ChiSquareState, WindowedPerformance,
  ConfidenceCalibration, MetaPredictionInfo,
} from './types';

// =============================================================================
// HARDCODED PATTERN LOOKUP TABLES (exact from original combov4)
// =============================================================================

const BEEM_SYSTEM1: Record<string, number[]> = {
  '1-2-3': [1, 3], '2-3-1': [1, 2], '3-1-2': [2, 3],
  '1-3-2': [1, 2], '2-1-3': [2, 3], '3-2-1': [1, 3],
};
const BEEM_SYSTEM2: Record<string, number[]> = {
  '1-2-3': [2, 3], '2-3-1': [1, 3], '3-1-2': [1, 2],
  '1-3-2': [2, 3], '2-1-3': [1, 3], '3-2-1': [1, 2],
};
const BEEM_SYSTEM3: Record<string, number[]> = {
  '1-2-3': [2, 3], '2-3-1': [1, 3], '3-1-2': [1, 2],
  '1-3-2': [1, 3], '2-1-3': [1, 2], '3-2-1': [2, 3],
};

const TWO_DOZEN_SYSTEM1: Record<string, number[]> = {
  '1-2': [1, 2], '2-3': [1, 3], '1-3': [1, 2],
  '3-2': [1, 3], '3-1': [1, 2], '2-1': [1, 2],
};
const TWO_DOZEN_SYSTEM2: Record<string, number[]> = {
  '1-2': [2, 3], '2-3': [1, 3], '1-3': [1, 2],
  '3-2': [1, 3], '3-1': [1, 2], '2-1': [2, 3],
};
const TWO_DOZEN_SYSTEM3: Record<string, number[]> = {
  '1-2': [1, 3], '2-3': [1, 2], '1-3': [2, 3],
  '3-2': [1, 2], '3-1': [2, 3], '2-1': [1, 3],
};

const SAME_DOZEN_SYSTEM1: Record<string, number[]> = {
  '1-1': [1, 2], '2-2': [2, 3], '3-3': [2, 3],
};
const SAME_DOZEN_SYSTEM2: Record<string, number[]> = {
  '1-1': [2, 3], '2-2': [1, 3], '3-3': [1, 3],
};
const SAME_DOZEN_SYSTEM3: Record<string, number[]> = {
  '1-1': [1, 3], '2-2': [1, 2], '3-3': [1, 2],
};

const DEEP4_SYSTEM: Record<string, number[]> = {
  '1-1-1-2': [1, 2], '1-1-1-3': [1, 3],
  '2-2-2-1': [2, 3], '2-2-2-3': [2, 3],
  '3-3-3-1': [1, 3], '3-3-3-2': [2, 3],
  '1-2-1-2': [1, 3], '2-1-2-1': [2, 3],
  '1-3-1-3': [1, 2], '3-1-3-1': [2, 3],
  '2-3-2-3': [1, 2], '3-2-3-2': [1, 3],
  '1-2-3-1': [1, 2], '1-3-2-1': [1, 3],
  '2-1-3-2': [2, 3], '2-3-1-2': [1, 2],
  '3-1-2-3': [1, 3], '3-2-1-3': [2, 3],
};

// =============================================================================
// CONSTANTS
// =============================================================================

/** EMA smoothing factor for weight updates */
const EMA_ALPHA = 0.15;
/** EMA smoothing factor for win rate tracking */
const EMA_WIN_RATE_ALPHA = 0.1;
/** Pattern learner hit boost multiplier */
const HIT_BOOST = 1.08;
/** Pattern learner miss penalty multiplier */
const MISS_PENALTY = 0.88;
/** AI learning override threshold — replace prediction if AI weight > 1.3x original */
const AI_OVERRIDE_THRESHOLD = 1.3;
/** Recovery mode triggers after this many consecutive misses */
const RECOVERY_MISS_THRESHOLD = 1;
/** STRONG override: after this many consecutive misses, FORCE change prediction */
const STRONG_RECOVERY_THRESHOLD = 2;
/** EMERGENCY override: after this many consecutive misses, force hot dozen */
const EMERGENCY_RECOVERY_THRESHOLD = 3;
/** CRITICAL override: after this many consecutive misses, completely randomize strategy */
const CRITICAL_RECOVERY_THRESHOLD = 4;
/** Hot dozen lookback window */
const HOT_DOZEN_WINDOW = 10;
/** Same-dozen streak threshold */
const STREAK_THRESHOLD = 3;
/** Decay factor per spin for memory (half-life ~35 spins) */
const DECAY_FACTOR = 0.98;
/** Minimum observations for chi-square significance */
const CHI_SQUARE_MIN_OBS = 10;
/** Confidence calibration bucket size (10%) */
const CALIBRATION_BUCKET_SIZE = 10;
/** Anomaly detection: number of standard deviations */
const ANOMALY_STD_THRESHOLD = 2;
/** Noise filter: minimum accuracy to include subsystem */
const NOISE_FILTER_MIN_ACCURACY = 0.3;
/** Max confidence change per spin (smoothing) */
const MAX_CONFIDENCE_DELTA = 0.1;

// =============================================================================
// HistoryEntry interface (exported for use in API and frontend)
// =============================================================================

export interface HistoryEntry {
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

// =============================================================================
// PatternLearner — Enhanced with EMA, Decay, Bayesian integration
// =============================================================================

class PatternLearner {
  private memory: Map<string, PatternMemoryEntry> = new Map();
  private spinCount = 0;

  /** Record a pattern hit/miss and update weights with EMA + decay */
  record(patternKey: string, predictedDozens: number[], hit: boolean): void {
    this.spinCount++;
    let entry = this.memory.get(patternKey);

    if (!entry) {
      entry = {
        patternKey,
        predictedDozens,
        hitCount: 0,
        missCount: 0,
        weight: 1.0,
        emaWeight: 1.0,
        lastSeen: this.spinCount,
        bayesianPrior: 1 / 3,
        bayesianPosterior: 1 / 3,
      };
      this.memory.set(patternKey, entry);
    }

    // Apply decay-based memory to all entries
    this.applyDecay();

    if (hit) {
      entry.hitCount++;
      // Original multiplicative boost
      const newWeight = entry.weight * HIT_BOOST;
      // EMA smoothing: blend old EMA with new value
      entry.emaWeight = EMA_ALPHA * newWeight + (1 - EMA_ALPHA) * entry.emaWeight;
      entry.weight = newWeight;
    } else {
      entry.missCount++;
      const newWeight = entry.weight * MISS_PENALTY;
      entry.emaWeight = EMA_ALPHA * newWeight + (1 - EMA_ALPHA) * entry.emaWeight;
      entry.weight = newWeight;
    }

    // Update Bayesian posterior
    const totalObservations = entry.hitCount + entry.missCount;
    const likelihood = totalObservations > 0 ? entry.hitCount / totalObservations : 0.5;
    entry.bayesianPosterior = (likelihood * entry.bayesianPrior) / 
      Math.max(0.001, (likelihood * entry.bayesianPrior + (1 - likelihood) * (1 - entry.bayesianPrior)));

    entry.lastSeen = this.spinCount;
  }

  /** Apply exponential decay to all memory entries */
  private applyDecay(): void {
    for (const entry of Array.from(this.memory.values())) {
      const age = this.spinCount - entry.lastSeen;
      const decayMultiplier = Math.pow(DECAY_FACTOR, age);
      entry.weight *= decayMultiplier > 0.5 ? 1 : DECAY_FACTOR; // soft decay
      entry.emaWeight *= DECAY_FACTOR;
      // Normalize: don't let weights go below 0.1
      entry.weight = Math.max(0.1, entry.weight);
      entry.emaWeight = Math.max(0.1, entry.emaWeight);
    }
  }

  /** Get the learned weight for a pattern (uses EMA for smoothness) */
  getWeight(patternKey: string): number {
    const entry = this.memory.get(patternKey);
    return entry ? entry.emaWeight : 1.0;
  }

  /** Get the Bayesian posterior for a pattern */
  getBayesianPosterior(patternKey: string): number {
    const entry = this.memory.get(patternKey);
    return entry ? entry.bayesianPosterior : 1 / 3;
  }

  /** Get all memory entries (for serialization) */
  getAll(): PatternMemoryEntry[] {
    return Array.from(this.memory.values());
  }

  /** Restore from serialized state */
  restore(entries: PatternMemoryEntry[]): void {
    this.memory.clear();
    for (const entry of entries) {
      this.memory.set(entry.patternKey, { ...entry });
    }
  }

  get size(): number {
    return this.memory.size;
  }
}

// =============================================================================
// GapAnalyzer — Gap analysis, due scores, overdue detection, coldest dozen
// =============================================================================

class GapAnalyzer {
  private lastSeen: Map<number, number> = new Map(); // dozen -> last spin index
  private spinCount = 0;

  /** Update gap tracking with a new spin */
  update(dozen: Dozen): void {
    if (dozen === 0) return; // skip zero
    this.spinCount++;
    this.lastSeen.set(dozen, this.spinCount);
  }

  /** Get current gap for a dozen */
  getGap(dozen: number): number {
    if (!this.lastSeen.has(dozen)) return this.spinCount + 1;
    return this.spinCount - this.lastSeen.get(dozen)!;
  }

  /** Calculate due score — higher means more overdue */
  getDueScore(dozen: number): number {
    const gap = this.getGap(dozen);
    // Due score increases quadratically with gap
    return gap * gap * 0.01;
  }

  /** Check if a dozen is overdue (gap > 1.5x expected) */
  isOverdue(dozen: number): boolean {
    const gap = this.getGap(dozen);
    // Expected gap for 1/3 probability is ~3 spins
    return gap > 5;
  }

  /** Get the coldest dozen (highest gap) */
  getColdestDozen(): number {
    let coldest = 1;
    let maxGap = -1;
    for (const d of [1, 2, 3]) {
      const gap = this.getGap(d);
      if (gap > maxGap) {
        maxGap = gap;
        coldest = d;
      }
    }
    return coldest;
  }

  /** Get the second coldest dozen */
  getSecondColdest(): number {
    const gaps = [1, 2, 3].map(d => ({ dozen: d, gap: this.getGap(d) }));
    gaps.sort((a, b) => b.gap - a.gap);
    return gaps[1].dozen;
  }

  /** Get all gap data */
  getGapData(): Record<number, { gap: number; dueScore: number; overdue: boolean }> {
    const result: Record<number, { gap: number; dueScore: number; overdue: boolean }> = {};
    for (const d of [1, 2, 3]) {
      result[d] = {
        gap: this.getGap(d),
        dueScore: this.getDueScore(d),
        overdue: this.isOverdue(d),
      };
    }
    return result;
  }

  /** Serialize state */
  serialize(): { lastSeen: Record<number, number>; spinCount: number } {
    return {
      lastSeen: Object.fromEntries(this.lastSeen),
      spinCount: this.spinCount,
    };
  }

  /** Restore from serialized state */
  restore(data: { lastSeen: Record<number, number>; spinCount: number }): void {
    this.lastSeen = new Map(Object.entries(data.lastSeen).map(([k, v]) => [Number(k), v]));
    this.spinCount = data.spinCount;
  }
}

// =============================================================================
// BayesianEngine — Bayesian Inference for dozen prediction
// =============================================================================

class BayesianEngine {
  /** Prior probability for each dozen (initially uniform 1/3) */
  private prior: Record<number, number> = { 1: 1 / 3, 2: 1 / 3, 3: 1 / 3 };
  /** Likelihood: P(pattern | dozen) — how often we see this pattern when this dozen hits */
  private likelihood: Map<string, Record<number, number>> = new Map();
  /** Posterior: P(dozen | pattern) */
  private posterior: Record<number, number> = { 1: 1 / 3, 2: 1 / 3, 3: 1 / 3 };
  /** Evidence count for tracking observation sufficiency */
  private evidenceCount = 0;

  /** Update priors with a new observation */
  updatePrior(dozen: Dozen, patternKey: string): void {
    if (dozen === 0) return;
    this.evidenceCount++;

    // Update likelihood: P(patternKey | dozen)
    let likelihoodForPattern = this.likelihood.get(patternKey);
    if (!likelihoodForPattern) {
      likelihoodForPattern = { 1: 0.01, 2: 0.01, 3: 0.01 }; // Laplace smoothing
      this.likelihood.set(patternKey, likelihoodForPattern);
    }
    likelihoodForPattern[dozen] += 1;

    // Normalize likelihood
    const totalLikelihood = likelihoodForPattern[1] + likelihoodForPattern[2] + likelihoodForPattern[3];
    if (totalLikelihood > 0) {
      for (const d of [1, 2, 3]) {
        likelihoodForPattern[d] /= totalLikelihood;
      }
    }

    // Update prior with EMA
    const alpha = 0.1;
    for (const d of [1, 2, 3]) {
      this.prior[d] = alpha * (d === dozen ? 1 : 0) + (1 - alpha) * this.prior[d];
    }

    // Compute posterior using Bayes' theorem
    this.computePosterior(patternKey);
  }

  /** Compute P(D | pattern) = P(pattern | D) * P(D) / P(pattern) */
  private computePosterior(patternKey: string): void {
    const likelihoodForPattern = this.likelihood.get(patternKey);
    if (!likelihoodForPattern) return;

    let evidence = 0;
    for (const d of [1, 2, 3]) {
      evidence += likelihoodForPattern[d] * this.prior[d];
    }
    evidence = Math.max(evidence, 0.001); // prevent division by zero

    for (const d of [1, 2, 3]) {
      this.posterior[d] = (likelihoodForPattern[d] * this.prior[d]) / evidence;
    }
  }

  /** Get Bayesian prediction — the top 2 dozens by posterior probability */
  predict(patternKey: string): { dozens: number[]; confidence: number } | null {
    const likelihoodForPattern = this.likelihood.get(patternKey);
    if (!likelihoodForPattern || this.evidenceCount < 5) return null;

    this.computePosterior(patternKey);

    const sorted = ([1, 2, 3] as number[]).sort((a, b) => this.posterior[b] - this.posterior[a]);
    const topTwo = sorted.slice(0, 2);
    const confidence = (this.posterior[topTwo[0]] + this.posterior[topTwo[1]]) / 2;

    return { dozens: topTwo, confidence: Math.min(confidence, 0.95) };
  }

  /** Get posterior for a specific dozen */
  getPosterior(dozen: number): number {
    return this.posterior[dozen] || 1 / 3;
  }

  /** Combine with Markov prediction using Bayesian model averaging */
  combineWithMarkov(
    markovPrediction: number[],
    markovWeight: number,
    bayesianWeight: number
  ): number[] {
    const scores: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    const totalWeight = markovWeight + bayesianWeight;

    // Markov contribution
    for (const d of markovPrediction) {
      scores[d] += markovWeight / totalWeight;
    }

    // Bayesian contribution
    for (const d of [1, 2, 3]) {
      scores[d] += this.posterior[d] * bayesianWeight / totalWeight;
    }

    // Return top 2
    const sorted = ([1, 2, 3] as number[]).sort((a, b) => scores[b] - scores[a]);
    return sorted.slice(0, 2);
  }

  /** Get current state for serialization */
  getState(): BayesianState {
    const likelihoodObj: Record<string, Record<number, number>> = {};
    this.likelihood.forEach((val, key) => {
      likelihoodObj[key] = { ...val };
    });
    return {
      prior: { ...this.prior },
      likelihood: likelihoodObj,
      posterior: { ...this.posterior },
      evidenceCount: this.evidenceCount,
    };
  }

  /** Restore from serialized state */
  restore(state: BayesianState): void {
    this.prior = { ...state.prior };
    this.posterior = { ...state.posterior };
    this.evidenceCount = state.evidenceCount;
    this.likelihood = new Map();
    for (const [key, val] of Object.entries(state.likelihood)) {
      this.likelihood.set(key, { ...val });
    }
  }
}

// =============================================================================
// EntropyAnalyzer — Shannon Entropy Signal Quality
// =============================================================================

class EntropyAnalyzer {
  private recentDozens: number[] = [];
  private entropyHistory: number[] = [];
  private readonly maxHistory = 50;

  /** Add a dozen observation and update entropy */
  update(dozen: Dozen): void {
    if (dozen === 0) return;
    this.recentDozens.push(dozen);
    if (this.recentDozens.length > 20) {
      this.recentDozens.shift();
    }
  }

  /** Calculate Shannon entropy of recent dozen distribution */
  computeEntropy(): number {
    if (this.recentDozens.length < 3) return 1.585; // max entropy for 3 outcomes = log2(3)

    const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    for (const d of this.recentDozens) {
      counts[d] = (counts[d] || 0) + 1;
    }

    const total = this.recentDozens.length;
    let entropy = 0;
    for (const d of [1, 2, 3]) {
      if (counts[d] > 0) {
        const p = counts[d] / total;
        entropy -= p * Math.log2(p);
      }
    }

    this.entropyHistory.push(entropy);
    if (this.entropyHistory.length > this.maxHistory) {
      this.entropyHistory.shift();
    }

    return entropy;
  }

  /** Get entropy trend: increasing = more random, decreasing = pattern forming */
  getEntropyTrend(): 'increasing' | 'decreasing' | 'stable' {
    if (this.entropyHistory.length < 5) return 'stable';
    const recent = this.entropyHistory.slice(-5);
    const older = this.entropyHistory.slice(-10, -5);
    if (older.length === 0) return 'stable';

    const recentAvg = recent.reduce((a, b) => a + b, 0) / recent.length;
    const olderAvg = older.reduce((a, b) => a + b, 0) / older.length;
    const diff = recentAvg - olderAvg;

    if (diff > 0.1) return 'increasing';
    if (diff < -0.1) return 'decreasing';
    return 'stable';
  }

  /** Get noise level based on entropy */
  getNoiseLevel(): 'low' | 'medium' | 'high' {
    const entropy = this.computeEntropy();
    const maxEntropy = Math.log2(3); // ~1.585
    const ratio = entropy / maxEntropy;

    if (ratio < 0.7) return 'low'; // strong pattern
    if (ratio < 0.9) return 'medium';
    return 'high'; // noise
  }

  /** Modulate confidence based on entropy — reduce confidence in high entropy */
  modulateConfidence(baseConfidence: number): number {
    const entropy = this.computeEntropy();
    const maxEntropy = Math.log2(3);
    // Low entropy → keep confidence, high entropy → reduce
    const modulationFactor = 1 - (entropy / maxEntropy) * 0.4;
    return baseConfidence * modulationFactor;
  }

  /** Get current entropy state */
  getState(): EntropyState {
    const entropy = this.computeEntropy();
    const historyAvg = this.entropyHistory.length > 0
      ? this.entropyHistory.reduce((a, b) => a + b, 0) / this.entropyHistory.length
      : entropy;

    return {
      recentEntropy: entropy,
      averageEntropy: historyAvg,
      entropyTrend: this.getEntropyTrend(),
      noiseLevel: this.getNoiseLevel(),
    };
  }

  /** Restore state */
  restore(recentDozens: number[], entropyHistory: number[]): void {
    this.recentDozens = [...recentDozens];
    this.entropyHistory = [...entropyHistory];
  }

  getRecentDozens(): number[] { return [...this.recentDozens]; }
  getEntropyHistory(): number[] { return [...this.entropyHistory]; }
}

// =============================================================================
// OscillationDetector — Detect AB, ABA, ABAB alternating patterns
// =============================================================================

class OscillationDetector {
  private recentDozens: number[] = [];
  private readonly maxHistory = 10;

  /** Add a dozen and check for oscillation patterns */
  update(dozen: Dozen): void {
    if (dozen === 0) return;
    this.recentDozens.push(dozen);
    if (this.recentDozens.length > this.maxHistory) {
      this.recentDozens.shift();
    }
  }

  /** Detect oscillation patterns and return prediction */
  detect(): OscillationState {
    if (this.recentDozens.length < 4) {
      return { detected: false, pattern: 'none', dozens: [], length: 0, confidence: 0 };
    }

    const last = this.recentDozens;

    // Check AB pattern: D1, D2, D1, D2
    const abResult = this.checkAB(last);
    if (abResult.detected) return abResult;

    // Check ABA pattern: D1, D2, D1
    const abaResult = this.checkABA(last);
    if (abaResult.detected) return abaResult;

    // Check ABAB pattern: D1, D2, D1, D2
    const ababResult = this.checkABAB(last);
    if (ababResult.detected) return ababResult;

    return { detected: false, pattern: 'none', dozens: [], length: 0, confidence: 0 };
  }

  private checkAB(dozens: number[]): OscillationState {
    // Look for alternating pattern: A, B, A, B where A ≠ B
    let cycleCount = 0;
    const len = dozens.length;

    if (len < 4) return { detected: false, pattern: 'none', dozens: [], length: 0, confidence: 0 };

    // Start from the end and count AB cycles
    const a = dozens[len - 2];
    const b = dozens[len - 1];
    if (a === b) return { detected: false, pattern: 'none', dozens: [], length: 0, confidence: 0 };

    // Count how many AB cycles we can find going backwards
    for (let i = len - 2; i >= 1; i -= 2) {
      if (dozens[i] === a && dozens[i + 1] === b) {
        cycleCount++;
      } else if (dozens[i] === b && dozens[i - 1] === a) {
        cycleCount++;
      } else {
        break;
      }
    }

    if (cycleCount >= 3) {
      // Predict the oscillation continues: next should be 'a'
      const confidence = Math.min(0.85, 0.5 + cycleCount * 0.08);
      return {
        detected: true,
        pattern: 'AB',
        dozens: [a, b],
        length: cycleCount,
        confidence,
      };
    }

    return { detected: false, pattern: 'none', dozens: [], length: 0, confidence: 0 };
  }

  private checkABA(dozens: number[]): OscillationState {
    const len = dozens.length;
    if (len < 3) return { detected: false, pattern: 'none', dozens: [], length: 0, confidence: 0 };

    // Check if last 3 are A, B, A pattern
    const d0 = dozens[len - 3];
    const d1 = dozens[len - 2];
    const d2 = dozens[len - 1];

    if (d0 === d2 && d0 !== d1) {
      // ABA detected — predict B next (continuing oscillation)
      return {
        detected: true,
        pattern: 'ABA',
        dozens: [d0, d1],
        length: 1,
        confidence: 0.55,
      };
    }

    return { detected: false, pattern: 'none', dozens: [], length: 0, confidence: 0 };
  }

  private checkABAB(dozens: number[]): OscillationState {
    const len = dozens.length;
    if (len < 4) return { detected: false, pattern: 'none', dozens: [], length: 0, confidence: 0 };

    // Check if last 4 are A, B, A, B pattern
    const d0 = dozens[len - 4];
    const d1 = dozens[len - 3];
    const d2 = dozens[len - 2];
    const d3 = dozens[len - 1];

    if (d0 === d2 && d1 === d3 && d0 !== d1) {
      // ABAB detected — predict A next
      return {
        detected: true,
        pattern: 'ABAB',
        dozens: [d0, d1],
        length: 2,
        confidence: 0.65,
      };
    }

    return { detected: false, pattern: 'none', dozens: [], length: 0, confidence: 0 };
  }

  /** Get prediction from oscillation — returns the two dozens in the oscillation */
  predict(): Prediction | null {
    const state = this.detect();
    if (!state.detected) return null;

    return {
      dozens: state.dozens,
      label: formatPrediction(state.dozens),
      patternType: 'oscillation' as PatternType,
      confidence: state.confidence,
      source: `Oscillation(${state.pattern}, ${state.length} cycles)`,
    };
  }

  getRecentDozens(): number[] { return [...this.recentDozens]; }

  restore(dozens: number[]): void {
    this.recentDozens = [...dozens];
  }
}

// =============================================================================
// ChiSquareAnalyzer — Chi-Square Goodness of Fit Test
// =============================================================================

class ChiSquareAnalyzer {
  private observed: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
  private totalObservations = 0;

  /** Add a dozen observation */
  update(dozen: Dozen): void {
    if (dozen === 0) return;
    this.observed[dozen]++;
    this.totalObservations++;
  }

  /** Compute chi-square statistic */
  compute(): ChiSquareState {
    if (this.totalObservations < CHI_SQUARE_MIN_OBS) {
      return { statistic: 0, pValue: 1, isSignificant: false, deviationDozen: null };
    }

    const expected = this.totalObservations / 3;
    let chi2 = 0;

    for (const d of [1, 2, 3]) {
      const diff = this.observed[d] - expected;
      chi2 += (diff * diff) / expected;
    }

    // For 2 degrees of freedom, p < 0.05 critical value is ~5.991
    const pValue = this.approximatePValue(chi2, 2);
    const isSignificant = chi2 > 5.991;

    // Find which dozen deviates the most
    let deviationDozen: number | null = null;
    let maxDeviation = 0;
    for (const d of [1, 2, 3]) {
      const deviation = Math.abs(this.observed[d] - expected) / expected;
      if (deviation > maxDeviation) {
        maxDeviation = deviation;
        deviationDozen = d;
      }
    }

    return { statistic: chi2, pValue, isSignificant, deviationDozen };
  }

  /** Approximate p-value for chi-square distribution using Wilson-Hilferty */
  private approximatePValue(chi2: number, df: number): number {
    if (df <= 0) return 1;
    const x = Math.pow(chi2 / df, 1 / 3);
    const mean = 1 - 2 / (9 * df);
    const variance = 2 / (9 * df);
    const z = (x - mean) / Math.sqrt(variance);

    // Standard normal CDF approximation
    const p = 0.5 * (1 + this.erf(z / Math.sqrt(2)));
    return 1 - p;
  }

  /** Error function approximation */
  private erf(x: number): number {
    const a1 = 0.254829592;
    const a2 = -0.284496736;
    const a3 = 1.421413741;
    const a4 = -1.453152027;
    const a5 = 1.061405429;
    const p = 0.3275911;

    const sign = x >= 0 ? 1 : -1;
    x = Math.abs(x);
    const t = 1.0 / (1.0 + p * x);
    const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
    return sign * y;
  }

  /** Get prediction boost based on chi-square deviation */
  predict(): { dozens: number[]; confidence: number } | null {
    const state = this.compute();
    if (!state.isSignificant || state.deviationDozen === null) return null;

    // If deviation is significant, include the deviating dozen
    // and the second most frequent dozen
    const sorted = ([1, 2, 3] as number[]).sort(
      (a, b) => this.observed[b] - this.observed[a]
    );
    const topTwo = sorted.slice(0, 2);
    const confidence = Math.min(0.75, 0.5 + state.statistic * 0.02);

    return { dozens: topTwo, confidence };
  }

  /** Reset observations */
  reset(): void {
    this.observed = { 1: 0, 2: 0, 3: 0 };
    this.totalObservations = 0;
  }

  serialize(): { observed: Record<number, number>; totalObservations: number } {
    return { observed: { ...this.observed }, totalObservations: this.totalObservations };
  }

  restore(data: { observed: Record<number, number>; totalObservations: number }): void {
    this.observed = { ...data.observed };
    this.totalObservations = data.totalObservations;
  }
}

// =============================================================================
// WindowedPerformanceTracker — Rolling window win rate tracking
// =============================================================================

class WindowedPerformanceTracker {
  private results: boolean[] = []; // true = win, false = miss

  /** Record a prediction result */
  record(win: boolean): void {
    this.results.push(win);
    // Keep max 50 results
    if (this.results.length > 50) this.results.shift();
  }

  /** Get win rates in rolling windows */
  compute(): WindowedPerformance {
    const w5 = this.computeWindow(5);
    const w10 = this.computeWindow(10);
    const w20 = this.computeWindow(20);

    let trend: 'improving' | 'declining' | 'stable' = 'stable';
    if (this.results.length >= 10) {
      if (w5 > w10 + 0.1) trend = 'improving';
      else if (w5 < w10 - 0.1) trend = 'declining';
    }

    return { window5: w5, window10: w10, window20: w20, trend };
  }

  private computeWindow(size: number): number {
    if (this.results.length === 0) return 0;
    const window = this.results.slice(-size);
    if (window.length === 0) return 0;
    return window.filter(Boolean).length / window.length;
  }

  /** Get confidence threshold adjustment based on performance trend */
  getThresholdAdjustment(): number {
    const perf = this.compute();
    switch (perf.trend) {
      case 'improving': return -0.05; // allow lower threshold
      case 'declining': return 0.1; // require higher threshold
      case 'stable': return 0;
    }
  }

  serialize(): boolean[] { return [...this.results]; }
  restore(results: boolean[]): void { this.results = [...results]; }
}

// =============================================================================
// ConfidenceCalibrator — Track predicted confidence vs actual win rate
// =============================================================================

class ConfidenceCalibrator {
  /** Confidence buckets: key = bucket index (50-60 → 5, 60-70 → 6, etc.) */
  private buckets: Map<number, { predicted: number[]; actual: boolean[] }> = new Map();

  /** Record a prediction's confidence and outcome */
  record(confidence: number, win: boolean): void {
    const bucketIndex = Math.floor(confidence * 10) * CALIBRATION_BUCKET_SIZE;
    let bucket = this.buckets.get(bucketIndex);
    if (!bucket) {
      bucket = { predicted: [], actual: [] };
      this.buckets.set(bucketIndex, bucket);
    }
    bucket.predicted.push(confidence);
    bucket.actual.push(win);
    // Keep max 100 records per bucket
    if (bucket.predicted.length > 100) {
      bucket.predicted.shift();
      bucket.actual.shift();
    }
  }

  /** Calibrate a confidence value using Platt scaling-like correction */
  calibrate(confidence: number): ConfidenceCalibration {
    const bucketIndex = Math.floor(confidence * 10) * CALIBRATION_BUCKET_SIZE;
    const bucket = this.buckets.get(bucketIndex);

    let actualWinRate = confidence;
    let calibrationError = 0;
    let overConfident = false;
    let adjustedConfidence = confidence;

    if (bucket && bucket.actual.length >= 5) {
      actualWinRate = bucket.actual.filter(Boolean).length / bucket.actual.length;
      calibrationError = confidence - actualWinRate;
      overConfident = calibrationError > 0.05;

      // Apply Platt scaling-like correction
      if (overConfident) {
        // Scale down: move toward actual
        adjustedConfidence = confidence - calibrationError * 0.7;
      } else if (calibrationError < -0.05) {
        // Scale up: underconfident
        adjustedConfidence = confidence - calibrationError * 0.5;
      }

      // Clamp
      adjustedConfidence = Math.max(0.1, Math.min(0.95, adjustedConfidence));
    }

    return {
      predictedConfidence: confidence,
      actualWinRate,
      calibrationError,
      overConfident,
      adjustedConfidence,
    };
  }

  /** Get overall calibration stats */
  getOverallStats(): { avgError: number; overConfidentBuckets: number; totalBuckets: number } {
    let totalError = 0;
    let overConfidentCount = 0;
    let bucketCount = 0;

    this.buckets.forEach((bucket) => {
      if (bucket.actual.length >= 3) {
        const actualWinRate = bucket.actual.filter(Boolean).length / bucket.actual.length;
        const avgPredicted = bucket.predicted.reduce((a, b) => a + b, 0) / bucket.predicted.length;
        totalError += Math.abs(avgPredicted - actualWinRate);
        if (avgPredicted > actualWinRate + 0.05) overConfidentCount++;
        bucketCount++;
      }
    });

    return {
      avgError: bucketCount > 0 ? totalError / bucketCount : 0,
      overConfidentBuckets: overConfidentCount,
      totalBuckets: bucketCount,
    };
  }

  serialize(): Record<number, { predicted: number[]; actual: boolean[] }> {
    const result: Record<number, { predicted: number[]; actual: boolean[] }> = {};
    this.buckets.forEach((val, key) => {
      result[key] = { predicted: [...val.predicted], actual: [...val.actual] };
    });
    return result;
  }

  restore(data: Record<number, { predicted: number[]; actual: boolean[] }>): void {
    this.buckets = new Map();
    for (const [key, val] of Object.entries(data)) {
      this.buckets.set(Number(key), { predicted: [...val.predicted], actual: [...val.actual] });
    }
  }
}

// =============================================================================
// MetaLearner — Context-aware system selection optimizer
// =============================================================================

class MetaLearner {
  /** Per-subsystem performance tracking */
  private subsystemPerformance: Map<string, { wins: number; total: number; emaWinRate: number }> = new Map();
  /** Per-context, per-subsystem performance */
  private contextPerformance: Map<string, Map<string, { wins: number; total: number }>> = new Map();
  /** Best performing subsystem overall */
  private bestSubsystem = 'combined';
  /** Number of adaptation cycles */
  private adaptationCount = 0;

  /** Record a subsystem result under a specific context */
  record(
    subsystem: string,
    win: boolean,
    context: {
      patternType: PatternType;
      entropyLevel: 'low' | 'medium' | 'high';
      gapStatus: 'normal' | 'overdue' | 'critical';
      streakStatus: 'none' | 'hot' | 'cold';
    }
  ): void {
    this.adaptationCount++;

    // Update subsystem overall performance with EMA
    let perf = this.subsystemPerformance.get(subsystem);
    if (!perf) {
      perf = { wins: 0, total: 0, emaWinRate: 0.5 };
      this.subsystemPerformance.set(subsystem, perf);
    }
    perf.total++;
    if (win) perf.wins++;
    const actualRate = perf.wins / perf.total;
    perf.emaWinRate = EMA_WIN_RATE_ALPHA * actualRate + (1 - EMA_WIN_RATE_ALPHA) * perf.emaWinRate;

    // Update context-specific performance
    const contextKey = `${context.patternType}:${context.entropyLevel}:${context.gapStatus}:${context.streakStatus}`;
    let contextMap = this.contextPerformance.get(contextKey);
    if (!contextMap) {
      contextMap = new Map();
      this.contextPerformance.set(contextKey, contextMap);
    }
    let contextPerf = contextMap.get(subsystem);
    if (!contextPerf) {
      contextPerf = { wins: 0, total: 0 };
      contextMap.set(subsystem, contextPerf);
    }
    contextPerf.total++;
    if (win) contextPerf.wins++;

    // Update best subsystem
    this.updateBestSubsystem();
  }

  private updateBestSubsystem(): void {
    let bestRate = -1;
    this.subsystemPerformance.forEach((perf, name) => {
      if (perf.total >= 5 && perf.emaWinRate > bestRate) {
        bestRate = perf.emaWinRate;
        this.bestSubsystem = name;
      }
    });
  }

  /** Select the best subsystem for the given context */
  select(
    context: {
      patternType: PatternType;
      entropyLevel: 'low' | 'medium' | 'high';
      gapStatus: 'normal' | 'overdue' | 'critical';
      streakStatus: 'none' | 'hot' | 'cold';
    },
    availableSubsystems: string[]
  ): string {
    const contextKey = `${context.patternType}:${context.entropyLevel}:${context.gapStatus}:${context.streakStatus}`;
    const contextMap = this.contextPerformance.get(contextKey);

    if (contextMap) {
      let bestName = '';
      let bestRate = -1;
      for (const name of availableSubsystems) {
        const perf = contextMap.get(name);
        if (perf && perf.total >= 3) {
          const rate = perf.wins / perf.total;
          if (rate > bestRate) {
            bestRate = rate;
            bestName = name;
          }
        }
      }
      if (bestName && bestRate > 0.5) return bestName;
    }

    // Fall back to global best
    return this.bestSubsystem;
  }

  /** Get state for serialization */
  getState(): MetaLearnerState {
    const subsystemPerf: Record<string, { wins: number; total: number; emaWinRate: number }> = {};
    this.subsystemPerformance.forEach((val, key) => {
      subsystemPerf[key] = { ...val };
    });

    const contextPerf: Record<string, Record<string, { wins: number; total: number }>> = {};
    this.contextPerformance.forEach((innerMap, contextKey) => {
      const inner: Record<string, { wins: number; total: number }> = {};
      innerMap.forEach((val, sysKey) => {
        inner[sysKey] = { ...val };
      });
      contextPerf[contextKey] = inner;
    });

    return {
      subsystemPerformance: subsystemPerf,
      contextPerformance: contextPerf,
      bestSubsystem: this.bestSubsystem,
      adaptationCount: this.adaptationCount,
    };
  }

  /** Restore from state */
  restore(state: MetaLearnerState): void {
    this.subsystemPerformance = new Map();
    for (const [key, val] of Object.entries(state.subsystemPerformance)) {
      this.subsystemPerformance.set(key, { ...val });
    }

    this.contextPerformance = new Map();
    for (const [contextKey, inner] of Object.entries(state.contextPerformance)) {
      const innerMap = new Map<string, { wins: number; total: number }>();
      for (const [sysKey, val] of Object.entries(inner)) {
        innerMap.set(sysKey, { ...val });
      }
      this.contextPerformance.set(contextKey, innerMap);
    }

    this.bestSubsystem = state.bestSubsystem;
    this.adaptationCount = state.adaptationCount;
  }
}

// =============================================================================
// AnomalyDetector — Statistical anomaly detection for performance
// =============================================================================

class AnomalyDetector {
  private winRateHistory: number[] = [];
  private runningMean = 0;
  private runningStd = 0;
  private isInAnomalyState = false;
  private anomalyRecoveryCounter = 0;
  private readonly maxHistory = 100;

  /** Record a win rate observation */
  record(winRate: number): void {
    this.winRateHistory.push(winRate);
    if (this.winRateHistory.length > this.maxHistory) {
      this.winRateHistory.shift();
    }

    // Update running statistics
    this.updateStats();
    this.checkAnomaly(winRate);
  }

  private updateStats(): void {
    if (this.winRateHistory.length < 5) return;
    const n = this.winRateHistory.length;
    this.runningMean = this.winRateHistory.reduce((a, b) => a + b, 0) / n;
    const variance = this.winRateHistory.reduce((a, b) => a + Math.pow(b - this.runningMean, 2), 0) / n;
    this.runningStd = Math.sqrt(variance);
  }

  private checkAnomaly(currentWinRate: number): void {
    if (this.winRateHistory.length < 10 || this.runningStd === 0) return;

    const lowerBound = this.runningMean - ANOMALY_STD_THRESHOLD * this.runningStd;

    if (currentWinRate < lowerBound) {
      this.isInAnomalyState = true;
      this.anomalyRecoveryCounter = 0;
    } else if (this.isInAnomalyState) {
      this.anomalyRecoveryCounter++;
      // Gradually recover after 5+ observations above mean
      if (this.anomalyRecoveryCounter >= 5 && currentWinRate >= this.runningMean) {
        this.isInAnomalyState = false;
        this.anomalyRecoveryCounter = 0;
      }
    }
  }

  /** Check if currently in anomaly state */
  isAnomaly(): boolean {
    return this.isInAnomalyState;
  }

  /** Get confidence threshold multiplier — higher in anomaly state */
  getConfidenceMultiplier(): number {
    return this.isInAnomalyState ? 1.2 : 1.0; // 20% higher threshold in anomaly
  }

  /** Get anomaly info */
  getInfo(): { isAnomaly: boolean; mean: number; std: number; recoveryProgress: number } {
    return {
      isAnomaly: this.isInAnomalyState,
      mean: this.runningMean,
      std: this.runningStd,
      recoveryProgress: this.isInAnomalyState ? this.anomalyRecoveryCounter / 5 : 1,
    };
  }

  serialize(): { history: number[]; isAnomaly: boolean; recoveryCounter: number } {
    return {
      history: [...this.winRateHistory],
      isAnomaly: this.isInAnomalyState,
      recoveryCounter: this.anomalyRecoveryCounter,
    };
  }

  restore(data: { history: number[]; isAnomaly: boolean; recoveryCounter: number }): void {
    this.winRateHistory = [...data.history];
    this.isInAnomalyState = data.isAnomaly;
    this.anomalyRecoveryCounter = data.recoveryCounter;
    this.updateStats();
  }
}

// =============================================================================
// NoiseReductionFilter — Smooth noisy signals before combining
// =============================================================================

class NoiseReductionFilter {
  private recentConfidences: Map<string, number[]> = new Map();
  private lastFilteredConfidence: Map<string, number> = new Map();
  private subsystemRecentAccuracy: Map<string, { wins: number; total: number }> = new Map();
  private readonly maxHistory = 10;

  /** Record a subsystem's confidence and outcome */
  record(subsystem: string, confidence: number, win: boolean): void {
    // Track confidence history
    let history = this.recentConfidences.get(subsystem);
    if (!history) {
      history = [];
      this.recentConfidences.set(subsystem, history);
    }
    history.push(confidence);
    if (history.length > this.maxHistory) history.shift();

    // Track accuracy
    let accuracy = this.subsystemRecentAccuracy.get(subsystem);
    if (!accuracy) {
      accuracy = { wins: 0, total: 0 };
      this.subsystemRecentAccuracy.set(subsystem, accuracy);
    }
    accuracy.total++;
    if (win) accuracy.wins++;
    // Keep only recent 20
    if (accuracy.total > 20) {
      accuracy.total = 20;
      accuracy.wins = Math.round(accuracy.wins * 0.95);
    }
  }

  /** Filter a confidence value using median filter + smoothing */
  filter(subsystem: string, rawConfidence: number): number {
    // Reject if subsystem has < 30% recent accuracy
    const accuracy = this.subsystemRecentAccuracy.get(subsystem);
    if (accuracy && accuracy.total >= 5) {
      const recentRate = accuracy.wins / accuracy.total;
      if (recentRate < NOISE_FILTER_MIN_ACCURACY) {
        return 0; // Reject this subsystem's contribution
      }
    }

    // Median filter on recent confidence values
    const history = this.recentConfidences.get(subsystem) || [];
    const allValues = [...history, rawConfidence];
    const median = this.median(allValues);

    // Smooth confidence transitions (max change 0.1 per spin)
    const lastConf = this.lastFilteredConfidence.get(subsystem) ?? median;
    let delta = median - lastConf;
    if (Math.abs(delta) > MAX_CONFIDENCE_DELTA) {
      delta = Math.sign(delta) * MAX_CONFIDENCE_DELTA;
    }
    const filtered = lastConf + delta;
    this.lastFilteredConfidence.set(subsystem, filtered);

    return Math.max(0, Math.min(1, filtered));
  }

  /** Compute median of a number array */
  private median(arr: number[]): number {
    if (arr.length === 0) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  /** Check if a subsystem is reliable enough to include */
  isReliable(subsystem: string): boolean {
    const accuracy = this.subsystemRecentAccuracy.get(subsystem);
    if (!accuracy || accuracy.total < 3) return true; // give benefit of doubt
    return (accuracy.wins / accuracy.total) >= NOISE_FILTER_MIN_ACCURACY;
  }

  serialize(): {
    confidences: Record<string, number[]>;
    lastFiltered: Record<string, number>;
    accuracy: Record<string, { wins: number; total: number }>;
  } {
    const confidences: Record<string, number[]> = {};
    this.recentConfidences.forEach((val, key) => { confidences[key] = [...val]; });

    const lastFiltered: Record<string, number> = {};
    this.lastFilteredConfidence.forEach((val, key) => { lastFiltered[key] = val; });

    const accuracy: Record<string, { wins: number; total: number }> = {};
    this.subsystemRecentAccuracy.forEach((val, key) => { accuracy[key] = { ...val }; });

    return { confidences, lastFiltered, accuracy };
  }

  restore(data: {
    confidences: Record<string, number[]>;
    lastFiltered: Record<string, number>;
    accuracy: Record<string, { wins: number; total: number }>;
  }): void {
    this.recentConfidences = new Map();
    for (const [key, val] of Object.entries(data.confidences)) {
      this.recentConfidences.set(key, [...val]);
    }
    this.lastFilteredConfidence = new Map();
    for (const [key, val] of Object.entries(data.lastFiltered)) {
      this.lastFilteredConfidence.set(key, val);
    }
    this.subsystemRecentAccuracy = new Map();
    for (const [key, val] of Object.entries(data.accuracy)) {
      this.subsystemRecentAccuracy.set(key, { ...val });
    }
  }
}

// =============================================================================
// MAIN ENGINE — RouletteEngine v4.0
// =============================================================================

export class RouletteEngine {
  // ---- Spin history ----
  private spins: SpinRecord[] = [];
  private predictionHistory: HistoryEntry[] = [];
  private uniqueIdCounter = 0;

  // ---- Existing combov4 subsystems ----
  private patternLearner = new PatternLearner();
  private gapAnalyzer = new GapAnalyzer();

  // Markov chain: 1st order
  private markov1: Map<string, MarkovNode> = new Map();
  // Markov chain: 2nd order
  private markov2: Map<string, MarkovNode> = new Map();

  // ---- Dynamic system weighting ----
  private systemWeights: Record<string, { recentWins: number; recentTotal: number; overallWins: number; overallTotal: number }> = {
    beem: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
    twoDozen: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
    sameDozen: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
    deep4: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
    markov: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
    gap: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
    recovery: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
  };
  private readonly recentWindowSize = 20;

  // ---- Recovery mode tracking ----
  private consecutiveMisses = 0;
  private isRecoveryMode = false;

  // ---- Same-dozen streak ----
  private sameDozenStreakCount = 0;
  private sameDozenStreakDozen: Dozen = 0;

  // ---- Recurring miss dozen ----
  private recurringMissDozen: Map<number, number> = new Map(); // dozen → count

  // ---- Recent frequency tracking ----
  private recentDozens: number[] = [];

  // ---- Anti-consecutive-miss ----
  private lastMissedDozens: number[] = [];

  // ---- Strong Consecutive Miss Recovery (v4.1) ----
  private lastLostPredictionDozens: number[][] = []; // Track last N failed prediction pairs
  private hotDozenTracker: number[] = []; // Recent actual dozens for hot detection

  // ---- New v4.0 subsystems ----
  private bayesianEngine = new BayesianEngine();
  private entropyAnalyzer = new EntropyAnalyzer();
  private oscillationDetector = new OscillationDetector();
  private chiSquareAnalyzer = new ChiSquareAnalyzer();
  private windowedPerformance = new WindowedPerformanceTracker();
  private confidenceCalibrator = new ConfidenceCalibrator();
  private metaLearner = new MetaLearner();
  private anomalyDetector = new AnomalyDetector();
  private noiseFilter = new NoiseReductionFilter();

  // ---- Last prediction (for evaluation) ----
  private lastPrediction: SystemPrediction | null = null;
  private lastPredictedDozens: number[] = [];

  // ---- Overall stats ----
  private totalWins = 0;
  private totalLosses = 0;
  private totalScore = 0;

  // ===========================================================================
  // PUBLIC API
  // ===========================================================================

  /** Add a spin and get next prediction */
  addSpin(number: number): {
    prediction: SystemPrediction | null;
    previousResult: { isWin: boolean; explanation: string } | null;
    stats: {
      totalSpins: number;
      wins: number;
      losses: number;
      score: number;
      winRate: number;
    };
  } {
    const dozen = getDozen(number) as Dozen;

    // ---- Evaluate previous prediction ----
    let previousResult: { isWin: boolean; explanation: string } | null = null;

    if (this.lastPrediction && this.lastPredictedDozens.length > 0) {
      const isWin = dozen !== 0 && this.lastPredictedDozens.includes(dozen);
      previousResult = {
        isWin,
        explanation: isWin
          ? `✓ ${number} (D${dozen}) matched prediction ${formatPrediction(this.lastPredictedDozens)}`
          : `✗ ${number} (D${dozen}) missed prediction ${formatPrediction(this.lastPredictedDozens)}`,
      };

      // Update tracking
      if (isWin) {
        this.totalWins++;
        this.totalScore++;
        // v4.1: Reset consecutive misses fully on a WIN
        // Previous gradual recovery caused oscillation: miss-miss-win-miss-miss
        // Now: one WIN = full reset to 0, exit recovery mode immediately
        this.consecutiveMisses = 0;
        this.isRecoveryMode = false;
        // Clear recurring miss tracking on win — fresh start
        this.recurringMissDozen.clear();
        this.lastLostPredictionDozens = [];
      } else {
        this.totalLosses++;
        this.totalScore--;
        this.consecutiveMisses++;
        if (this.consecutiveMisses >= RECOVERY_MISS_THRESHOLD) {
          this.isRecoveryMode = true;
        }
        // Track recurring miss dozen
        if (dozen !== 0) {
          this.recurringMissDozen.set(dozen, (this.recurringMissDozen.get(dozen) || 0) + 1);
          this.lastMissedDozens.push(dozen);
          if (this.lastMissedDozens.length > 10) this.lastMissedDozens.shift();
        }
        // Track failed prediction pairs for anti-repetition
        this.lastLostPredictionDozens.push([...this.lastPredictedDozens].sort((a, b) => a - b));
        if (this.lastLostPredictionDozens.length > 5) this.lastLostPredictionDozens.shift();
      }

      // Update system weights
      this.updateSystemWeights(isWin);

      // Update pattern learner
      this.updatePatternLearner(dozen, isWin);

      // Update windowed performance
      this.windowedPerformance.record(isWin);

      // Update confidence calibrator
      if (this.lastPrediction.combined.confidence > 0) {
        this.confidenceCalibrator.record(this.lastPrediction.combined.confidence, isWin);
      }

      // Update anomaly detector
      const recentWinRate = this.windowedPerformance.compute().window10;
      this.anomalyDetector.record(recentWinRate);

      // Update meta-learner
      this.updateMetaLearner(isWin);

      // Update noise filter for each subsystem
      this.updateNoiseFilter(isWin);
    }

    // ---- Record the spin ----
    const spinRecord: SpinRecord = {
      number,
      dozen,
      timestamp: Date.now(),
    };
    this.spins.push(spinRecord);

    // Update all subsystems with the new spin
    this.gapAnalyzer.update(dozen);
    this.bayesianEngine.updatePrior(dozen, this.getPatternKey());
    this.entropyAnalyzer.update(dozen);
    this.oscillationDetector.update(dozen);
    this.chiSquareAnalyzer.update(dozen);
    this.updateMarkovChains(dozen);
    this.updateSameDozenStreak(dozen);
    this.recentDozens.push(dozen);
    if (this.recentDozens.length > 30) this.recentDozens.shift();

    // Track hot dozen (which dozen appears most in recent spins)
    if (dozen > 0) {
      this.hotDozenTracker.push(dozen);
      if (this.hotDozenTracker.length > HOT_DOZEN_WINDOW) this.hotDozenTracker.shift();
    }

    // ---- Generate next prediction ----
    const prediction = this.generatePrediction();

    // Record the prediction for next evaluation
    this.lastPrediction = prediction;
    this.lastPredictedDozens = prediction ? prediction.combined.dozens : [];

    // ---- Create history entry ----
    if (previousResult) {
      this.predictionHistory.push({
        uniqueId: ++this.uniqueIdCounter,
        result: previousResult.isWin ? 'WIN' : 'MISS',
        triggerNumber: number,
        totalNumber: this.spins.length,
        isWin: previousResult.isWin,
        explanation: previousResult.explanation,
        system1Result: this.lastPrediction ? this.lastPrediction.system1.label : 'N/A',
        system2Result: this.lastPrediction ? this.lastPrediction.system2.label : 'N/A',
        system3Result: this.lastPrediction ? this.lastPrediction.system3.label : 'N/A',
        combinedResult: prediction ? prediction.combined.label : 'wait',
        patternType: prediction ? prediction.patternType : 'wait',
      });
    }

    const totalPredictions = this.totalWins + this.totalLosses;
    return {
      prediction,
      previousResult,
      stats: {
        totalSpins: this.spins.length,
        wins: this.totalWins,
        losses: this.totalLosses,
        score: this.totalScore,
        winRate: totalPredictions > 0 ? this.totalWins / totalPredictions : 0,
      },
    };
  }

  /** Undo the last spin */
  undo(): void {
    if (this.spins.length === 0) return;
    this.spins.pop();
    if (this.predictionHistory.length > 0) {
      this.predictionHistory.pop();
    }
    // Note: full undo of all subsystems is complex; in practice
    // we'd snapshot state. For simplicity, we mark that undo occurred.
  }

  /** Clear all state */
  clear(): void {
    this.spins = [];
    this.predictionHistory = [];
    this.uniqueIdCounter = 0;
    this.patternLearner = new PatternLearner();
    this.gapAnalyzer = new GapAnalyzer();
    this.markov1.clear();
    this.markov2.clear();
    this.bayesianEngine = new BayesianEngine();
    this.entropyAnalyzer = new EntropyAnalyzer();
    this.oscillationDetector = new OscillationDetector();
    this.chiSquareAnalyzer.reset();
    this.windowedPerformance = new WindowedPerformanceTracker();
    this.confidenceCalibrator = new ConfidenceCalibrator();
    this.metaLearner = new MetaLearner();
    this.anomalyDetector = new AnomalyDetector();
    this.noiseFilter = new NoiseReductionFilter();
    this.consecutiveMisses = 0;
    this.isRecoveryMode = false;
    this.sameDozenStreakCount = 0;
    this.sameDozenStreakDozen = 0;
    this.recurringMissDozen.clear();
    this.recentDozens = [];
    this.lastMissedDozens = [];
    this.lastPrediction = null;
    this.lastPredictedDozens = [];
    this.totalWins = 0;
    this.totalLosses = 0;
    this.totalScore = 0;
    this.systemWeights = {
      beem: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
      twoDozen: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
      sameDozen: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
      deep4: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
      markov: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
      gap: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
      recovery: { recentWins: 0, recentTotal: 0, overallWins: 0, overallTotal: 0 },
    };
  }

  /** Get current stats */
  getStats(): {
    totalSpins: number;
    wins: number;
    losses: number;
    score: number;
    winRate: number;
    entropy: EntropyState;
    chiSquare: ChiSquareState;
    windowedPerformance: WindowedPerformance;
    anomaly: { isAnomaly: boolean; mean: number; std: number; recoveryProgress: number };
    gapData: Record<number, { gap: number; dueScore: number; overdue: boolean }>;
    bayesian: BayesianState;
    metaLearner: MetaLearnerState;
    oscillation: OscillationState;
    confidenceCalibration: { avgError: number; overConfidentBuckets: number; totalBuckets: number };
  } {
    const totalPredictions = this.totalWins + this.totalLosses;
    return {
      totalSpins: this.spins.length,
      wins: this.totalWins,
      losses: this.totalLosses,
      score: this.totalScore,
      winRate: totalPredictions > 0 ? this.totalWins / totalPredictions : 0,
      entropy: this.entropyAnalyzer.getState(),
      chiSquare: this.chiSquareAnalyzer.compute(),
      windowedPerformance: this.windowedPerformance.compute(),
      anomaly: this.anomalyDetector.getInfo(),
      gapData: this.gapAnalyzer.getGapData(),
      bayesian: this.bayesianEngine.getState(),
      metaLearner: this.metaLearner.getState(),
      oscillation: this.oscillationDetector.detect(),
      confidenceCalibration: this.confidenceCalibrator.getOverallStats(),
    };
  }

  /** Get prediction history */
  getHistory(): HistoryEntry[] {
    return [...this.predictionHistory];
  }

  /** Get recent spins */
  getRecentSpins(count: number = 30): SpinRecord[] {
    return this.spins.slice(-count);
  }

  /** Get current prediction without adding a spin */
  getCurrentPrediction(): SystemPrediction | null {
    return this.lastPrediction;
  }

  /** Get current consecutive miss count (for auto-train status) */
  getConsecutiveMisses(): number {
    return this.consecutiveMisses;
  }

  /** Check if engine is in recovery mode */
  isInRecoveryMode(): boolean {
    return this.isRecoveryMode;
  }

  /** Get all pattern memory entries for persistence */
  getPatternMemory(): { patternKey: string; predictedDozens: number[]; hitCount: number; missCount: number; weight: number; emaWeight: number; bayesianPrior: number; bayesianPosterior: number }[] {
    return this.patternLearner.getAll().map(entry => ({
      patternKey: entry.patternKey,
      predictedDozens: entry.predictedDozens,
      hitCount: entry.hitCount,
      missCount: entry.missCount,
      weight: entry.weight,
      emaWeight: entry.emaWeight,
      bayesianPrior: entry.bayesianPrior,
      bayesianPosterior: entry.bayesianPosterior,
    }));
  }

  // ===========================================================================
  // PREDICTION PIPELINE
  // Combined: Pattern Tables → AI Override → Markov → Bayesian → Gap →
  //   Streak → Oscillation → Chi-Square → Recovery → Meta-Selection →
  //   Ensemble Fusion → Entropy Filter → Confidence Calibration → Final
  // ===========================================================================

  private generatePrediction(): SystemPrediction | null {
    if (this.spins.length < 3) return null;

    // ---- Step 1: Pattern Table Lookups ----
    const beemPred = this.lookupBEEM();
    const twoDozenPred = this.lookupTwoDozen();
    const sameDozenPred = this.lookupSameDozen();
    const deep4Pred = this.lookupDeep4();

    // ---- Step 2: Markov Chain Prediction ----
    const markovPred = this.predictMarkov();

    // ---- Step 3: Gap-based Prediction ----
    const gapPred = this.predictGap();

    // ---- Step 4: Bayesian Prediction ----
    const bayesianPred = this.predictBayesian();

    // ---- Step 5: Oscillation Prediction ----
    const oscillationPred = this.oscillationDetector.predict();

    // ---- Step 6: Chi-Square Prediction ----
    const chiSquarePred = this.chiSquareAnalyzer.predict();

    // ---- Step 7: Recovery Mode Prediction ----
    const recoveryPred = this.predictRecovery();

    // ---- Step 8: Consensus / Vote-based Selection ----
    const allPredictions: { dozens: number[]; confidence: number; source: string; patternType: PatternType }[] = [];

    if (beemPred) allPredictions.push({ ...beemPred, source: 'beem', patternType: 'beem' });
    if (twoDozenPred) allPredictions.push({ ...twoDozenPred, source: 'twoDozen', patternType: 'new' });
    if (sameDozenPred) allPredictions.push({ ...sameDozenPred, source: 'sameDozen', patternType: 'i' });
    if (deep4Pred) allPredictions.push({ ...deep4Pred, source: 'deep4', patternType: 'j' });
    if (markovPred) allPredictions.push({ ...markovPred, source: 'markov', patternType: 'k' });
    if (gapPred) allPredictions.push({ ...gapPred, source: 'gap', patternType: 'gap-last' });
    if (bayesianPred) allPredictions.push({ ...bayesianPred, source: 'bayesian', patternType: 'bayesian' });
    if (oscillationPred) allPredictions.push({ ...oscillationPred, source: 'oscillation', patternType: 'oscillation' });
    if (chiSquarePred) allPredictions.push({ ...chiSquarePred, source: 'chiSquare', patternType: 'chi-squared' });
    if (recoveryPred) allPredictions.push({ ...recoveryPred, source: 'recovery', patternType: 'critical-recovery' });

    if (allPredictions.length === 0) {
      // Default: predict the two most frequent recent dozens
      return this.defaultPrediction();
    }

    // ---- Step 9: AI Learning Override ----
    const overridden = this.applyAILearningOverride(allPredictions);

    // ---- Step 10: Recent Frequency Analysis ----
    const freqAdjusted = this.applyRecentFrequencyBoost(overridden);

    // ---- Step 11: Anti-consecutive-miss adjustment ----
    const antiMissAdjusted = this.applyAntiConsecutiveMiss(freqAdjusted);

    // ---- Step 12: Same-Dozen Streak Detection ----
    const streakPred = this.predictStreak();
    if (streakPred) {
      antiMissAdjusted.push({ ...streakPred, source: 'streak', patternType: 'hot-streak' });
    }

    // ---- Step 13: Ensemble Fusion (Borda Count) ----
    const fused = this.ensembleFusion(antiMissAdjusted);

    // ---- Step 13.5: AGGRESSIVE Consecutive Miss Override ----
    // This is the LAST line of defense — after fusion, before confidence adjustment
    // If 3+ consecutive misses, FORCE change the prediction
    const missOverridden = this.applyStrongConsecutiveMissOverride(fused);

    // ---- Step 14: Entropy Filter ----
    const entropyModulated = this.entropyAnalyzer.modulateConfidence(missOverridden.confidence);

    // ---- Step 15: Confidence Calibration ----
    const calibrated = this.confidenceCalibrator.calibrate(entropyModulated);

    // ---- Step 16: Noise Filter ----
    const noiseFiltered = this.noiseFilter.filter('combined', calibrated.adjustedConfidence);

    // ---- Step 17: Anomaly Detection adjustment ----
    const anomalyMultiplier = this.anomalyDetector.getConfidenceMultiplier();
    const finalConfidence = Math.min(0.95, noiseFiltered * anomalyMultiplier);

    // ---- Step 18: Windowed Performance threshold adjustment ----
    const thresholdAdj = this.windowedPerformance.getThresholdAdjustment();

    // ---- Step 19: Meta-Learner Selection ----
    // When in strong recovery mode, use the override result directly
    // Otherwise, apply meta-learner for normal operation
    const afterMeta = this.consecutiveMisses >= STRONG_RECOVERY_THRESHOLD
      ? missOverridden  // Force override — don't let meta-learner revert
      : this.applyMetaSelection(antiMissAdjusted, missOverridden);

    // ---- Step 20: HOT DOZEN FORCE-INCLUDE (ABSOLUTE LAST STEP) ----
    // This is the FINAL override — nothing can override this
    // If a dozen is dominating recent results, ALWAYS include it
    const finalDozens = this.applyHotDozenForceInclude(afterMeta);

    // Build the final system prediction
    const patternKey = this.getPatternKey();
    const result: SystemPrediction = {
      system1: this.buildSubPrediction(beemPred, 'BEEM', 'beem'),
      system2: this.buildSubPrediction(twoDozenPred || markovPred, 'Pattern', 'new'),
      system3: this.buildSubPrediction(sameDozenPred || deep4Pred, 'Deep', 'i'),
      combined: {
        dozens: finalDozens.dozens,
        label: formatPrediction(finalDozens.dozens),
        patternType: finalDozens.patternType as PatternType,
        confidence: finalConfidence,
        source: finalDozens.source,
      },
      patternKey,
      patternType: finalDozens.patternType as PatternType,
      metaInfo: {
        dominantSource: finalDozens.source,
        agreementLevel: this.computeAgreement(antiMissAdjusted),
        entropyScore: this.entropyAnalyzer.computeEntropy(),
        signalQuality: this.entropyAnalyzer.getNoiseLevel() === 'low' ? 0.8 : this.entropyAnalyzer.getNoiseLevel() === 'medium' ? 0.5 : 0.2,
        bayesianConfidence: this.bayesianEngine.getState().posterior[finalDozens.dozens[0]] || 0.33,
        anomalyDetected: this.anomalyDetector.isAnomaly(),
        metaSelectedSystem: this.metaLearner.getState().bestSubsystem,
        fusionWeights: this.getFusionWeights(antiMissAdjusted),
      },
    };

    return result;
  }

  // ===========================================================================
  // PATTERN TABLE LOOKUPS (exact from combov4)
  // ===========================================================================

  private lookupBEEM(): Prediction | null {
    const key = this.getBEEMKey();
    if (!key) return null;

    const s1 = BEEM_SYSTEM1[key];
    const s2 = BEEM_SYSTEM2[key];
    const s3 = BEEM_SYSTEM3[key];

    if (!s1 || !s2 || !s3) return null;

    // Weight by pattern learner
    const w1 = this.patternLearner.getWeight(`beem1:${key}`);
    const w2 = this.patternLearner.getWeight(`beem2:${key}`);
    const w3 = this.patternLearner.getWeight(`beem3:${key}`);

    // Use the system with highest learned weight
    const weights = [
      { dozens: s1, weight: w1 },
      { dozens: s2, weight: w2 },
      { dozens: s3, weight: w3 },
    ];
    weights.sort((a, b) => b.weight - a.weight);

    return {
      dozens: weights[0].dozens,
      label: formatPrediction(weights[0].dozens),
      patternType: 'beem',
      confidence: Math.min(0.9, 0.5 + (weights[0].weight - 1) * 0.2),
    };
  }

  private lookupTwoDozen(): Prediction | null {
    const key = this.getTwoDozenKey();
    if (!key) return null;

    const s1 = TWO_DOZEN_SYSTEM1[key];
    const s2 = TWO_DOZEN_SYSTEM2[key];
    const s3 = TWO_DOZEN_SYSTEM3[key];

    if (!s1 || !s2 || !s3) return null;

    const w1 = this.patternLearner.getWeight(`td1:${key}`);
    const w2 = this.patternLearner.getWeight(`td2:${key}`);
    const w3 = this.patternLearner.getWeight(`td3:${key}`);

    const weights = [
      { dozens: s1, weight: w1 },
      { dozens: s2, weight: w2 },
      { dozens: s3, weight: w3 },
    ];
    weights.sort((a, b) => b.weight - a.weight);

    return {
      dozens: weights[0].dozens,
      label: formatPrediction(weights[0].dozens),
      patternType: 'new',
      confidence: Math.min(0.9, 0.5 + (weights[0].weight - 1) * 0.2),
    };
  }

  private lookupSameDozen(): Prediction | null {
    const key = this.getSameDozenKey();
    if (!key) return null;

    const s1 = SAME_DOZEN_SYSTEM1[key];
    const s2 = SAME_DOZEN_SYSTEM2[key];
    const s3 = SAME_DOZEN_SYSTEM3[key];

    if (!s1 || !s2 || !s3) return null;

    const w1 = this.patternLearner.getWeight(`sd1:${key}`);
    const w2 = this.patternLearner.getWeight(`sd2:${key}`);
    const w3 = this.patternLearner.getWeight(`sd3:${key}`);

    const weights = [
      { dozens: s1, weight: w1 },
      { dozens: s2, weight: w2 },
      { dozens: s3, weight: w3 },
    ];
    weights.sort((a, b) => b.weight - a.weight);

    return {
      dozens: weights[0].dozens,
      label: formatPrediction(weights[0].dozens),
      patternType: 'i',
      confidence: Math.min(0.85, 0.45 + (weights[0].weight - 1) * 0.2),
    };
  }

  private lookupDeep4(): Prediction | null {
    const key = this.getDeep4Key();
    if (!key) return null;

    const result = DEEP4_SYSTEM[key];
    if (!result) return null;

    const w = this.patternLearner.getWeight(`deep4:${key}`);

    return {
      dozens: result,
      label: formatPrediction(result),
      patternType: 'j',
      confidence: Math.min(0.9, 0.55 + (w - 1) * 0.25),
    };
  }

  // ===========================================================================
  // MARKOV CHAIN PREDICTION
  // ===========================================================================

  private updateMarkovChains(dozen: Dozen): void {
    if (dozen === 0) return;

    // 1st order Markov: transition from previous dozen
    if (this.spins.length >= 2) {
      const prevDozen = this.spins[this.spins.length - 2].dozen;
      if (prevDozen !== 0) {
        const key = `${prevDozen}`;
        let node = this.markov1.get(key);
        if (!node) {
          node = { transitions: {}, totalTransitions: 0, lastUpdated: Date.now() };
          this.markov1.set(key, node);
        }
        node.transitions[dozen] = (node.transitions[dozen] || 0) + 1;
        node.totalTransitions++;
        node.lastUpdated = Date.now();
      }
    }

    // 2nd order Markov: transition from previous two dozens
    if (this.spins.length >= 3) {
      const d1 = this.spins[this.spins.length - 3].dozen;
      const d2 = this.spins[this.spins.length - 2].dozen;
      if (d1 !== 0 && d2 !== 0) {
        const key = `${d1}-${d2}`;
        let node = this.markov2.get(key);
        if (!node) {
          node = { transitions: {}, totalTransitions: 0, lastUpdated: Date.now() };
          this.markov2.set(key, node);
        }
        node.transitions[dozen] = (node.transitions[dozen] || 0) + 1;
        node.totalTransitions++;
        node.lastUpdated = Date.now();
      }
    }
  }

  private predictMarkov(): Prediction | null {
    if (this.spins.length < 2) return null;

    const lastDozen = this.spins[this.spins.length - 1].dozen;
    if (lastDozen === 0) return null;

    // Try 2nd order first (more specific)
    let predictions: { dozen: number; probability: number }[] = [];

    if (this.spins.length >= 3) {
      const prev2 = this.spins[this.spins.length - 2].dozen;
      if (prev2 !== 0) {
        const key2 = `${prev2}-${lastDozen}`;
        const node2 = this.markov2.get(key2);
        if (node2 && node2.totalTransitions >= 3) {
          predictions = this.getTopTransitions(node2);
        }
      }
    }

    // Fall back to 1st order
    if (predictions.length < 2) {
      const key1 = `${lastDozen}`;
      const node1 = this.markov1.get(key1);
      if (node1 && node1.totalTransitions >= 3) {
        predictions = this.getTopTransitions(node1);
      }
    }

    if (predictions.length < 2) return null;

    const topTwo = predictions.slice(0, 2);
    const confidence = Math.min(0.85, (topTwo[0].probability + topTwo[1].probability) / 2);

    return {
      dozens: topTwo.map(p => p.dozen),
      label: formatPrediction(topTwo.map(p => p.dozen)),
      patternType: 'k',
      confidence,
    };
  }

  private getTopTransitions(node: MarkovNode): { dozen: number; probability: number }[] {
    const entries = Object.entries(node.transitions)
      .map(([dozen, count]) => ({
        dozen: Number(dozen),
        probability: count / node.totalTransitions,
      }))
      .sort((a, b) => b.probability - a.probability);
    return entries;
  }

  // ===========================================================================
  // GAP-BASED PREDICTION
  // ===========================================================================

  private predictGap(): Prediction | null {
    const coldest = this.gapAnalyzer.getColdestDozen();
    const secondColdest = this.gapAnalyzer.getSecondColdest();

    if (!this.gapAnalyzer.isOverdue(coldest)) return null;

    const dozens = [coldest, secondColdest].sort((a, b) => a - b);
    const confidence = Math.min(0.8, 0.5 + this.gapAnalyzer.getDueScore(coldest) * 0.05);

    return {
      dozens,
      label: formatPrediction(dozens),
      patternType: this.gapAnalyzer.isOverdue(secondColdest) ? 'critical-gap' : 'gap-last',
      confidence,
      source: `Gap(coldest=D${coldest}, gap=${this.gapAnalyzer.getGap(coldest)})`,
    };
  }

  // ===========================================================================
  // BAYESIAN PREDICTION
  // ===========================================================================

  private predictBayesian(): Prediction | null {
    const patternKey = this.getPatternKey();
    const result = this.bayesianEngine.predict(patternKey);
    if (!result) return null;

    // Combine with Markov
    const markovPred = this.predictMarkov();
    if (markovPred) {
      const combined = this.bayesianEngine.combineWithMarkov(
        markovPred.dozens,
        0.4, // Markov weight
        0.6  // Bayesian weight
      );
      return {
        dozens: combined,
        label: formatPrediction(combined),
        patternType: 'bayesian',
        confidence: result.confidence,
        source: `Bayesian(posterior=${result.confidence.toFixed(2)})`,
      };
    }

    return {
      dozens: result.dozens,
      label: formatPrediction(result.dozens),
      patternType: 'bayesian',
      confidence: result.confidence,
      source: `Bayesian(posterior=${result.confidence.toFixed(2)})`,
    };
  }

  // ===========================================================================
  // RECOVERY MODE PREDICTION
  // ===========================================================================

  private predictRecovery(): Prediction | null {
    if (!this.isRecoveryMode) return null;

    // In recovery mode: use gap + recurring miss + last dozen
    const coldest = this.gapAnalyzer.getColdestDozen();

    // Find most recurring miss dozen
    let recurringDozen = 0;
    let maxCount = 0;
    this.recurringMissDozen.forEach((count, dozen) => {
      if (count > maxCount) {
        maxCount = count;
        recurringDozen = dozen;
      }
    });

    // Last spun dozen
    const lastDozen = this.spins.length > 0 ? this.spins[this.spins.length - 1].dozen : 0;

    // Combine: include coldest + recurring miss or last dozen
    const dozens: number[] = [coldest];
    if (recurringDozen > 0 && recurringDozen !== coldest) {
      dozens.push(recurringDozen);
    } else if (lastDozen > 0 && lastDozen !== coldest) {
      dozens.push(lastDozen);
    } else {
      // Default: include second coldest
      dozens.push(this.gapAnalyzer.getSecondColdest());
    }

    return {
      dozens: dozens.sort((a, b) => a - b),
      label: formatPrediction(dozens),
      patternType: 'critical-recovery',
      confidence: 0.5, // moderate confidence in recovery
      source: `Recovery(misses=${this.consecutiveMisses})`,
    };
  }

  // ===========================================================================
  // SAME-DOZEN STREAK DETECTION
  // ===========================================================================

  private updateSameDozenStreak(dozen: Dozen): void {
    if (dozen === 0) {
      this.sameDozenStreakCount = 0;
      this.sameDozenStreakDozen = 0;
      return;
    }

    if (dozen === this.sameDozenStreakDozen) {
      this.sameDozenStreakCount++;
    } else {
      this.sameDozenStreakCount = 1;
      this.sameDozenStreakDozen = dozen;
    }
  }

  private predictStreak(): Prediction | null {
    if (this.sameDozenStreakCount < STREAK_THRESHOLD) return null;
    if (this.sameDozenStreakDozen === 0) return null;

    const streakDozen = this.sameDozenStreakDozen as number;

    // CRITICAL FIX: If we're on a losing streak, DON'T bet against the hot streak!
    // If consecutive misses >= 2, predict the streak to CONTINUE (include streak dozen)
    // This prevents the pattern where we keep predicting "streak will break" 
    // but it keeps going, causing repeated misses
    if (this.consecutiveMisses >= 2) {
      // Include the streak dozen + the second most frequent recent dozen
      const secondDozen = this.getSecondHotDozen(streakDozen);
      const otherDozen = secondDozen > 0 ? secondDozen : [1, 2, 3].find(d => d !== streakDozen) || 1;
      const dozens = [streakDozen, otherDozen].sort((a, b) => a - b);

      return {
        dozens,
        label: formatPrediction(dozens),
        patternType: 'hot-streak',
        confidence: Math.min(0.85, 0.55 + this.sameDozenStreakCount * 0.05),
        source: `StreakFollow(D${streakDozen}×${this.sameDozenStreakCount},misses=${this.consecutiveMisses})`,
      };
    }

    // Normal: When streak detected, predict the OTHER two dozens (streak likely to break)
    const otherDozens = [1, 2, 3].filter(d => d !== streakDozen);

    return {
      dozens: otherDozens,
      label: formatPrediction(otherDozens),
      patternType: 'hot-streak',
      confidence: Math.min(0.8, 0.5 + this.sameDozenStreakCount * 0.05),
      source: `Streak(D${streakDozen}×${this.sameDozenStreakCount})`,
    };
  }

  // ===========================================================================
  // AI LEARNING OVERRIDE — replace prediction if AI weight > 1.3x original
  // ===========================================================================

  private applyAILearningOverride(
    predictions: { dozens: number[]; confidence: number; source: string; patternType: PatternType }[]
  ): { dozens: number[]; confidence: number; source: string; patternType: PatternType }[] {
    return predictions.map(pred => {
      const learnerWeight = this.patternLearner.getWeight(pred.source);
      if (learnerWeight > AI_OVERRIDE_THRESHOLD) {
        // AI learning suggests this prediction is significantly better
        const aiPrediction = this.getAIPrediction();
        if (aiPrediction) {
          return {
            ...aiPrediction,
            patternType: 'ai-learned' as PatternType,
            source: `AI-Override(${pred.source})`,
            confidence: Math.min(0.95, pred.confidence * (learnerWeight / AI_OVERRIDE_THRESHOLD)),
          };
        }
      }
      return pred;
    });
  }

  /** Get AI-learned best prediction based on pattern memory */
  private getAIPrediction(): { dozens: number[]; confidence: number } | null {
    // Use pattern learner to find the best-known pattern
    const patternKey = this.getPatternKey();
    const weight = this.patternLearner.getWeight(patternKey);
    const posterior = this.patternLearner.getBayesianPosterior(patternKey);

    if (weight < 1.0) return null;

    // Use Bayesian posterior to determine which dozens are most likely
    const scores: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    for (const d of [1, 2, 3]) {
      scores[d] = this.bayesianEngine.getPosterior(d) * weight;
    }
    const sorted = ([1, 2, 3] as number[]).sort((a, b) => scores[b] - scores[a]);
    return {
      dozens: sorted.slice(0, 2),
      confidence: Math.min(0.9, posterior * weight),
    };
  }

  // ===========================================================================
  // RECENT FREQUENCY ANALYSIS — boost pairs with frequent dozens in last 10
  // ===========================================================================

  private applyRecentFrequencyBoost(
    predictions: { dozens: number[]; confidence: number; source: string; patternType: PatternType }[]
  ): { dozens: number[]; confidence: number; source: string; patternType: PatternType }[] {
    if (this.recentDozens.length < 5) return predictions;

    const last10 = this.recentDozens.slice(-10);
    const freq: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    for (const d of last10) {
      if (d > 0) freq[d]++;
    }

    return predictions.map(pred => {
      const matchCount = pred.dozens.reduce((sum, d) => sum + (freq[d] || 0), 0);
      const maxMatch = last10.filter(d => d > 0).length;
      if (maxMatch === 0) return pred;

      const freqRatio = matchCount / maxMatch;
      const boost = freqRatio > 0.5 ? 0.05 : 0; // slight boost if prediction matches frequent dozens

      return {
        ...pred,
        confidence: Math.min(0.95, pred.confidence + boost),
      };
    });
  }

  // ===========================================================================
  // ANTI-CONSECUTIVE-MISS ADJUSTMENT — shift toward missed dozens after 2+ misses
  // ===========================================================================

  private applyAntiConsecutiveMiss(
    predictions: { dozens: number[]; confidence: number; source: string; patternType: PatternType }[]
  ): { dozens: number[]; confidence: number; source: string; patternType: PatternType }[] {
    if (this.consecutiveMisses < 2) return predictions;

    // After 2+ consecutive misses, shift predictions toward the dozens that appeared during misses
    if (this.lastMissedDozens.length < 2) return predictions;

    const missedFreq: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    for (const d of this.lastMissedDozens) {
      if (d > 0) missedFreq[d]++;
    }

    // Get the two most frequent miss dozens
    const sorted = ([1, 2, 3] as number[]).sort((a, b) => missedFreq[b] - missedFreq[a]);
    const missDozens = sorted.slice(0, 2);

    // Add a prediction based on miss dozens
    predictions.push({
      dozens: missDozens,
      confidence: 0.55 + this.consecutiveMisses * 0.03,
      source: 'anti-miss',
      patternType: 'recurring-override',
    });

    return predictions;
  }

  // ===========================================================================
  // AGGRESSIVE CONSECUTIVE MISS RECOVERY — FORCE override after 3+ misses
  // This is the LAST line of defense. If we keep missing, we MUST change.
  // ===========================================================================

  /** Get the "hot dozen" — the dozen appearing most frequently in recent actual results */
  private getHotDozen(): number {
    if (this.hotDozenTracker.length < 3) return 0;
    const freq: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    for (const d of this.hotDozenTracker) {
      if (d > 0) freq[d]++;
    }
    let hotDozen = 1;
    let maxFreq = 0;
    for (const d of [1, 2, 3]) {
      if (freq[d] > maxFreq) {
        maxFreq = freq[d];
        hotDozen = d;
      }
    }
    // Only return as "hot" if it's significantly dominant (>= 40% of recent results)
    const total = freq[1] + freq[2] + freq[3];
    if (total > 0 && maxFreq / total >= 0.4) {
      return hotDozen;
    }
    return 0; // No clear hot dozen
  }

  /** Get the second "hot dozen" — the second most frequent */
  private getSecondHotDozen(excludeDozen: number): number {
    if (this.hotDozenTracker.length < 3) return 0;
    const freq: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    for (const d of this.hotDozenTracker) {
      if (d > 0) freq[d]++;
    }
    let secondHot = 0;
    let maxFreq = 0;
    for (const d of [1, 2, 3]) {
      if (d !== excludeDozen && freq[d] > maxFreq) {
        maxFreq = freq[d];
        secondHot = d;
      }
    }
    return secondHot;
  }

  /** Check if a prediction pair has been used and failed recently */
  private isRecentlyFailedPair(dozens: number[]): boolean {
    const key = [...dozens].sort((a, b) => a - b).join(',');
    const recentFails = this.lastLostPredictionDozens.slice(-3);
    return recentFails.some(failed => {
      const failKey = [...failed].sort((a, b) => a - b).join(',');
      return failKey === key;
    });
  }

  /**
   * HOT DOZEN FORCE-INCLUDE — The absolute final override.
   * If any dozen appears >=40% of recent results, ALWAYS include it in the prediction.
   * This runs AFTER meta-selection, so nothing can override it.
   * This is the definitive fix for the "keeps missing D3" problem.
   */
  private applyHotDozenForceInclude(
    prediction: { dozens: number[]; confidence: number; source: string; patternType: PatternType }
  ): { dozens: number[]; confidence: number; source: string; patternType: PatternType } {
    const hotDozen = this.getHotDozen();
    
    if (hotDozen > 0 && !prediction.dozens.includes(hotDozen)) {
      // The hot dozen is NOT in our prediction — FORCE include it
      const recentFreq: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
      for (const d of this.hotDozenTracker) {
        if (d > 0) recentFreq[d]++;
      }
      
      // Replace the predicted dozen that appears LEAST frequently
      const lessFreq = prediction.dozens.reduce((min, d) => 
        (recentFreq[d] || 0) < (recentFreq[min] || 0) ? d : min
      , prediction.dozens[0]);
      
      const newDozens = prediction.dozens
        .filter(d => d !== lessFreq)
        .concat([hotDozen])
        .sort((a, b) => a - b);
      
      return {
        dozens: newDozens,
        confidence: prediction.confidence,
        source: `HotForce(D${hotDozen}+${prediction.source.substring(0, 20)})`,
        patternType: prediction.patternType,
      };
    }
    
    return prediction;
  }

  /**
   * Apply STRONG consecutive miss recovery.
   * This runs AFTER ensemble fusion and BEFORE meta-selection.
   * Handles the 3+ and 5+ consecutive miss scenarios.
   */
  private applyStrongConsecutiveMissOverride(
    fused: { dozens: number[]; confidence: number; source: string; patternType: PatternType }
  ): { dozens: number[]; confidence: number; source: string; patternType: PatternType } {
    if (this.consecutiveMisses < STRONG_RECOVERY_THRESHOLD) {
      return fused; // Normal mode — HotForce is handled separately
    }

    const hotDozen = this.getHotDozen();
    const secondHot = this.getSecondHotDozen(hotDozen);

    // Find the most recurring miss dozen (the one that keeps appearing but we keep missing)
    let recurringDozen = 0;
    let maxCount = 0;
    this.recurringMissDozen.forEach((count, dozen) => {
      if (count > maxCount) {
        maxCount = count;
        recurringDozen = dozen;
      }
    });

    let overrideDozens: number[];
    let overrideSource: string;
    let overrideConfidence: number;

    if (this.consecutiveMisses >= CRITICAL_RECOVERY_THRESHOLD) {
      // ===== CRITICAL MODE (4+ misses) =====
      // ALL systems failed — use maximum diversity strategy
      // Combine: hottest recent dozen + coldest gap dozen + NEVER repeat last failed pair
      
      const coldest = this.gapAnalyzer.getColdestDozen();
      const secondColdest = this.gapAnalyzer.getSecondColdest();
      const candidates = new Set<number>();
      
      // Priority 1: The coldest dozen (gap theory — STRONGEST "due" signal)
      if (coldest > 0) candidates.add(coldest);
      // Priority 2: Hot dozen (what's actually appearing)
      if (hotDozen > 0) candidates.add(hotDozen);
      // Priority 3: Second coldest (also "due")
      if (secondColdest > 0 && candidates.size < 2) candidates.add(secondColdest);
      // Priority 4: Second hot
      if (secondHot > 0 && candidates.size < 2) candidates.add(secondHot);
      // Priority 5: Recurring miss dozen
      if (recurringDozen > 0 && candidates.size < 2) candidates.add(recurringDozen);
      
      // Ensure we have exactly 2 dozens
      const candidateArray = Array.from(candidates);
      if (candidateArray.length < 2) {
        for (const d of [1, 2, 3]) {
          if (!candidateArray.includes(d)) {
            candidateArray.push(d);
            if (candidateArray.length >= 2) break;
          }
        }
      }
      
      // CRITICAL: Anti-repetition — if this pair was tried and failed, pick the OPPOSITE pair
      if (this.isRecentlyFailedPair(candidateArray.slice(0, 2))) {
        // Pick the pair that includes coldest but NOT the recently failed pair
        const allPairs = [[1, 2], [1, 3], [2, 3]];
        const failedKeys = this.lastLostPredictionDozens.slice(-3).map(p => 
          [...p].sort((a, b) => a - b).join(',')
        );
        // Find pairs that include coldest and haven't been tried recently
        const freshPairs = allPairs.filter(pair => {
          const key = pair.join(',');
          return !failedKeys.includes(key) && pair.includes(coldest);
        });
        if (freshPairs.length > 0) {
          overrideDozens = freshPairs[0];
        } else {
          // Last resort: pick a pair that hasn't been tried
          const anyFreshPair = allPairs.filter(pair => !failedKeys.includes(pair.join(',')));
          overrideDozens = anyFreshPair.length > 0 ? anyFreshPair[0] : [coldest, secondColdest > 0 ? secondColdest : 1];
        }
      } else {
        overrideDozens = candidateArray.slice(0, 2).sort((a, b) => a - b);
      }
      
      overrideSource = `CRITICAL(cold=D${coldest},hot=D${hotDozen},misses=${this.consecutiveMisses})`;
      overrideConfidence = 0.5;
      
    } else if (this.consecutiveMisses >= EMERGENCY_RECOVERY_THRESHOLD) {
      // ===== EMERGENCY MODE (3 misses) =====
      // Strategy: Include hot dozen + recurring miss dozen + gap-based coldest
      // We MUST catch the next one — use EVERY signal available
      
      const coldest = this.gapAnalyzer.getColdestDozen();
      const candidates = new Set<number>();
      
      // Always include hot dozen
      if (hotDozen > 0) candidates.add(hotDozen);
      // Include recurring miss dozen (the one that keeps surprising us)
      if (recurringDozen > 0) candidates.add(recurringDozen);
      // Include coldest dozen (gap theory — it's "due")
      if (coldest > 0) candidates.add(coldest);
      // Include second hot as fallback
      if (secondHot > 0) candidates.add(secondHot);
      
      // Pick top 2 from candidates, prioritizing hot + recurring
      const candidateArray = Array.from(candidates);
      // Priority: hot > recurring > coldest > second hot
      candidateArray.sort((a, b) => {
        const aPriority = a === hotDozen ? 4 : a === recurringDozen ? 3 : a === coldest ? 2 : 1;
        const bPriority = b === hotDozen ? 4 : b === recurringDozen ? 3 : b === coldest ? 2 : 1;
        return bPriority - aPriority;
      });
      
      overrideDozens = candidateArray.slice(0, 2).sort((a, b) => a - b);
      overrideSource = `EMERGENCY(hot=D${hotDozen},recur=D${recurringDozen},misses=${this.consecutiveMisses})`;
      overrideConfidence = 0.55; // Moderate — we're trying something different
      
    } else if (this.consecutiveMisses >= STRONG_RECOVERY_THRESHOLD + 1) {
      // ===== STRONG RECOVERY (3 misses — triggers at STRONG+1=3) =====
      // Strategy: Include hot + recurring miss — switch to what's actually appearing
      
      const candidates: number[] = [];
      if (hotDozen > 0) candidates.push(hotDozen);
      if (recurringDozen > 0 && recurringDozen !== hotDozen) candidates.push(recurringDozen);
      if (secondHot > 0 && candidates.length < 2) candidates.push(secondHot);
      
      // Fallback if we don't have enough
      if (candidates.length < 2) {
        for (const d of [1, 2, 3]) {
          if (!candidates.includes(d)) {
            candidates.push(d);
            if (candidates.length >= 2) break;
          }
        }
      }
      
      overrideDozens = candidates.slice(0, 2).sort((a, b) => a - b);
      overrideSource = `StrongRecovery(hot=D${hotDozen},recur=D${recurringDozen},misses=${this.consecutiveMisses})`;
      overrideConfidence = 0.5;
      
    } else {
      // ===== MODERATE RECOVERY (2 misses) =====
      // Strategy: Force include the hot dozen in the prediction
      // If hot dozen is already in our prediction, include recurring miss dozen instead
      
      if (fused.dozens.includes(hotDozen)) {
        // Hot dozen already included — add the recurring miss dozen instead
        const otherDozen = recurringDozen > 0 && !fused.dozens.includes(recurringDozen)
          ? recurringDozen
          : [1, 2, 3].find(d => !fused.dozens.includes(d) && d !== hotDozen) || fused.dozens[0];
        overrideDozens = [hotDozen, otherDozen].sort((a, b) => a - b);
      } else {
        // Replace the less frequent predicted dozen with hot dozen
        overrideDozens = [hotDozen, fused.dozens[0]].sort((a, b) => a - b);
      }
      
      overrideSource = `Recovery+2(hot=D${hotDozen},misses=${this.consecutiveMisses})`;
      overrideConfidence = 0.5;
    }

    // ===== ANTI-REPETITION CHECK =====
    // If our override pair was already tried and failed, try a DIFFERENT pair
    if (this.isRecentlyFailedPair(overrideDozens)) {
      // Try the third possible pair that includes the hot dozen
      const allPairs = [[1, 2], [1, 3], [2, 3]];
      const triedKeys = this.lastLostPredictionDozens.slice(-3).map(p => 
        [...p].sort((a, b) => a - b).join(',')
      );
      
      // Priority: pairs that include hot dozen, then any untried pair
      const untriedPairs = allPairs.filter(pair => {
        const key = pair.join(',');
        return !triedKeys.includes(key);
      });
      
      // Among untried, prefer those with hot dozen
      const hotPairs = untriedPairs.filter(p => p.includes(hotDozen));
      
      if (hotPairs.length > 0) {
        overrideDozens = hotPairs[0];
        overrideSource = `AntiRepeat+hot(hot=D${hotDozen},misses=${this.consecutiveMisses})`;
      } else if (untriedPairs.length > 0) {
        overrideDozens = untriedPairs[0];
        overrideSource = `AntiRepeat(misses=${this.consecutiveMisses})`;
      }
      // If ALL pairs tried, keep the override as-is (we'll try something different at least)
    }

    return {
      dozens: overrideDozens,
      confidence: overrideConfidence,
      source: overrideSource,
      patternType: this.consecutiveMisses >= EMERGENCY_RECOVERY_THRESHOLD 
        ? 'critical-recovery' as PatternType 
        : 'recurring-override' as PatternType,
    };
  }

  private ensembleFusion(
    predictions: { dozens: number[]; confidence: number; source: string; patternType: PatternType }[]
  ): { dozens: number[]; confidence: number; source: string; patternType: PatternType } {
    if (predictions.length === 0) {
      return { dozens: [1, 2], confidence: 0.33, source: 'default', patternType: 'wait' };
    }

    if (predictions.length === 1) {
      return predictions[0];
    }

    // Generate all possible dozen pairs: [1,2], [1,3], [2,3]
    const allPairs = [[1, 2], [1, 3], [2, 3]];

    // Each subsystem ranks the 3 possible dozen-pairs
    const bordaScores: Map<string, number> = new Map();
    for (const pair of allPairs) {
      bordaScores.set(pair.join(','), 0);
    }

    for (const pred of predictions) {
      // Get subsystem weight
      const sysWeight = this.getSystemWeight(pred.source);

      // Rank pairs by how well they match this prediction
      const pairScores: { pair: string; score: number }[] = [];
      for (const pair of allPairs) {
        const overlap = pred.dozens.filter(d => pair.includes(d)).length;
        const score = overlap * pred.confidence;
        pairScores.push({ pair: pair.join(','), score });
      }

      // Sort by score descending and assign Borda points
      pairScores.sort((a, b) => b.score - a.score);
      for (let i = 0; i < pairScores.length; i++) {
        const bordaPoints = (pairScores.length - i) * sysWeight;
        const current = bordaScores.get(pairScores[i].pair) || 0;
        bordaScores.set(pairScores[i].pair, current + bordaPoints);
      }
    }

    // Find the pair with highest Borda score
    let bestPair = '1,2';
    let bestScore = -1;
    bordaScores.forEach((score, pair) => {
      if (score > bestScore) {
        bestScore = score;
        bestPair = pair;
      }
    });

    const winningDozens = bestPair.split(',').map(Number);
    const maxBordaScore = bordaScores.get(bestPair) || 0;
    const totalBordaScore = Array.from(bordaScores.values()).reduce((a, b) => a + b, 0);
    const confidence = totalBordaScore > 0 ? Math.min(0.95, maxBordaScore / totalBordaScore) : 0.33;

    // Find which source contributed most to the winning pair
    const dominantSource = this.findDominantSource(predictions, winningDozens);

    return {
      dozens: winningDozens,
      confidence,
      source: dominantSource,
      patternType: 'ensemble-fusion' as PatternType,
    };
  }

  /** Find which prediction source contributed most to a winning pair */
  private findDominantSource(
    predictions: { dozens: number[]; confidence: number; source: string }[],
    winningDozens: number[]
  ): string {
    let bestSource = 'ensemble';
    let bestMatch = -1;

    for (const pred of predictions) {
      const overlap = pred.dozens.filter(d => winningDozens.includes(d)).length;
      const match = overlap * pred.confidence * this.getSystemWeight(pred.source);
      if (match > bestMatch) {
        bestMatch = match;
        bestSource = pred.source;
      }
    }

    return bestSource;
  }

  // ===========================================================================
  // META-LEARNER SELECTION
  // ===========================================================================

  private applyMetaSelection(
    allPredictions: { dozens: number[]; confidence: number; source: string; patternType: PatternType }[],
    fusedPrediction: { dozens: number[]; confidence: number; source: string; patternType: PatternType }
  ): { dozens: number[]; confidence: number; source: string; patternType: PatternType } {
    const context = {
      patternType: fusedPrediction.patternType,
      entropyLevel: this.entropyAnalyzer.getNoiseLevel(),
      gapStatus: this.gapAnalyzer.isOverdue(this.gapAnalyzer.getColdestDozen()) ? 'overdue' as const : 'normal' as const,
      streakStatus: this.sameDozenStreakCount >= STREAK_THRESHOLD ? 'hot' as const : 'none' as const,
    };

    const availableSubsystems = allPredictions.map(p => p.source);
    const bestSubsystem = this.metaLearner.select(context, availableSubsystems);

    // If meta-learner suggests a different subsystem, blend it in
    const metaPred = allPredictions.find(p => p.source === bestSubsystem);
    if (metaPred && metaPred.source !== fusedPrediction.source) {
      // Blend: 60% meta-selected + 40% ensemble fusion
      const blendedDozens = this.blendDozens(metaPred.dozens, fusedPrediction.dozens);
      return {
        dozens: blendedDozens,
        confidence: metaPred.confidence * 0.6 + fusedPrediction.confidence * 0.4,
        source: `meta→${bestSubsystem}`,
        patternType: 'meta-selected' as PatternType,
      };
    }

    return fusedPrediction;
  }

  /** Blend two dozen predictions — return the two most common dozens */
  private blendDozens(a: number[], b: number[]): number[] {
    const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    for (const d of a) counts[d]++;
    for (const d of b) counts[d]++;
    const sorted = ([1, 2, 3] as number[]).sort((x, y) => counts[y] - counts[x]);
    return sorted.slice(0, 2);
  }

  // ===========================================================================
  // HELPER METHODS
  // ===========================================================================

  /** Get pattern key for current spin sequence */
  private getPatternKey(): string {
    return this.recentDozens.length >= 3
      ? this.recentDozens.slice(-3).join('-')
      : '';
  }

  /** Get BEEM key (3-spin pattern) */
  private getBEEMKey(): string | null {
    if (this.recentDozens.length < 3) return null;
    const last3 = this.recentDozens.slice(-3);
    if (last3.some(d => d === 0)) return null;
    return last3.join('-');
  }

  /** Get Two-Dozen key (2-spin pattern) */
  private getTwoDozenKey(): string | null {
    if (this.recentDozens.length < 2) return null;
    const last2 = this.recentDozens.slice(-2);
    if (last2.some(d => d === 0)) return null;
    return last2.join('-');
  }

  /** Get Same-Dozen key */
  private getSameDozenKey(): string | null {
    if (this.recentDozens.length < 2) return null;
    const last2 = this.recentDozens.slice(-2);
    if (last2[0] !== last2[1]) return null;
    if (last2[0] === 0) return null;
    return last2.join('-');
  }

  /** Get Deep4 key (4-spin pattern) */
  private getDeep4Key(): string | null {
    if (this.recentDozens.length < 4) return null;
    const last4 = this.recentDozens.slice(-4);
    if (last4.some(d => d === 0)) return null;
    return last4.join('-');
  }

  /** Compute agreement level among predictions */
  private computeAgreement(
    predictions: { dozens: number[] }[]
  ): number {
    if (predictions.length < 2) return 1;

    let totalOverlap = 0;
    let comparisons = 0;

    for (let i = 0; i < predictions.length; i++) {
      for (let j = i + 1; j < predictions.length; j++) {
        const overlap = predictions[i].dozens.filter(d => predictions[j].dozens.includes(d)).length;
        totalOverlap += overlap / 2; // max overlap is 2 (both dozens match)
        comparisons++;
      }
    }

    return comparisons > 0 ? totalOverlap / comparisons : 0;
  }

  /** Build a sub-prediction for system1/system2/system3 output */
  private buildSubPrediction(
    pred: Prediction | null,
    name: string,
    patternType: PatternType
  ): Prediction {
    if (pred) {
      return { ...pred, source: name };
    }
    return {
      dozens: [],
      label: 'wait',
      patternType,
      confidence: 0,
      source: name,
    };
  }

  /** Get dynamic system weight (70% recent + 30% overall) */
  private getSystemWeight(system: string): number {
    const stats = this.systemWeights[system];
    if (!stats) return 1.0;

    const recentWinRate = stats.recentTotal > 0 ? stats.recentWins / stats.recentTotal : 0.5;
    const overallWinRate = stats.overallTotal > 0 ? stats.overallWins / stats.overallTotal : 0.5;
    const dynamicWeight = 0.7 * recentWinRate + 0.3 * overallWinRate;

    return Math.max(0.2, Math.min(2.0, dynamicWeight * 2)); // scale to [0.2, 2.0]
  }

  /** Update system weights after a prediction result */
  private updateSystemWeights(isWin: boolean): void {
    // Determine which systems contributed to the prediction
    if (!this.lastPrediction) return;

    const contributedSystems = this.getContributingSystems(this.lastPrediction);
    for (const system of contributedSystems) {
      const stats = this.systemWeights[system];
      if (stats) {
        stats.overallTotal++;
        if (isWin) stats.overallWins++;
        stats.recentTotal++;
        if (isWin) stats.recentWins++;

        // Trim recent window
        if (stats.recentTotal > this.recentWindowSize) {
          const excess = stats.recentTotal - this.recentWindowSize;
          const recentWinRate = stats.recentWins / stats.recentTotal;
          stats.recentWins = Math.round(stats.recentWins - excess * recentWinRate);
          stats.recentTotal = this.recentWindowSize;
        }
      }
    }
  }

  /** Determine which systems contributed to a prediction */
  private getContributingSystems(pred: SystemPrediction): string[] {
    const systems: string[] = [];
    if (pred.system1.dozens.length > 0) systems.push('beem');
    if (pred.system2.dozens.length > 0) systems.push('twoDozen');
    if (pred.system3.dozens.length > 0) systems.push('sameDozen');
    if (pred.patternType === 'k') systems.push('markov');
    if (pred.patternType === 'gap-last' || pred.patternType === 'critical-gap') systems.push('gap');
    if (pred.patternType === 'critical-recovery') systems.push('recovery');
    return systems;
  }

  /** Update pattern learner with hit/miss for each system */
  private updatePatternLearner(dozen: Dozen, isWin: boolean): void {
    const beemKey = this.getBEEMKey();
    const twoDozenKey = this.getTwoDozenKey();
    const sameDozenKey = this.getSameDozenKey();
    const deep4Key = this.getDeep4Key();

    if (beemKey) {
      const s1 = BEEM_SYSTEM1[beemKey];
      if (s1) this.patternLearner.record(`beem1:${beemKey}`, s1, isWin);
      const s2 = BEEM_SYSTEM2[beemKey];
      if (s2) this.patternLearner.record(`beem2:${beemKey}`, s2, isWin);
      const s3 = BEEM_SYSTEM3[beemKey];
      if (s3) this.patternLearner.record(`beem3:${beemKey}`, s3, isWin);
    }

    if (twoDozenKey) {
      const s1 = TWO_DOZEN_SYSTEM1[twoDozenKey];
      if (s1) this.patternLearner.record(`td1:${twoDozenKey}`, s1, isWin);
      const s2 = TWO_DOZEN_SYSTEM2[twoDozenKey];
      if (s2) this.patternLearner.record(`td2:${twoDozenKey}`, s2, isWin);
      const s3 = TWO_DOZEN_SYSTEM3[twoDozenKey];
      if (s3) this.patternLearner.record(`td3:${twoDozenKey}`, s3, isWin);
    }

    if (sameDozenKey) {
      const s1 = SAME_DOZEN_SYSTEM1[sameDozenKey];
      if (s1) this.patternLearner.record(`sd1:${sameDozenKey}`, s1, isWin);
      const s2 = SAME_DOZEN_SYSTEM2[sameDozenKey];
      if (s2) this.patternLearner.record(`sd2:${sameDozenKey}`, s2, isWin);
      const s3 = SAME_DOZEN_SYSTEM3[sameDozenKey];
      if (s3) this.patternLearner.record(`sd3:${sameDozenKey}`, s3, isWin);
    }

    if (deep4Key) {
      const result = DEEP4_SYSTEM[deep4Key];
      if (result) this.patternLearner.record(`deep4:${deep4Key}`, result, isWin);
    }
  }

  /** Update meta-learner with result */
  private updateMetaLearner(isWin: boolean): void {
    if (!this.lastPrediction) return;

    const context = {
      patternType: this.lastPrediction.patternType,
      entropyLevel: this.entropyAnalyzer.getNoiseLevel(),
      gapStatus: this.gapAnalyzer.isOverdue(this.gapAnalyzer.getColdestDozen()) ? 'overdue' as const : 'normal' as const,
      streakStatus: this.sameDozenStreakCount >= STREAK_THRESHOLD ? 'hot' as const : 'none' as const,
    };

    const systems = this.getContributingSystems(this.lastPrediction);
    for (const system of systems) {
      this.metaLearner.record(system, isWin, context);
    }

    // Record ensemble result
    this.metaLearner.record('combined', isWin, context);
  }

  /** Update noise filter with subsystem results */
  private updateNoiseFilter(isWin: boolean): void {
    if (!this.lastPrediction) return;

    const systems = ['combined', ...this.getContributingSystems(this.lastPrediction)];
    for (const system of systems) {
      const confidence = this.lastPrediction.combined.confidence;
      this.noiseFilter.record(system, confidence, isWin);
    }
  }

  /** Get fusion weights for meta info */
  private getFusionWeights(
    predictions: { source: string }[]
  ): Record<string, number> {
    const weights: Record<string, number> = {};
    for (const pred of predictions) {
      weights[pred.source] = this.getSystemWeight(pred.source);
    }
    return weights;
  }

  /** Default prediction when no patterns match */
  private defaultPrediction(): SystemPrediction {
    const defaultDozens = [1, 2];
    return {
      system1: { dozens: [], label: 'wait', patternType: 'wait', confidence: 0, source: 'BEEM' },
      system2: { dozens: [], label: 'wait', patternType: 'wait', confidence: 0, source: 'Pattern' },
      system3: { dozens: [], label: 'wait', patternType: 'wait', confidence: 0, source: 'Deep' },
      combined: {
        dozens: defaultDozens,
        label: formatPrediction(defaultDozens),
        patternType: 'wait',
        confidence: 0.33,
        source: 'default',
      },
      patternKey: '',
      patternType: 'wait',
    };
  }

  // ===========================================================================
  // SERIALIZATION / DESERIALIZATION
  // ===========================================================================

  /** Serialize engine state for persistence */
  serialize(): string {
    const state = {
      spins: this.spins,
      predictionHistory: this.predictionHistory,
      uniqueIdCounter: this.uniqueIdCounter,
      patternLearner: this.patternLearner.getAll(),
      gapAnalyzer: this.gapAnalyzer.serialize(),
      markov1: Array.from(this.markov1.entries()).map(([k, v]) => [k, v]),
      markov2: Array.from(this.markov2.entries()).map(([k, v]) => [k, v]),
      systemWeights: this.systemWeights,
      consecutiveMisses: this.consecutiveMisses,
      isRecoveryMode: this.isRecoveryMode,
      sameDozenStreakCount: this.sameDozenStreakCount,
      sameDozenStreakDozen: this.sameDozenStreakDozen,
      recurringMissDozen: Array.from(this.recurringMissDozen.entries()),
      recentDozens: this.recentDozens,
      lastMissedDozens: this.lastMissedDozens,
      lastLostPredictionDozens: this.lastLostPredictionDozens,
      hotDozenTracker: this.hotDozenTracker,
      totalWins: this.totalWins,
      totalLosses: this.totalLosses,
      totalScore: this.totalScore,
      bayesianEngine: this.bayesianEngine.getState(),
      entropyAnalyzer: {
        recentDozens: this.entropyAnalyzer.getRecentDozens(),
        entropyHistory: this.entropyAnalyzer.getEntropyHistory(),
      },
      oscillationDetector: this.oscillationDetector.getRecentDozens(),
      chiSquareAnalyzer: this.chiSquareAnalyzer.serialize(),
      windowedPerformance: this.windowedPerformance.serialize(),
      confidenceCalibrator: this.confidenceCalibrator.serialize(),
      metaLearner: this.metaLearner.getState(),
      anomalyDetector: this.anomalyDetector.serialize(),
      noiseFilter: this.noiseFilter.serialize(),
      lastPredictedDozens: this.lastPredictedDozens,
    };
    return JSON.stringify(state);
  }

  /** Deserialize engine state from persistence */
  deserialize(json: string): void {
    try {
      const state = JSON.parse(json);

      this.spins = state.spins || [];
      this.predictionHistory = state.predictionHistory || [];
      this.uniqueIdCounter = state.uniqueIdCounter || 0;

      if (state.patternLearner) {
        this.patternLearner.restore(state.patternLearner);
      }

      if (state.gapAnalyzer) {
        this.gapAnalyzer.restore(state.gapAnalyzer);
      }

      if (state.markov1) {
        this.markov1 = new Map(
          state.markov1.map(([k, v]: [string, MarkovNode]) => [k, v])
        );
      }

      if (state.markov2) {
        this.markov2 = new Map(
          state.markov2.map(([k, v]: [string, MarkovNode]) => [k, v])
        );
      }

      if (state.systemWeights) {
        this.systemWeights = state.systemWeights;
      }

      this.consecutiveMisses = state.consecutiveMisses || 0;
      this.isRecoveryMode = state.isRecoveryMode || false;
      this.sameDozenStreakCount = state.sameDozenStreakCount || 0;
      this.sameDozenStreakDozen = state.sameDozenStreakDozen || 0;

      if (state.recurringMissDozen) {
        this.recurringMissDozen = new Map(state.recurringMissDozen);
      }

      this.recentDozens = state.recentDozens || [];
      this.lastMissedDozens = state.lastMissedDozens || [];
      this.lastLostPredictionDozens = state.lastLostPredictionDozens || [];
      this.hotDozenTracker = state.hotDozenTracker || [];
      this.totalWins = state.totalWins || 0;
      this.totalLosses = state.totalLosses || 0;
      this.totalScore = state.totalScore || 0;

      if (state.bayesianEngine) {
        this.bayesianEngine.restore(state.bayesianEngine);
      }

      if (state.entropyAnalyzer) {
        this.entropyAnalyzer.restore(
          state.entropyAnalyzer.recentDozens || [],
          state.entropyAnalyzer.entropyHistory || []
        );
      }

      if (state.oscillationDetector) {
        this.oscillationDetector.restore(state.oscillationDetector);
      }

      if (state.chiSquareAnalyzer) {
        this.chiSquareAnalyzer.restore(state.chiSquareAnalyzer);
      }

      if (state.windowedPerformance) {
        this.windowedPerformance.restore(state.windowedPerformance);
      }

      if (state.confidenceCalibrator) {
        this.confidenceCalibrator.restore(state.confidenceCalibrator);
      }

      if (state.metaLearner) {
        this.metaLearner.restore(state.metaLearner);
      }

      if (state.anomalyDetector) {
        this.anomalyDetector.restore(state.anomalyDetector);
      }

      if (state.noiseFilter) {
        this.noiseFilter.restore(state.noiseFilter);
      }

      this.lastPredictedDozens = state.lastPredictedDozens || [];
      this.lastPrediction = null;
    } catch (e) {
      console.error('Failed to deserialize engine state:', e);
    }
  }
}
