// =============================================================================
// Database Service for Roulette AI - Persistent Storage & Learning
// =============================================================================
// This service provides:
// 1. Persistent spin/prediction storage (survives restarts)
// 2. Pattern memory persistence (learned weights survive)
// 3. Miss pattern analysis (WHY misses happen, HOW to prevent them)
// 4. System performance tracking (which system works best when)
// 5. Cross-session learning (new sessions benefit from past data)
// =============================================================================

import { db } from '@/lib/db';

// =============================================================================
// Types
// =============================================================================

export interface MissPatternInfo {
  patternKey: string;
  actualDozen: number;
  predictedDozens: number[];
  contextSnapshot: {
    entropy: number;
    gapStatus: string;
    streakStatus: string;
    patternType: string;
  };
  spinSequence: number[];
  missType: string;
  severity: number;
  occurrenceCount: number;
}

export interface LearningInsight {
  totalPatterns: number;
  totalMissPatterns: number;
  topMissPatterns: MissPatternInfo[];
  preventionRules: PreventionRule[];
  confidenceAdjustment: number;
  dozenBlacklist: number[]; // dozens to AVOID in current context
  dozenBoost: number[]; // dozens to BOOST in current context
}

export interface PreventionRule {
  condition: string;
  action: string;
  confidence: number;
  source: string;
}

// =============================================================================
// Spin Storage
// =============================================================================

export async function saveSpin(number: number, dozen: number, sessionId: string): Promise<string> {
  const spin = await db.spin.create({
    data: { number, dozen, sessionId },
  });
  return spin.id;
}

export async function getRecentSpins(limit: number = 100): Promise<{ number: number; dozen: number; createdAt: Date }[]> {
  const spins = await db.spin.findMany({
    orderBy: { createdAt: 'desc' },
    take: limit || undefined, // 0 or undefined = no limit (all spins)
  });
  return spins.map(s => ({ number: s.number, dozen: s.dozen, createdAt: s.createdAt }));
}

/** Get ALL spins from the database (no limit) - used for full training */
export async function getAllSpins(): Promise<{ number: number; dozen: number; createdAt: Date }[]> {
  const spins = await db.spin.findMany({
    orderBy: { createdAt: 'desc' },
  });
  return spins.map(s => ({ number: s.number, dozen: s.dozen, createdAt: s.createdAt }));
}

export async function getTotalSpinCount(): Promise<number> {
  return db.spin.count();
}

// =============================================================================
// Prediction Storage & Verification
// =============================================================================

export async function savePrediction(
  triggerSpinId: string,
  predictedDozens: number[],
  patternType: string,
  confidence: number,
  source: string,
  systemLabel: string,
): Promise<string> {
  const prediction = await db.prediction.create({
    data: {
      spinId: triggerSpinId,
      predictedDozens: JSON.stringify(predictedDozens),
      patternType,
      confidence,
      source,
      systemLabel,
    },
  });
  return prediction.id;
}

/** Verify the last unverified prediction for a system with a new spin */
export async function verifyPendingPredictions(
  verifyingSpinId: string,
  actualDozen: number
): Promise<{ predictionId: string; wasWin: boolean; patternType: string; predictedDozens: number[]; source: string; systemLabel: string; confidence: number }[]> {
  // Find all pending (unverified) predictions
  const pending = await db.prediction.findMany({
    where: { wasWin: null },
    orderBy: { createdAt: 'asc' },
  });

  const results: { predictionId: string; wasWin: boolean; patternType: string; predictedDozens: number[]; source: string; systemLabel: string; confidence: number }[] = [];

  for (const pred of pending) {
    const predictedDozens: number[] = JSON.parse(pred.predictedDozens);
    const wasWin = predictedDozens.includes(actualDozen);

    await db.prediction.update({
      where: { id: pred.id },
      data: {
        wasWin,
        verifiedAt: new Date(),
        verifiedBySpinId: verifyingSpinId,
      },
    });

    results.push({
      predictionId: pred.id,
      wasWin,
      patternType: pred.patternType,
      predictedDozens,
      source: pred.source,
      systemLabel: pred.systemLabel,
      confidence: pred.confidence,
    });
  }

  return results;
}

// =============================================================================
// Pattern Memory Persistence
// =============================================================================

export interface PatternMemoryData {
  patternKey: string;
  predictedDozens: number[];
  hitCount: number;
  missCount: number;
  weight: number;
  emaWeight: number;
  bayesianPrior: number;
  bayesianPosterior: number;
}

export async function savePatternMemory(data: PatternMemoryData): Promise<void> {
  await db.patternMemory.upsert({
    where: { patternKey: data.patternKey },
    update: {
      predictedDozens: JSON.stringify(data.predictedDozens),
      hitCount: data.hitCount,
      missCount: data.missCount,
      weight: data.weight,
      emaWeight: data.emaWeight,
      bayesianPrior: data.bayesianPrior,
      bayesianPosterior: data.bayesianPosterior,
      lastSeenAt: new Date(),
    },
    create: {
      patternKey: data.patternKey,
      predictedDozens: JSON.stringify(data.predictedDozens),
      hitCount: data.hitCount,
      missCount: data.missCount,
      weight: data.weight,
      emaWeight: data.emaWeight,
      bayesianPrior: data.bayesianPrior,
      bayesianPosterior: data.bayesianPosterior,
    },
  });
}

export async function loadAllPatternMemory(): Promise<PatternMemoryData[]> {
  const records = await db.patternMemory.findMany();
  return records.map(r => ({
    patternKey: r.patternKey,
    predictedDozens: JSON.parse(r.predictedDozens),
    hitCount: r.hitCount,
    missCount: r.missCount,
    weight: r.weight,
    emaWeight: r.emaWeight,
    bayesianPrior: r.bayesianPrior,
    bayesianPosterior: r.bayesianPosterior,
  }));
}

export async function getPatternWeight(patternKey: string): Promise<number | null> {
  const record = await db.patternMemory.findUnique({ where: { patternKey } });
  return record ? record.emaWeight : null;
}

// =============================================================================
// Miss Pattern Tracking & Prevention — THE KEY SYSTEM
// =============================================================================

/**
 * Record a miss pattern — WHAT went wrong, WHEN, and in what CONTEXT
 * This is the foundation for preventing future misses
 */
export async function recordMissPattern(
  patternKey: string,
  actualDozen: number,
  predictedDozens: number[],
  contextSnapshot: {
    entropy: number;
    gapStatus: string;
    streakStatus: string;
    patternType: string;
  },
  spinSequence: number[],
  missType: string,
  severity: number
): Promise<void> {
  // Find the pattern memory entry
  const patternMemory = await db.patternMemory.findUnique({ where: { patternKey } });
  if (!patternMemory) return;

  // Check if this exact miss pattern already exists
  const existingMiss = await db.missPattern.findFirst({
    where: {
      patternMemoryId: patternMemory.id,
      actualDozen,
      predictedDozens: JSON.stringify(predictedDozens),
      missType,
    },
  });

  if (existingMiss) {
    // Update occurrence count and severity
    await db.missPattern.update({
      where: { id: existingMiss.id },
      data: {
        occurrenceCount: { increment: 1 },
        severity: Math.max(existingMiss.severity, severity),
        lastOccurredAt: new Date(),
        contextSnapshot: JSON.stringify(contextSnapshot),
        spinSequence: JSON.stringify(spinSequence),
      },
    });
  } else {
    // Create new miss pattern
    await db.missPattern.create({
      data: {
        patternMemoryId: patternMemory.id,
        actualDozen,
        predictedDozens: JSON.stringify(predictedDozens),
        contextSnapshot: JSON.stringify(contextSnapshot),
        spinSequence: JSON.stringify(spinSequence),
        missType,
        severity,
      },
    });
  }
}

/**
 * Get all miss patterns for a specific pattern key
 */
export async function getMissPatternsForPattern(patternKey: string): Promise<MissPatternInfo[]> {
  const patternMemory = await db.patternMemory.findUnique({
    where: { patternKey },
    include: { missPatterns: true },
  });

  if (!patternMemory) return [];

  return patternMemory.missPatterns.map(mp => ({
    patternKey,
    actualDozen: mp.actualDozen,
    predictedDozens: JSON.parse(mp.predictedDozens),
    contextSnapshot: JSON.parse(mp.contextSnapshot),
    spinSequence: JSON.parse(mp.spinSequence),
    missType: mp.missType,
    severity: mp.severity,
    occurrenceCount: mp.occurrenceCount,
  }));
}

/**
 * Get the top miss patterns across ALL patterns — most frequent mistakes
 */
export async function getTopMissPatterns(limit: number = 20): Promise<MissPatternInfo[]> {
  const missPatterns = await db.missPattern.findMany({
    orderBy: [{ occurrenceCount: 'desc' }, { severity: 'desc' }],
    take: limit,
    include: { patternMemory: true },
  });

  return missPatterns.map(mp => ({
    patternKey: mp.patternMemory.patternKey,
    actualDozen: mp.actualDozen,
    predictedDozens: JSON.parse(mp.predictedDozens),
    contextSnapshot: JSON.parse(mp.contextSnapshot),
    spinSequence: JSON.parse(mp.spinSequence),
    missType: mp.missType,
    severity: mp.severity,
    occurrenceCount: mp.occurrenceCount,
  }));
}

/**
 * Generate learning insights — the brain of the prevention system
 * Analyzes past misses and generates rules to prevent future ones
 */
export async function generateLearningInsights(
  currentContext: {
    patternType: string;
    entropy: number;
    gapStatus: string;
    streakStatus: string;
    recentSequence: number[];
  }
): Promise<LearningInsight> {
  // Get all pattern memory entries
  const allPatterns = await db.patternMemory.findMany({
    include: { missPatterns: true },
  });

  const totalPatterns = allPatterns.length;
  let totalMissPatterns = 0;
  const topMissPatterns: MissPatternInfo[] = [];
  const preventionRules: PreventionRule[] = [];
  const dozenMissCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
  const dozenHitCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };

  // Analyze each pattern
  for (const pm of allPatterns) {
    totalMissPatterns += pm.missPatterns.length;

    for (const mp of pm.missPatterns) {
      // Track which dozens are most frequently MISSED (actual but not predicted)
      dozenMissCounts[mp.actualDozen] = (dozenMissCounts[mp.actualDozen] || 0) + mp.occurrenceCount;

      // Track which dozens are most frequently HIT (predicted correctly)
      const predictedDozens: number[] = JSON.parse(pm.predictedDozens);
      if (predictedDozens.includes(mp.actualDozen)) {
        dozenHitCounts[mp.actualDozen] = (dozenHitCounts[mp.actualDozen] || 0) + mp.occurrenceCount;
      }

      // Only include in top misses if significant
      if (mp.occurrenceCount >= 2 || mp.severity >= 0.7) {
        topMissPatterns.push({
          patternKey: pm.patternKey,
          actualDozen: mp.actualDozen,
          predictedDozens: JSON.parse(mp.predictedDozens),
          contextSnapshot: JSON.parse(mp.contextSnapshot),
          spinSequence: JSON.parse(mp.spinSequence),
          missType: mp.missType,
          severity: mp.severity,
          occurrenceCount: mp.occurrenceCount,
        });
      }

      // Check if current context matches this miss pattern's context
      const context = JSON.parse(mp.contextSnapshot) as { entropy: number; gapStatus: string; streakStatus: string; patternType: string };
      const contextSimilarity = computeContextSimilarity(currentContext, context);

      if (contextSimilarity > 0.5 && mp.occurrenceCount >= 2) {
        // Generate a prevention rule
        const predictedDozensArr: number[] = JSON.parse(mp.predictedDozens);
        const wrongDozens = predictedDozensArr; // these were wrong
        const rightDozen = mp.actualDozen; // this was the actual

        preventionRules.push({
          condition: `Pattern ${pm.patternKey} in ${context.patternType}/${context.gapStatus} context`,
          action: `AVOID dozens ${wrongDozens.join(',')} — historically misses to D${rightDozen} (${mp.occurrenceCount}x)`,
          confidence: Math.min(0.95, contextSimilarity * (0.5 + mp.occurrenceCount * 0.1)),
          source: mp.missType,
        });
      }
    }

    // Sort and limit top miss patterns
    topMissPatterns.sort((a, b) => b.occurrenceCount - a.occurrenceCount);
  }

  // Compute dozen blacklist and boost lists
  const dozenBlacklist: number[] = [];
  const dozenBoost: number[] = [];

  for (const d of [1, 2, 3]) {
    const missRate = dozenMissCounts[d] / Math.max(1, dozenMissCounts[d] + dozenHitCounts[d]);
    if (missRate > 0.6 && dozenMissCounts[d] >= 3) {
      dozenBlacklist.push(d); // this dozen is frequently where we MISS
    }
    if (missRate < 0.3 && dozenHitCounts[d] >= 3) {
      dozenBoost.push(d); // this dozen is frequently where we HIT correctly
    }
  }

  // Compute global confidence adjustment based on recent performance
  const recentPredictions = await db.prediction.findMany({
    where: { wasWin: { not: null } },
    orderBy: { createdAt: 'desc' },
    take: 20,
  });

  let confidenceAdjustment = 0;
  if (recentPredictions.length >= 5) {
    const recentWinRate = recentPredictions.filter(p => p.wasWin === true).length / recentPredictions.length;
    if (recentWinRate < 0.4) confidenceAdjustment = -0.15; // losing — be more conservative
    else if (recentWinRate > 0.7) confidenceAdjustment = 0.1; // winning — can be slightly more confident
  }

  return {
    totalPatterns,
    totalMissPatterns,
    topMissPatterns: topMissPatterns.slice(0, 10),
    preventionRules: preventionRules.slice(0, 5),
    confidenceAdjustment,
    dozenBlacklist,
    dozenBoost,
  };
}

/**
 * Compute similarity between two contexts (0 to 1)
 */
function computeContextSimilarity(
  current: { patternType: string; entropy: number; gapStatus: string; streakStatus: string; recentSequence: number[] },
  historical: { entropy: number; gapStatus: string; streakStatus: string; patternType: string }
): number {
  let score = 0;

  // Pattern type match
  if (current.patternType === historical.patternType) score += 0.3;

  // Gap status match
  if (current.gapStatus === historical.gapStatus) score += 0.25;

  // Streak status match
  if (current.streakStatus === historical.streakStatus) score += 0.2;

  // Entropy similarity (within 0.3)
  if (Math.abs(current.entropy - historical.entropy) < 0.3) score += 0.25;

  return score;
}

// =============================================================================
// System Performance Tracking
// =============================================================================

export async function recordSystemPerformance(
  systemName: string,
  contextKey: string,
  win: boolean
): Promise<void> {
  const existing = await db.systemPerformance.findUnique({
    where: { systemName_contextKey: { systemName, contextKey } },
  });

  if (existing) {
    const newTotal = existing.total + 1;
    const newWins = existing.wins + (win ? 1 : 0);
    const actualRate = newWins / newTotal;
    const emaAlpha = 0.1;
    const newEma = emaAlpha * actualRate + (1 - emaAlpha) * existing.emaWinRate;

    await db.systemPerformance.update({
      where: { id: existing.id },
      data: {
        wins: newWins,
        total: newTotal,
        emaWinRate: newEma,
      },
    });
  } else {
    await db.systemPerformance.create({
      data: {
        systemName,
        contextKey,
        wins: win ? 1 : 0,
        total: 1,
        emaWinRate: win ? 0.55 : 0.45, // slight starting bias
      },
    });
  }
}

export async function getBestSystemForContext(contextKey: string): Promise<string> {
  const records = await db.systemPerformance.findMany({
    where: { contextKey, total: { gte: 3 } },
    orderBy: { emaWinRate: 'desc' },
    take: 1,
  });

  if (records.length > 0 && records[0].emaWinRate > 0.5) {
    return records[0].systemName;
  }

  // Fall back to global best
  const globalBest = await db.systemPerformance.findMany({
    where: { total: { gte: 5 } },
    orderBy: { emaWinRate: 'desc' },
    take: 1,
  });

  return globalBest.length > 0 ? globalBest[0].systemName : 'combined';
}

// =============================================================================
// Global Stats
// =============================================================================

export async function updateGlobalStat(key: string, value: string): Promise<void> {
  await db.globalStats.upsert({
    where: { key },
    update: { value },
    create: { key, value },
  });
}

export async function getGlobalStat(key: string): Promise<string | null> {
  const stat = await db.globalStats.findUnique({ where: { key } });
  return stat?.value ?? null;
}

// =============================================================================
// Bulk Save: Save all engine pattern memory to DB (for persistence)
// =============================================================================

export interface PatternMemoryEntry {
  patternKey: string;
  predictedDozens: number[];
  hitCount: number;
  missCount: number;
  weight: number;
  emaWeight: number;
  bayesianPrior: number;
  bayesianPosterior: number;
}

export async function bulkSavePatternMemory(entries: PatternMemoryEntry[]): Promise<void> {
  // LIMIT: Only save the most important patterns to prevent DB overload.
  // Sort by total observations (hitCount + missCount) and keep top 10 entries.
  // This prevents hundreds of sequential INSERT operations from killing the server.
  const MAX_ENTRIES = 10;
  
  const sorted = [...entries].sort((a, b) => 
    (b.hitCount + b.missCount) - (a.hitCount + a.missCount)
  );
  const toSave = sorted.slice(0, MAX_ENTRIES);
  
  for (const entry of toSave) {
    try {
      await savePatternMemory(entry);
    } catch {
      // Skip failed saves to prevent cascade failures
    }
  }
}

// =============================================================================
// Get persistent stats for UI
// =============================================================================

export async function getPersistentStats(): Promise<{
  totalSpins: number;
  totalPredictions: number;
  totalWins: number;
  totalMisses: number;
  globalWinRate: number;
  totalPatternsLearned: number;
  totalMissPatterns: number;
  bestSystem: string;
  recentWinRate: number;
}> {
  const totalSpins = await db.spin.count();
  const totalPredictions = await db.prediction.count({ where: { wasWin: { not: null } } });
  const totalWins = await db.prediction.count({ where: { wasWin: true } });
  const totalMisses = await db.prediction.count({ where: { wasWin: false } });
  const globalWinRate = totalPredictions > 0 ? totalWins / totalPredictions : 0;
  const totalPatternsLearned = await db.patternMemory.count();
  const totalMissPatterns = await db.missPattern.count();

  // Recent win rate (last 20 verified predictions)
  const recentPreds = await db.prediction.findMany({
    where: { wasWin: { not: null } },
    orderBy: { createdAt: 'desc' },
    take: 20,
  });
  const recentWins = recentPreds.filter(p => p.wasWin === true).length;
  const recentWinRate = recentPreds.length > 0 ? recentWins / recentPreds.length : 0;

  // Best system
  const bestSystem = await getBestSystemForContext('global');

  return {
    totalSpins,
    totalPredictions,
    totalWins,
    totalMisses,
    globalWinRate,
    totalPatternsLearned,
    totalMissPatterns,
    bestSystem,
    recentWinRate,
  };
}
