// =============================================================================
// Supabase Database Service — Vercel-compatible persistence
// =============================================================================
// This service replaces the Prisma/SQLite db-service on Vercel.
// It uses the Supabase REST API (via @supabase/supabase-js) to store data
// in PostgreSQL, which is Vercel-compatible (no local filesystem needed).
//
// HOW IT WORKS:
// - When VERCEL=1, this service is used instead of the Prisma-based one
// - All the same functions are available
// - Data persists in Supabase PostgreSQL (cloud database)
// =============================================================================

import { createClient, SupabaseClient } from '@supabase/supabase-js';

// =============================================================================
// Supabase Client Singleton
// =============================================================================

let supabaseClient: SupabaseClient | null = null;

function getSupabase(): SupabaseClient {
  if (supabaseClient) return supabaseClient;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    throw new Error('Supabase credentials not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel environment variables.');
  }

  supabaseClient = createClient(supabaseUrl, supabaseKey);
  return supabaseClient;
}

// =============================================================================
// Types (same as db-service.ts)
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
  dozenBlacklist: number[];
  dozenBoost: number[];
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
  const sb = getSupabase();
  const { data, error } = await sb
    .from('Spin')
    .insert({ number, dozen, sessionId })
    .select('id')
    .single();

  if (error) throw new Error(`Supabase saveSpin error: ${error.message}`);
  return data.id;
}

export async function getRecentSpins(limit: number = 100): Promise<{ number: number; dozen: number; createdAt: Date }[]> {
  try {
    const sb = getSupabase();
    const { data, error } = await sb
      .from('Spin')
      .select('number, dozen, createdAt')
      .order('createdAt', { ascending: false })
      .limit(limit);

    if (error) {
      // If table doesn't exist, return empty array instead of throwing
      if (error.message.includes('does not exist') || error.message.includes('schema cache') || error.code === '42P01') {
        console.warn('[Supabase] Spin table does not exist yet. Run setupDatabase or apply supabase-schema.sql.');
        return [];
      }
      throw new Error(`Supabase getRecentSpins error: ${error.message}`);
    }
    return (data || []).map((s: { number: number; dozen: number; createdAt: string }) => ({
      number: s.number,
      dozen: s.dozen,
      createdAt: new Date(s.createdAt),
    }));
  } catch (err) {
    // If it's a "credentials not configured" error or table missing, return empty
    if (err instanceof Error && (err.message.includes('credentials not configured') || err.message.includes('does not exist') || err.message.includes('schema cache'))) {
      return [];
    }
    throw err;
  }
}

export async function getAllSpins(): Promise<{ number: number; dozen: number; createdAt: Date }[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('Spin')
    .select('number, dozen, createdAt')
    .order('createdAt', { ascending: false });

  if (error) throw new Error(`Supabase getAllSpins error: ${error.message}`);
  return (data || []).map((s: { number: number; dozen: number; createdAt: string }) => ({
    number: s.number,
    dozen: s.dozen,
    createdAt: new Date(s.createdAt),
  }));
}

export async function getTotalSpinCount(): Promise<number> {
  try {
    const sb = getSupabase();
    const { count, error } = await sb
      .from('Spin')
      .select('*', { count: 'exact', head: true });

    if (error) {
      if (error.message.includes('does not exist') || error.message.includes('schema cache') || error.code === '42P01') {
        return 0;
      }
      throw new Error(`Supabase getTotalSpinCount error: ${error.message}`);
    }
    return count || 0;
  } catch (err) {
    if (err instanceof Error && (err.message.includes('credentials not configured') || err.message.includes('does not exist') || err.message.includes('schema cache'))) {
      return 0;
    }
    throw err;
  }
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
  const sb = getSupabase();
  const { data, error } = await sb
    .from('Prediction')
    .insert({
      spinId: triggerSpinId,
      predictedDozens: JSON.stringify(predictedDozens),
      patternType,
      confidence,
      source,
      systemLabel,
    })
    .select('id')
    .single();

  if (error) throw new Error(`Supabase savePrediction error: ${error.message}`);
  return data.id;
}

export async function verifyPendingPredictions(
  verifyingSpinId: string,
  actualDozen: number
): Promise<{ predictionId: string; wasWin: boolean; patternType: string; predictedDozens: number[]; source: string; systemLabel: string; confidence: number }[]> {
  const sb = getSupabase();

  // Get all pending predictions
  const { data: pending, error: fetchError } = await sb
    .from('Prediction')
    .select('*')
    .is('wasWin', null)
    .order('createdAt', { ascending: true });

  if (fetchError) throw new Error(`Supabase verifyPendingPredictions error: ${fetchError.message}`);

  const results: { predictionId: string; wasWin: boolean; patternType: string; predictedDozens: number[]; source: string; systemLabel: string; confidence: number }[] = [];

  for (const pred of (pending || [])) {
    const predictedDozens: number[] = JSON.parse(pred.predictedDozens);
    const wasWin = predictedDozens.includes(actualDozen);

    const { error: updateError } = await sb
      .from('Prediction')
      .update({
        wasWin,
        verifiedAt: new Date().toISOString(),
        verifiedBySpinId: verifyingSpinId,
      })
      .eq('id', pred.id);

    if (updateError) {
      console.error('Failed to verify prediction:', updateError);
      continue;
    }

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
  const sb = getSupabase();
  const { error } = await sb
    .from('PatternMemory')
    .upsert({
      patternKey: data.patternKey,
      predictedDozens: JSON.stringify(data.predictedDozens),
      hitCount: data.hitCount,
      missCount: data.missCount,
      weight: data.weight,
      emaWeight: data.emaWeight,
      bayesianPrior: data.bayesianPrior,
      bayesianPosterior: data.bayesianPosterior,
      lastSeenAt: new Date().toISOString(),
    }, { onConflict: 'patternKey' });

  if (error) throw new Error(`Supabase savePatternMemory error: ${error.message}`);
}

export async function loadAllPatternMemory(): Promise<PatternMemoryData[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('PatternMemory')
    .select('*');

  if (error) throw new Error(`Supabase loadAllPatternMemory error: ${error.message}`);
  return (data || []).map((r: Record<string, unknown>) => ({
    patternKey: r.patternKey as string,
    predictedDozens: JSON.parse(r.predictedDozens as string),
    hitCount: r.hitCount as number,
    missCount: r.missCount as number,
    weight: r.weight as number,
    emaWeight: r.emaWeight as number,
    bayesianPrior: r.bayesianPrior as number,
    bayesianPosterior: r.bayesianPosterior as number,
  }));
}

export async function getPatternWeight(patternKey: string): Promise<number | null> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('PatternMemory')
    .select('emaWeight')
    .eq('patternKey', patternKey)
    .single();

  if (error || !data) return null;
  return data.emaWeight;
}

// =============================================================================
// Miss Pattern Tracking & Prevention
// =============================================================================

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
  const sb = getSupabase();

  // Find the pattern memory entry
  const { data: patternMemory, error: pmError } = await sb
    .from('PatternMemory')
    .select('id')
    .eq('patternKey', patternKey)
    .single();

  if (pmError || !patternMemory) return;

  // Check if this exact miss pattern already exists
  const { data: existingMiss, error: emError } = await sb
    .from('MissPattern')
    .select('id, occurrenceCount, severity')
    .eq('patternMemoryId', patternMemory.id)
    .eq('actualDozen', actualDozen)
    .eq('predictedDozens', JSON.stringify(predictedDozens))
    .eq('missType', missType)
    .maybeSingle();

  if (emError) {
    console.error('Supabase recordMissPattern query error:', emError);
    return;
  }

  if (existingMiss) {
    // Update occurrence count and severity
    const { error: updateError } = await sb
      .from('MissPattern')
      .update({
        occurrenceCount: (existingMiss.occurrenceCount || 1) + 1,
        severity: Math.max(existingMiss.severity || 0, severity),
        lastOccurredAt: new Date().toISOString(),
        contextSnapshot: JSON.stringify(contextSnapshot),
        spinSequence: JSON.stringify(spinSequence),
      })
      .eq('id', existingMiss.id);

    if (updateError) console.error('Supabase recordMissPattern update error:', updateError);
  } else {
    // Create new miss pattern
    const { error: insertError } = await sb
      .from('MissPattern')
      .insert({
        patternMemoryId: patternMemory.id,
        actualDozen,
        predictedDozens: JSON.stringify(predictedDozens),
        contextSnapshot: JSON.stringify(contextSnapshot),
        spinSequence: JSON.stringify(spinSequence),
        missType,
        severity,
      });

    if (insertError) console.error('Supabase recordMissPattern insert error:', insertError);
  }
}

export async function getMissPatternsForPattern(patternKey: string): Promise<MissPatternInfo[]> {
  const sb = getSupabase();
  const { data: patternMemory, error: pmError } = await sb
    .from('PatternMemory')
    .select('id')
    .eq('patternKey', patternKey)
    .single();

  if (pmError || !patternMemory) return [];

  const { data: missPatterns, error: mpError } = await sb
    .from('MissPattern')
    .select('*')
    .eq('patternMemoryId', patternMemory.id);

  if (mpError || !missPatterns) return [];

  return missPatterns.map((mp: Record<string, unknown>) => ({
    patternKey,
    actualDozen: mp.actualDozen as number,
    predictedDozens: JSON.parse(mp.predictedDozens as string),
    contextSnapshot: JSON.parse(mp.contextSnapshot as string),
    spinSequence: JSON.parse(mp.spinSequence as string),
    missType: mp.missType as string,
    severity: mp.severity as number,
    occurrenceCount: mp.occurrenceCount as number,
  }));
}

export async function getTopMissPatterns(limit: number = 20): Promise<MissPatternInfo[]> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('MissPattern')
    .select('*, PatternMemory(patternKey)')
    .order('occurrenceCount', { ascending: false })
    .order('severity', { ascending: false })
    .limit(limit);

  if (error || !data) return [];

  return data.map((mp: Record<string, unknown>) => ({
    patternKey: (mp.PatternMemory as Record<string, unknown>)?.patternKey as string || 'unknown',
    actualDozen: mp.actualDozen as number,
    predictedDozens: JSON.parse(mp.predictedDozens as string),
    contextSnapshot: JSON.parse(mp.contextSnapshot as string),
    spinSequence: JSON.parse(mp.spinSequence as string),
    missType: mp.missType as string,
    severity: mp.severity as number,
    occurrenceCount: mp.occurrenceCount as number,
  }));
}

export async function generateLearningInsights(
  currentContext: {
    patternType: string;
    entropy: number;
    gapStatus: string;
    streakStatus: string;
    recentSequence: number[];
  }
): Promise<LearningInsight> {
  const sb = getSupabase();

  // Get all pattern memory entries
  const { data: allPatterns, error: patternsError } = await sb
    .from('PatternMemory')
    .select('*');

  if (patternsError) {
    console.error('Supabase generateLearningInsights error:', patternsError);
    return {
      totalPatterns: 0, totalMissPatterns: 0, topMissPatterns: [],
      preventionRules: [], confidenceAdjustment: 0,
      dozenBlacklist: [], dozenBoost: [],
    };
  }

  const totalPatterns = (allPatterns || []).length;
  let totalMissPatterns = 0;
  const topMissPatterns: MissPatternInfo[] = [];
  const preventionRules: PreventionRule[] = [];
  const dozenMissCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
  const dozenHitCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };

  for (const pm of (allPatterns || [])) {
    // Get miss patterns for this pattern
    const { data: missPatterns } = await sb
      .from('MissPattern')
      .select('*')
      .eq('patternMemoryId', pm.id);

    totalMissPatterns += (missPatterns || []).length;

    for (const mp of (missPatterns || [])) {
      dozenMissCounts[mp.actualDozen] = (dozenMissCounts[mp.actualDozen] || 0) + (mp.occurrenceCount || 1);

      const predictedDozens: number[] = JSON.parse(mp.predictedDozens);
      if (predictedDozens.includes(mp.actualDozen)) {
        dozenHitCounts[mp.actualDozen] = (dozenHitCounts[mp.actualDozen] || 0) + (mp.occurrenceCount || 1);
      }

      if ((mp.occurrenceCount || 1) >= 2 || (mp.severity || 0) >= 0.7) {
        topMissPatterns.push({
          patternKey: pm.patternKey,
          actualDozen: mp.actualDozen,
          predictedDozens,
          contextSnapshot: JSON.parse(mp.contextSnapshot),
          spinSequence: JSON.parse(mp.spinSequence),
          missType: mp.missType,
          severity: mp.severity,
          occurrenceCount: mp.occurrenceCount,
        });
      }

      const context = JSON.parse(mp.contextSnapshot);
      const contextSimilarity = computeContextSimilarity(currentContext, context);

      if (contextSimilarity > 0.5 && (mp.occurrenceCount || 1) >= 2) {
        preventionRules.push({
          condition: `Pattern ${pm.patternKey} in ${context.patternType}/${context.gapStatus} context`,
          action: `AVOID dozens ${predictedDozens.join(',')} — historically misses to D${mp.actualDozen} (${mp.occurrenceCount}x)`,
          confidence: Math.min(0.95, contextSimilarity * (0.5 + (mp.occurrenceCount || 1) * 0.1)),
          source: mp.missType,
        });
      }
    }
  }

  topMissPatterns.sort((a, b) => b.occurrenceCount - a.occurrenceCount);

  // Compute dozen blacklist and boost lists
  const dozenBlacklist: number[] = [];
  const dozenBoost: number[] = [];

  for (const d of [1, 2, 3]) {
    const missRate = dozenMissCounts[d] / Math.max(1, dozenMissCounts[d] + dozenHitCounts[d]);
    if (missRate > 0.6 && dozenMissCounts[d] >= 3) dozenBlacklist.push(d);
    if (missRate < 0.3 && dozenHitCounts[d] >= 3) dozenBoost.push(d);
  }

  // Get recent predictions for confidence adjustment
  let confidenceAdjustment = 0;
  const { data: recentPreds } = await sb
    .from('Prediction')
    .select('wasWin')
    .not('wasWin', 'is', null)
    .order('createdAt', { ascending: false })
    .limit(20);

  if (recentPreds && recentPreds.length >= 5) {
    const recentWinRate = recentPreds.filter(p => p.wasWin === true).length / recentPreds.length;
    if (recentWinRate < 0.4) confidenceAdjustment = -0.15;
    else if (recentWinRate > 0.7) confidenceAdjustment = 0.1;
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

function computeContextSimilarity(
  current: { patternType: string; entropy: number; gapStatus: string; streakStatus: string },
  historical: { entropy: number; gapStatus: string; streakStatus: string; patternType: string }
): number {
  let score = 0;
  if (current.patternType === historical.patternType) score += 0.3;
  if (current.gapStatus === historical.gapStatus) score += 0.25;
  if (current.streakStatus === historical.streakStatus) score += 0.2;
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
  const sb = getSupabase();

  const { data: existing, error: fetchError } = await sb
    .from('SystemPerformance')
    .select('*')
    .eq('systemName', systemName)
    .eq('contextKey', contextKey)
    .maybeSingle();

  if (fetchError) {
    console.error('Supabase recordSystemPerformance query error:', fetchError);
    return;
  }

  if (existing) {
    const newTotal = (existing.total || 0) + 1;
    const newWins = (existing.wins || 0) + (win ? 1 : 0);
    const actualRate = newWins / newTotal;
    const emaAlpha = 0.1;
    const newEma = emaAlpha * actualRate + (1 - emaAlpha) * (existing.emaWinRate || 0.5);

    const { error: updateError } = await sb
      .from('SystemPerformance')
      .update({
        wins: newWins,
        total: newTotal,
        emaWinRate: newEma,
      })
      .eq('id', existing.id);

    if (updateError) console.error('Supabase recordSystemPerformance update error:', updateError);
  } else {
    const { error: insertError } = await sb
      .from('SystemPerformance')
      .insert({
        systemName,
        contextKey,
        wins: win ? 1 : 0,
        total: 1,
        emaWinRate: win ? 0.55 : 0.45,
      });

    if (insertError) console.error('Supabase recordSystemPerformance insert error:', insertError);
  }
}

export async function getBestSystemForContext(contextKey: string): Promise<string> {
  const sb = getSupabase();

  const { data, error } = await sb
    .from('SystemPerformance')
    .select('systemName, emaWinRate')
    .eq('contextKey', contextKey)
    .gte('total', 3)
    .order('emaWinRate', { ascending: false })
    .limit(1);

  if (error || !data || data.length === 0 || data[0].emaWinRate <= 0.5) {
    // Fall back to global best
    const { data: globalBest } = await sb
      .from('SystemPerformance')
      .select('systemName')
      .gte('total', 5)
      .order('emaWinRate', { ascending: false })
      .limit(1);

    return globalBest && globalBest.length > 0 ? globalBest[0].systemName : 'combined';
  }

  return data[0].systemName;
}

// =============================================================================
// Global Stats
// =============================================================================

export async function updateGlobalStat(key: string, value: string): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb
    .from('GlobalStats')
    .upsert({ key, value }, { onConflict: 'key' });

  if (error) console.error('Supabase updateGlobalStat error:', error);
}

export async function getGlobalStat(key: string): Promise<string | null> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('GlobalStats')
    .select('value')
    .eq('key', key)
    .single();

  if (error || !data) return null;
  return data.value;
}

// =============================================================================
// Bulk Save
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
  const MAX_ENTRIES = 10;
  const sorted = [...entries].sort((a, b) =>
    (b.hitCount + b.missCount) - (a.hitCount + a.missCount)
  );
  const toSave = sorted.slice(0, MAX_ENTRIES);

  for (const entry of toSave) {
    try {
      await savePatternMemory(entry);
    } catch {
      // Skip failed saves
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
  const sb = getSupabase();

  try {
    const [spinsResult, predictionsResult, winsResult, missesResult, patternsResult, missPatternsResult] = await Promise.all([
      sb.from('Spin').select('*', { count: 'exact', head: true }),
      sb.from('Prediction').select('*', { count: 'exact', head: true }).not('wasWin', 'is', null),
      sb.from('Prediction').select('*', { count: 'exact', head: true }).eq('wasWin', true),
      sb.from('Prediction').select('*', { count: 'exact', head: true }).eq('wasWin', false),
      sb.from('PatternMemory').select('*', { count: 'exact', head: true }),
      sb.from('MissPattern').select('*', { count: 'exact', head: true }),
    ]);

    const totalSpins = spinsResult.count || 0;
    const totalPredictions = predictionsResult.count || 0;
    const totalWins = winsResult.count || 0;
    const totalMisses = missesResult.count || 0;
    const totalPatternsLearned = patternsResult.count || 0;
    const totalMissPatterns = missPatternsResult.count || 0;
    const globalWinRate = totalPredictions > 0 ? totalWins / totalPredictions : 0;

    // Recent win rate
    const { data: recentPreds } = await sb
      .from('Prediction')
      .select('wasWin')
      .not('wasWin', 'is', null)
      .order('createdAt', { ascending: false })
      .limit(20);

    const recentWins = (recentPreds || []).filter(p => p.wasWin === true).length;
    const recentWinRate = (recentPreds || []).length > 0 ? recentWins / (recentPreds || []).length : 0;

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
  } catch (error) {
    console.error('Supabase getPersistentStats error:', error);
    return {
      totalSpins: 0, totalPredictions: 0, totalWins: 0, totalMisses: 0,
      globalWinRate: 0, totalPatternsLearned: 0, totalMissPatterns: 0,
      bestSystem: 'combined', recentWinRate: 0,
    };
  }
}
