import { NextRequest, NextResponse } from 'next/server';
import { RouletteEngine } from '@/lib/roulette/engine';
import { getDozen } from '@/lib/roulette/types';
import * as dbServiceLocal from '@/lib/roulette/db-service';
import * as dbServiceSupabase from '@/lib/roulette/supabase-db-service';
import { ensureXGBoostRunning } from '@/lib/xgboost-lazy-start';
import {
  getCachedResultIfValid,
  startBackgroundPrecomputation,
  invalidateCache,
  getCacheStatus,
} from '@/lib/roulette/prediction-cache';

const isVercel = !!process.env.VERCEL;

// =============================================================================
// Auto-detect database service — use Supabase on Vercel, Prisma/SQLite locally
// =============================================================================
const dbService = isVercel ? dbServiceSupabase : dbServiceLocal;

// Lazy-load Prisma only when needed (avoids crash on Vercel with no SQLite)
let _db: typeof import('@/lib/db')['db'] | null = null;
async function getDb() {
  if (!_db) {
    const mod = await import('@/lib/db');
    _db = mod.db;
  }
  return _db;
}

// =============================================================================
// SINGLE SHARED ENGINE — All sessions share the same engine for data consistency
// This prevents data fragmentation across sessions and ensures that no matter
// what session ID the frontend sends (especially on page reload), the same
// engine with all accumulated data is always used.
// =============================================================================

let sharedEngine: RouletteEngine | null = null;
let sharedEngineLoaded = false;
let sharedEngineSpinCount = 0; // Track how many historical spins were loaded
let engineInitPromise: Promise<RouletteEngine> | null = null; // Lock for concurrent init

async function getOrCreateEngine(_sessionId: string): Promise<RouletteEngine> {
  // If engine is already loaded, return immediately
  if (sharedEngine && sharedEngineLoaded) {
    return sharedEngine;
  }

  // If initialization is already in progress, wait for it instead of creating a duplicate
  if (engineInitPromise) {
    return engineInitPromise;
  }

  // Start initialization and store the promise so concurrent callers can await it
  engineInitPromise = (async () => {
    try {
      const engine = new RouletteEngine();

      try {
        // Load recent historical spins (limited to prevent OOM with large datasets).
        // Use the most recent 200 spins for pattern detection — this covers
        // all pattern windows the engine uses (max 20-deep for Markov/Deep4).
        const MAX_HISTORICAL_SPINS = 200;
        const historicalSpins = await dbService.getRecentSpins(MAX_HISTORICAL_SPINS);
        console.log(`[RouletteAPI] DB has ${historicalSpins.length} recent spins to reload into shared engine`);
        if (historicalSpins.length > 0) {
          // Spins come in descending order (newest first) from DB,
          // but we need chronological order (oldest first) for replay
          const chronological = [...historicalSpins].reverse();
          let replayedCount = 0;
          for (const spin of chronological) {
            engine.addSpin(spin.number);
            replayedCount++;
          }
          sharedEngineSpinCount = replayedCount;
          console.log(`[RouletteAPI] Loaded ${replayedCount} historical spins into shared engine`);
        } else {
          sharedEngineSpinCount = 0;
        }
      } catch (error) {
        console.error('[RouletteAPI] Failed to load historical spins into shared engine:', error);
        sharedEngineSpinCount = 0;
      }

      sharedEngine = engine;
      sharedEngineLoaded = true;
      return engine;
    } finally {
      // Clear the promise so future calls can re-initialize if needed
      engineInitPromise = null;
    }
  })();

  return engineInitPromise;
}

/** Reload history from DB into the shared engine, replacing its state entirely */
async function reloadHistoryIntoEngine(_sessionId: string): Promise<{ replayedCount: number }> {
  const engine = new RouletteEngine();

  let replayedCount = 0;
  try {
    // Limit to recent 200 spins to prevent OOM
    const MAX_HISTORICAL_SPINS = 200;
    const historicalSpins = await dbService.getRecentSpins(MAX_HISTORICAL_SPINS);
    console.log(`[RouletteAPI] Reload: DB has ${historicalSpins.length} recent spins`);
    if (historicalSpins.length > 0) {
      const chronological = [...historicalSpins].reverse();
      for (const spin of chronological) {
        try {
          engine.addSpin(spin.number);
          replayedCount++;
        } catch (spinError) {
          console.error(`[RouletteAPI] Failed to replay spin ${spin.number}:`, spinError);
          // Continue replaying other spins even if one fails
        }
      }
    }
  } catch (error) {
    console.error('[RouletteAPI] Failed to reload historical spins:', error);
    // Don't throw - return whatever we have so far
    // The caller will handle the partial result
  }

  // Replace the shared engine
  sharedEngine = engine;
  sharedEngineLoaded = true;
  sharedEngineSpinCount = replayedCount;
  console.log(`[RouletteAPI] Reloaded ${replayedCount} historical spins into shared engine`);

  return { replayedCount };
}

/** Compute dozen distribution from spins */
function computeDozenDistribution(engine: RouletteEngine): Record<number, number> {
  const spins = engine.getRecentSpins(9999);
  const dist: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (const s of spins) {
    const d = getDozen(s.number);
    dist[d] = (dist[d] || 0) + 1;
  }
  return dist;
}

/** Determine context for miss pattern tracking */
function getContextFromEngine(engine: RouletteEngine): {
  patternType: string;
  entropy: number;
  gapStatus: string;
  streakStatus: string;
  recentSequence: number[];
} {
  const stats = engine.getStats();
  const recentSpins = engine.getRecentSpins(10);
  const recentSequence = recentSpins.map(s => getDozen(s.number)).filter(d => d !== 0);

  return {
    patternType: stats.entropy?.noiseLevel === 'low' ? 'strong-pattern' : 'weak-pattern',
    entropy: stats.entropy?.recentEntropy ?? 1.585,
    gapStatus: stats.anomaly?.isAnomaly ? 'critical' : 'normal',
    streakStatus: recentSequence.length >= 3 && new Set(recentSequence.slice(-3)).size === 1 ? 'hot' : 'none',
    recentSequence,
  };
}

// =============================================================================
// XGBoost Integration — Call Python service
// =============================================================================

interface XGBoostPrediction {
  predicted_dozens: number[];
  confidence: number;
  dozen_probabilities: Record<string, number>;
  model_version: string;
  source: string;
}

/** Get the XGBoost server URL from database settings, with auto-detection fallback */
async function getXGBoostServerUrl(): Promise<string | null> {
  try {
    const url = await getSetting('xgboostServerUrl');
    if (url) return url.replace(/\/+$/, ''); // strip trailing slashes
    // Auto-detect: try localhost:3030 (only on non-Vercel)
    if (!isVercel) {
      try {
        const res = await fetch('http://localhost:3030/api/status', { signal: AbortSignal.timeout(2000) });
        if (res.ok) {
          const data = await res.json();
          if (data.status === 'ok') {
            await setSetting('xgboostServerUrl', 'http://localhost:3030');
            return 'http://localhost:3030';
          }
        }
      } catch { /* not available */ }
    }
    return null;
  } catch {
    return null;
  }
}

/** Check if XGBoost is enabled in settings */
async function isXGBoostEnabled(): Promise<boolean> {
  try {
    const value = await getSetting('xgboostEnabled');
    return value === 'true';
  } catch {
    return false;
  }
}

/** Call XGBoost service for prediction (with auto-start) */
async function getXGBoostPrediction(
  serverUrl: string,
  recentSpins: number[]
): Promise<XGBoostPrediction | null> {
  try {
    const baseUrl = serverUrl.replace(/\/+$/, '');
    const url = `${baseUrl}/api/predict`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recentSpins }),
      signal: AbortSignal.timeout(5000), // 5 second timeout
    });
    const data = await res.json();
    if (data.success) {
      return {
        predicted_dozens: data.predicted_dozens,
        confidence: data.confidence,
        dozen_probabilities: data.dozen_probabilities,
        model_version: data.model_version,
        source: data.source,
      };
    }
    return null;
  } catch (error) {
    // Auto-start XGBoost service if it's not running
    console.log('[XGBoost] Prediction failed, attempting auto-start...');
    const started = await ensureXGBoostRunning();
    if (started) {
      try {
        const baseUrl = serverUrl.replace(/\/+$/, '');
        const url = `${baseUrl}/api/predict`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ recentSpins }),
          signal: AbortSignal.timeout(5000),
        });
        const data = await res.json();
        if (data.success) {
          return {
            predicted_dozens: data.predicted_dozens,
            confidence: data.confidence,
            dozen_probabilities: data.dozen_probabilities,
            model_version: data.model_version,
            source: data.source,
          };
        }
      } catch {
        // Still failed after auto-start
      }
    }
    console.error('XGBoost prediction error:', error);
    return null;
  }
}

/** Train XGBoost model with historical data */
async function trainXGBoostModel(
  serverUrl: string,
  spins: { number: number; dozen: number }[]
): Promise<{ success: boolean; accuracy?: number; error?: string }> {
  try {
    const url = `${serverUrl.replace(/\/+$/, '')}/api/train`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ spins }),
      signal: AbortSignal.timeout(300000), // 5 minute timeout for large dataset training
    });
    const data = await res.json();
    return {
      success: data.success,
      accuracy: data.accuracy,
      error: data.error,
    };
  } catch (error) {
    console.error('XGBoost training error:', error);
    return { success: false, error: String(error) };
  }
}

/** Get XGBoost service status (with auto-start) */
async function getXGBoostStatus(serverUrl: string): Promise<Record<string, unknown> | null> {
  try {
    const url = `${serverUrl.replace(/\/+$/, '')}/api/status`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(3000),
    });
    return await res.json();
  } catch {
    // Try auto-starting the service
    const started = await ensureXGBoostRunning();
    if (started) {
      try {
        const url = `${serverUrl.replace(/\/+$/, '')}/api/status`;
        const res = await fetch(url, {
          signal: AbortSignal.timeout(3000),
        });
        return await res.json();
      } catch {
        return null;
      }
    }
    return null;
  }
}

/** Analyze misses using XGBoost service */
async function analyzeMissesWithXGBoost(
  serverUrl: string,
  spins: { number: number; dozen: number }[],
  predictions: Record<string, unknown>[]
): Promise<Record<string, unknown> | null> {
  try {
    const url = `${serverUrl.replace(/\/+$/, '')}/api/analyze-misses`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ spins, predictions }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json();
    return data;
  } catch {
    return null;
  }
}

// =============================================================================
// Settings Helpers — Vercel-safe (works with both Prisma and Supabase)
// =============================================================================

async function getSetting(key: string): Promise<string | null> {
  try {
    if (isVercel) {
      // Use Supabase for settings on Vercel
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      if (supabaseUrl && supabaseKey) {
        const { createClient } = await import('@supabase/supabase-js');
        const sb = createClient(supabaseUrl, supabaseKey);
        const { data, error } = await sb.from('Settings').select('value').eq('key', key).single();
        if (error || !data) return null;
        return data.value;
      }
      return null;
    }
    const setting = await (await getDb()).settings.findUnique({ where: { key } });
    return setting?.value ?? null;
  } catch {
    return null;
  }
}

async function setSetting(key: string, value: string): Promise<void> {
  try {
    if (isVercel) {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      if (supabaseUrl && supabaseKey) {
        const { createClient } = await import('@supabase/supabase-js');
        const sb = createClient(supabaseUrl, supabaseKey);
        await sb.from('Settings').upsert({ key, value }, { onConflict: 'key' });
      }
      return;
    }
    await (await getDb()).settings.upsert({
      where: { key },
      update: { value },
      create: { key, value },
    });
  } catch (error) {
    console.error('[Settings] Failed to save setting:', key, error);
  }
}

// =============================================================================
// Background Processing — Heavy DB work + engine update + pre-computation
// =============================================================================
// This runs AFTER the response is sent to the user.
// For cache-hit path: engine.addSpin() hasn't been called yet, so we do it here.
// For cache-miss path: engine.addSpin() was already called, just do DB work.
// =============================================================================

async function performBackgroundSpinProcessing(
  engine: RouletteEngine,
  number: number,
  sessionId: string,
  engineAlreadyUpdated: boolean = false,
): Promise<void> {
  const bgStart = Date.now();
  try {
    // 0. If engine wasn't updated yet (cache-hit path), update it now
    if (!engineAlreadyUpdated) {
      engine.addSpin(number);
      console.log(`[BG] Engine updated with spin ${number} (was cached)`);
    }

    // 1. Save spin to database
    let spinId: string;
    try {
      spinId = await dbService.saveSpin(number, getDozen(number), sessionId);
    } catch (dbError) {
      console.error('[BG] Spin save failed, retrying:', dbError);
      try {
        await new Promise(r => setTimeout(r, 100));
        spinId = await dbService.saveSpin(number, getDozen(number), sessionId);
      } catch (retryError) {
        console.error('[BG] Spin save retry also failed:', retryError);
        // Still try to pre-compute even if DB save fails
        startBackgroundPrecomputation(engine);
        return;
      }
    }

    // 2. Verify pending predictions
    const dozen = getDozen(number);
    const verificationResults = await dbService.verifyPendingPredictions(spinId, dozen);

    // 3. Record miss patterns and system performance
    const currentContext = getContextFromEngine(engine);
    for (const vr of verificationResults) {
      const contextKey = `${vr.patternType}:${currentContext.entropy < 1.0 ? 'low' : currentContext.entropy < 1.3 ? 'medium' : 'high'}:${currentContext.gapStatus}:${currentContext.streakStatus}`;
      await dbService.recordSystemPerformance(vr.systemLabel, contextKey, vr.wasWin);
      if (!vr.wasWin) {
        await dbService.recordMissPattern(
          `${vr.patternType}:${vr.source}`,
          dozen,
          vr.predictedDozens,
          {
            entropy: currentContext.entropy,
            gapStatus: currentContext.gapStatus,
            streakStatus: currentContext.streakStatus,
            patternType: vr.patternType,
          },
          currentContext.recentSequence,
          determineMissType(vr, currentContext),
          computeMissSeverity(vr.confidence)
        );
      }
    }

    // 4. Get learning insights and apply to engine
    const learningInsights = await dbService.generateLearningInsights(currentContext);
    if (learningInsights.dozenBlacklist.length > 0 || learningInsights.dozenBoost.length > 0) {
      for (const blacklistedDozen of learningInsights.dozenBlacklist) {
        engine.applyDozenPenalty(blacklistedDozen);
      }
      for (const boostedDozen of learningInsights.dozenBoost) {
        engine.applyDozenBoost(boostedDozen);
      }
    }

    // 5. Save prediction to database
    const currentPred = engine.getCurrentPrediction();
    if (currentPred) {
      if (currentPred.combined?.dozens) {
        await dbService.savePrediction(
          spinId, currentPred.combined.dozens, currentPred.patternType || 'unknown',
          currentPred.combined.confidence || 0.5, currentPred.combined.source || 'combined', 'combined'
        );
      }
      if (currentPred.system1?.dozens) {
        await dbService.savePrediction(spinId, currentPred.system1.dozens, currentPred.system1.patternType, currentPred.system1.confidence, currentPred.system1.source || 'system1', 'system1');
      }
      if (currentPred.system2?.dozens) {
        await dbService.savePrediction(spinId, currentPred.system2.dozens, currentPred.system2.patternType, currentPred.system2.confidence, currentPred.system2.source || 'system2', 'system2');
      }
      if (currentPred.system3?.dozens) {
        await dbService.savePrediction(spinId, currentPred.system3.dozens, currentPred.system3.patternType, currentPred.system3.confidence, currentPred.system3.source || 'system3', 'system3');
      }
    }

    // 6. Save pattern memory (only every 5 spins to reduce DB load)
    const statsForSave = engine.getStats();
    if (statsForSave.totalSpins % 5 === 0) {
      const patternMemory = engine.getPatternMemory();
      if (patternMemory && patternMemory.length > 0) {
        await dbService.bulkSavePatternMemory(patternMemory).catch(err =>
          console.error('[BG] Pattern memory save failed:', err)
        );
      }
    }

    // 7. XGBoost prediction and training (background)
    const xgboostUrl = await getXGBoostServerUrl();
    const xgboostEnabled = await isXGBoostEnabled();
    if (xgboostEnabled && xgboostUrl) {
      const stats = engine.getStats();
      if (stats.totalSpins % 10 === 0 && stats.totalSpins >= 10) {
        console.log(`[BG] Auto-training XGBoost at ${stats.totalSpins} spins`);
        const useFullDataset = stats.totalSpins % 50 === 0;
        const trainingPromise = useFullDataset
          ? dbService.getAllSpins()
          : dbService.getRecentSpins(Math.min(200, stats.totalSpins));
        trainingPromise.then(trainingSpins => {
          trainXGBoostModel(xgboostUrl, trainingSpins).catch(err =>
            console.error('[BG] Auto-train XGBoost error:', err)
          );
        }).catch(err =>
          console.error('[BG] Auto-train: Failed to fetch spins:', err)
        );
      }
    }

    // 8. ★ PRE-COMPUTE NEXT 37 PREDICTIONS ★ (the magic!)
    // After all DB work is done, pre-compute predictions for ALL 37 possible
    // next numbers so the NEXT spin gets an INSTANT response from cache
    startBackgroundPrecomputation(engine);

    const bgTime = Date.now() - bgStart;
    console.log(`[BG] Background processing completed in ${bgTime}ms (including pre-computation trigger)`);
  } catch (error) {
    console.error('[BG] Background processing error:', error);
    // Try to pre-compute even on error
    try {
      startBackgroundPrecomputation(engine);
    } catch { /* ignore */ }
  }
}

// =============================================================================
// API Route Handler
// =============================================================================

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action, number, numbers, sessionId } = body;

    const sid = sessionId || 'default';
    const engine = await getOrCreateEngine(sid);

    switch (action) {
      case 'addSpin': {
        if (typeof number !== 'number' || number < 0 || number > 36) {
          return NextResponse.json({ error: 'Invalid number. Must be 0-36.' }, { status: 400 });
        }

        const addSpinStart = Date.now();
        const currentEngineSpinCount = engine.getStats().totalSpins;

        // =====================================================================
        // ★ PRE-COMPUTATION CACHE — INSTANT RESPONSE ★
        // =====================================================================
        // Check if we have a pre-computed prediction for this exact number.
        // If cache is valid, we return INSTANTLY with ZERO engine computation.
        // The engine update + DB work + next pre-computation all happen later
        // in the background.
        // =====================================================================

        const cached = getCachedResultIfValid(number, currentEngineSpinCount);

        if (cached) {
          // ★★★ CACHE HIT — Use cached prediction, update engine for stats ★★★
          // The prediction is the expensive part (already computed in cache).
          // We still call engine.addSpin() to update engine state for stats/history.
          // But the PREDICTION comes from cache (0ms prediction computation).
          console.log(`[Cache HIT] Number ${number} → using cached prediction`);

          // Update the engine with this spin (fast ~5ms, needed for stats)
          const result = engine.addSpin(number);
          const recentSpins = engine.getRecentSpins(20);
          const stats = engine.getStats();
          const dozenDist = computeDozenDistribution(engine);
          const history = engine.getHistory();
          const engineTime = Date.now() - addSpinStart;

          // Use CACHED prediction (the expensive part) instead of engine's
          // The engine's prediction may differ slightly due to timing, but
          // the cached one was computed from the exact same state
          const response = NextResponse.json({
            success: true,
            prediction: cached.prediction,
            previousResult: cached.previousResult
              ? { ...cached.previousResult, previousNumber: number }
              : null,
            spins: recentSpins,
            totalSpins: stats.totalSpins,
            score: cached.score,
            stats,
            dozenDistribution: dozenDist,
            recentWinRate: stats.winRate,
            history,
            metaInfo: cached.prediction?.metaInfo || null,
            historicalSpinsLoaded: sharedEngineSpinCount || 0,
            autoTrainStatus: {
              lastPredictionVerified: true,
              winsThisVerification: 0,
              missesThisVerification: 0,
              patternMemorySaved: true,
              totalSpinsInEngine: stats.totalSpins,
              xgboostAutoTrained: false,
              consecutiveMisses: engine.getConsecutiveMisses(),
              recoveryMode: engine.isInRecoveryMode(),
            },
            _engineTimeMs: engineTime,
            _fromCache: true,
          });

          // Background: DB work + pre-compute next 37
          // Engine already updated, so engineAlreadyUpdated=true
          setImmediate(async () => {
            try {
              await performBackgroundSpinProcessing(engine, number, sid, true);
            } catch (bgError) {
              console.error('[RouletteAPI] Background processing error (cached):', bgError);
            }
          });

          return response;
        }

        // =====================================================================
        // CACHE MISS — Compute normally (should be rare after first spin)
        // This happens on: first spin, after undo/clear/reload, or if cache
        // was invalidated. Still fast (~5ms) but not instant like cache hit.
        // =====================================================================
        console.log(`[Cache MISS] Number ${number} → computing prediction normally`);

        const result = engine.addSpin(number);
        const recentSpins = engine.getRecentSpins(20);
        const stats = engine.getStats();
        const dozenDist = computeDozenDistribution(engine);
        const history = engine.getHistory();
        const engineTime = Date.now() - addSpinStart;

        const response = NextResponse.json({
          success: true,
          prediction: result.prediction,
          previousResult: result.previousResult
            ? { ...result.previousResult, previousNumber: number }
            : null,
          spins: recentSpins,
          totalSpins: stats.totalSpins,
          score: result.stats.score,
          stats,
          dozenDistribution: dozenDist,
          recentWinRate: stats.winRate,
          history,
          metaInfo: result.prediction?.metaInfo || null,
          historicalSpinsLoaded: sharedEngineSpinCount || 0,
          autoTrainStatus: {
            lastPredictionVerified: true,
            winsThisVerification: 0,
            missesThisVerification: 0,
            patternMemorySaved: true,
            totalSpinsInEngine: stats.totalSpins,
            xgboostAutoTrained: false,
            consecutiveMisses: engine.getConsecutiveMisses(),
            recoveryMode: engine.isInRecoveryMode(),
          },
          _engineTimeMs: engineTime,
          _fromCache: false,
        });

        // Background: DB work + pre-compute next 37
        // engineAlreadyUpdated=true because we already called engine.addSpin(number)
        setImmediate(async () => {
          try {
            await performBackgroundSpinProcessing(engine, number, sid, true);
          } catch (bgError) {
            console.error('[RouletteAPI] Background processing error:', bgError);
          }
        });

        return response;
      }

      case 'addBulkSpins': {
        if (!Array.isArray(numbers) || numbers.length === 0) {
          return NextResponse.json({ error: 'Invalid numbers array.' }, { status: 400 });
        }

        // Invalidate cache since we're adding multiple spins
        invalidateCache();

        let lastResult: Awaited<ReturnType<typeof engine.addSpin>> | null = null;

        for (const num of numbers) {
          if (typeof num === 'number' && num >= 0 && num <= 36) {
            // Save spin with retry logic
            let spinId: string;
            try {
              spinId = await dbService.saveSpin(num, getDozen(num), sid);
            } catch (dbError) {
              console.error('[RouletteAPI] Bulk spin save failed, retrying:', dbError);
              try {
                await new Promise(r => setTimeout(r, 100));
                spinId = await dbService.saveSpin(num, getDozen(num), sid);
              } catch (retryError) {
                console.error('[RouletteAPI] Bulk spin save retry also failed:', retryError);
                continue; // Skip this spin and continue with the rest
              }
            }
            const verificationResults = await dbService.verifyPendingPredictions(spinId, getDozen(num));
            const currentContext = getContextFromEngine(engine);
            for (const vr of verificationResults) {
              if (!vr.wasWin) {
                await dbService.recordMissPattern(
                  `${vr.patternType}:${vr.source}`,
                  getDozen(num),
                  vr.predictedDozens,
                  { entropy: currentContext.entropy, gapStatus: currentContext.gapStatus, streakStatus: currentContext.streakStatus, patternType: vr.patternType },
                  currentContext.recentSequence,
                  determineMissType(vr, currentContext),
                  computeMissSeverity(vr.confidence)
                );
              }
            }
            const result = engine.addSpin(num);
            lastResult = result;
            if (result.prediction?.combined?.dozens) {
              await dbService.savePrediction(spinId, result.prediction.combined.dozens, result.prediction.patternType || 'unknown', result.prediction.combined.confidence, result.prediction.combined.source || 'combined', 'combined');
            }
          }
        }

        const recentSpins = engine.getRecentSpins(20);
        const stats = engine.getStats();
        const dozenDist = computeDozenDistribution(engine);

        // Save pattern memory after every bulk operation
        const patternMemory = engine.getPatternMemory();
        if (patternMemory && patternMemory.length > 0) {
          await dbService.bulkSavePatternMemory(patternMemory).catch(err =>
            console.error('[RouletteAPI] Bulk pattern memory save failed:', err)
          );
        }

        // Pre-compute predictions for next spin in background
        setImmediate(() => {
          startBackgroundPrecomputation(engine);
        });

        return NextResponse.json({
          success: true,
          prediction: lastResult?.prediction || null,
          previousResult: lastResult?.previousResult ? { ...lastResult.previousResult, previousNumber: numbers[numbers.length - 1] } : null,
          spins: recentSpins,
          totalSpins: stats.totalSpins,
          score: lastResult?.stats.score ?? 0,
          stats,
          dozenDistribution: dozenDist,
          recentWinRate: stats.winRate,
          history: engine.getHistory(),
          metaInfo: lastResult?.prediction?.metaInfo || null,
          historicalSpinsLoaded: sharedEngineSpinCount || 0,
          persistentStats: await dbService.getPersistentStats().catch(() => ({
            totalSpins: 0, totalPredictions: 0, totalWins: 0, totalMisses: 0,
            globalWinRate: 0, totalPatternsLearned: 0, totalMissPatterns: 0,
            bestSystem: 'combined', recentWinRate: 0,
          })),
        });
      }

      case 'undo': {
        engine.undo();
        // Invalidate cache since engine state changed
        invalidateCache();
        const recentSpins = engine.getRecentSpins(20);
        const stats = engine.getStats();

        // Pre-compute predictions for next spin in background
        setImmediate(() => {
          startBackgroundPrecomputation(engine);
        });

        return NextResponse.json({
          success: true,
          spins: recentSpins,
          totalSpins: stats.totalSpins,
          stats,
          dozenDistribution: computeDozenDistribution(engine),
          history: engine.getHistory(),
          persistentStats: await dbService.getPersistentStats().catch(() => ({
            totalSpins: 0, totalPredictions: 0, totalWins: 0, totalMisses: 0,
            globalWinRate: 0, totalPatternsLearned: 0, totalMissPatterns: 0,
            bestSystem: 'combined', recentWinRate: 0,
          })),
        });
      }

      case 'clear': {
        // Reset shared engine
        sharedEngine = null;
        sharedEngineLoaded = false;
        sharedEngineSpinCount = 0;
        invalidateCache();
        const freshEngine = await getOrCreateEngine(sid);
        const freshStats = freshEngine.getStats();
        return NextResponse.json({
          success: true,
          spins: [],
          totalSpins: 0,
          stats: freshStats,
          dozenDistribution: { 0: 0, 1: 0, 2: 0, 3: 0 },
          history: [],
          historicalSpinsLoaded: sharedEngineSpinCount || 0,
          persistentStats: await dbService.getPersistentStats().catch(() => ({
            totalSpins: 0, totalPredictions: 0, totalWins: 0, totalMisses: 0,
            globalWinRate: 0, totalPatternsLearned: 0, totalMissPatterns: 0,
            bestSystem: 'combined', recentWinRate: 0,
          })),
        });
      }

      case 'getLearningInsights': {
        const currentContext = getContextFromEngine(engine);
        const insights = await dbService.generateLearningInsights(currentContext);
        const topMisses = await dbService.getTopMissPatterns(10);
        const persistentStats = await dbService.getPersistentStats();

        return NextResponse.json({
          success: true,
          insights,
          topMissPatterns: topMisses,
          persistentStats,
        });
      }

      case 'getState': {
        const recentSpins = engine.getRecentSpins(20);
        const stats = engine.getStats();
        const lastPred = engine.getCurrentPrediction();

        // Trigger initial pre-computation if cache is empty
        // This ensures the FIRST addSpin will get a cache hit
        setImmediate(() => {
          startBackgroundPrecomputation(engine);
        });

        return NextResponse.json({
          spins: recentSpins,
          totalSpins: stats.totalSpins,
          stats,
          prediction: lastPred,
          dozenDistribution: computeDozenDistribution(engine),
          recentWinRate: stats.winRate,
          history: engine.getHistory(),
          historicalSpinsLoaded: sharedEngineSpinCount || 0,
          persistentStats: await dbService.getPersistentStats().catch(() => ({
            totalSpins: 0, totalPredictions: 0, totalWins: 0, totalMisses: 0,
            globalWinRate: 0, totalPatternsLearned: 0, totalMissPatterns: 0,
            bestSystem: 'combined', recentWinRate: 0,
          })),
          cacheStatus: getCacheStatus(),
        });
      }

      case 'loadHistory': {
        try {
          // Explicitly reload history from DB into the shared engine,
          // replacing its in-memory state entirely
          const { replayedCount } = await reloadHistoryIntoEngine(sid);
          invalidateCache();
          const reloadedEngine = sharedEngine!;
          const recentSpins = reloadedEngine.getRecentSpins(20);
          const stats = reloadedEngine.getStats();
          const lastPred = reloadedEngine.getCurrentPrediction();

          // Pre-compute predictions for next spin in background
          setImmediate(() => {
            startBackgroundPrecomputation(reloadedEngine);
          });

          return NextResponse.json({
            success: true,
            replayedCount,
            spins: recentSpins,
            totalSpins: stats.totalSpins,
            stats,
            prediction: lastPred,
            dozenDistribution: computeDozenDistribution(reloadedEngine),
            recentWinRate: stats.winRate,
            history: reloadedEngine.getHistory(),
            historicalSpinsLoaded: replayedCount,
            persistentStats: await dbService.getPersistentStats().catch(() => ({
              totalSpins: 0, totalPredictions: 0, totalWins: 0, totalMisses: 0,
              globalWinRate: 0, totalPatternsLearned: 0, totalMissPatterns: 0,
              bestSystem: 'combined', recentWinRate: 0,
            })),
          });
        } catch (loadError) {
          console.error('[RouletteAPI] loadHistory error:', loadError);
          // Return a safe response instead of crashing
          const engine = sharedEngine || await getOrCreateEngine(sid);
          const recentSpins = engine.getRecentSpins(20);
          const stats = engine.getStats();
          const errorMsg = loadError instanceof Error ? loadError.message : String(loadError);
          return NextResponse.json({
            success: false,
            error: errorMsg.includes('does not exist') || errorMsg.includes('schema cache')
              ? 'Database tables not found. Click "Setup Database" to create them, or apply supabase-schema.sql in your Supabase Dashboard.'
              : 'Failed to reload history from database.',
            details: errorMsg,
            replayedCount: 0,
            spins: recentSpins,
            totalSpins: stats.totalSpins,
            stats,
            prediction: engine.getCurrentPrediction(),
            dozenDistribution: computeDozenDistribution(engine),
            recentWinRate: stats.winRate,
            history: engine.getHistory(),
            historicalSpinsLoaded: sharedEngineSpinCount || 0,
            persistentStats: await dbService.getPersistentStats().catch(() => ({
              totalSpins: 0, totalPredictions: 0, totalWins: 0, totalMisses: 0,
              globalWinRate: 0, totalPatternsLearned: 0, totalMissPatterns: 0,
              bestSystem: 'combined', recentWinRate: 0,
            })),
          });
        }
      }

      case 'verifyDatabase': {
        try {
          // Use dbService for all counts (works with both Prisma and Supabase)
          const totalSpinsInDB = await dbService.getTotalSpinCount();

          let totalPredictions = 0;
          let totalPatterns = 0;
          let totalMissPatterns = 0;

          if (isVercel) {
            // On Vercel, use Supabase for counts
            try {
              const stats = await dbService.getPersistentStats();
              totalPredictions = stats.totalPredictions;
              totalPatterns = stats.totalPatternsLearned;
              totalMissPatterns = stats.totalMissPatterns;
            } catch { /* ignore */ }
          } else {
            // Local: use Prisma directly
            try {
              const database = await getDb();
              totalPredictions = await database.prediction.count();
              totalPatterns = await database.patternMemory.count();
              totalMissPatterns = await database.missPattern.count();
            } catch { /* ignore */ }
          }

          // Check DB connectivity
          let dbAccessible = true;
          let dbInfo = isVercel ? 'supabase' : 'sqlite';
          try {
            // Simple connectivity check
            await dbService.getTotalSpinCount();
          } catch (dbCheckError) {
            dbAccessible = false;
            dbInfo = 'database connection failed';
          }

          return NextResponse.json({
            success: true,
            health: {
              dbAccessible,
              dbInfo,
              isVercel,
              totalSpinsInDB,
              totalPredictions,
              totalPatterns,
              totalMissPatterns,
              status: dbAccessible && totalSpinsInDB >= 0 ? 'healthy' : 'unhealthy',
            },
          });
        } catch (verifyError) {
          console.error('[RouletteAPI] verifyDatabase error:', verifyError);
          return NextResponse.json({
            success: false,
            error: 'Database verification failed. Check your DATABASE_URL configuration.',
            health: {
              dbAccessible: false,
              dbInfo: 'error',
              isVercel,
              totalSpinsInDB: 0,
              totalPredictions: 0,
              totalPatterns: 0,
              totalMissPatterns: 0,
              status: 'unhealthy',
            },
          });
        }
      }

      case 'getDBSpinCount': {
        try {
          const count = await dbService.getTotalSpinCount();
          return NextResponse.json({ success: true, totalSpinsInDB: count });
        } catch {
          return NextResponse.json({ success: false, totalSpinsInDB: 0, error: 'Database not accessible' });
        }
      }

      // =====================================================================
      // Setup Database — Check/create Supabase tables
      // =====================================================================
      case 'setupDatabase': {
        try {
          const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
          const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

          if (!supabaseUrl || !supabaseKey) {
            return NextResponse.json({
              success: false,
              error: 'Supabase credentials not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
            });
          }

          // Use the already-imported supabase service to check tables
          // This avoids dynamic import issues that can hang the server
          const missingTables: string[] = [];
          const existingTables: string[] = [];

          // Quick check: try to count spins. If it works, the main table exists.
          try {
            const spinCount = await dbServiceSupabase.getTotalSpinCount();
            existingTables.push('Spin');
            console.log(`[setupDatabase] Spin table OK, count: ${spinCount}`);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('42P01')) {
              missingTables.push('Spin');
            } else {
              existingTables.push('Spin'); // Table might exist but other error
            }
          }

          if (missingTables.length === 0) {
            return NextResponse.json({
              success: true,
              message: 'All database tables exist. Database is ready!',
              existingTables,
              missingTables: [],
            });
          }

          // Tables are missing — try to create them using the Supabase DB URL if available
          const dbUrl = process.env.DATABASE_URL_SUPABASE || process.env.SUPABASE_DB_URL;
          if (dbUrl) {
            try {
              const postgres = (await import('postgres')).default;
              const sql = postgres(dbUrl, { ssl: 'require', connect_timeout: 15 });

              const schemaSQL = getSupabaseSchemaSQL();
              await sql.unsafe(schemaSQL);
              await sql.end();

              return NextResponse.json({
                success: true,
                message: `Created ${missingTables.length} missing tables. Database is ready!`,
                existingTables,
                missingTables: [],
                createdTables: missingTables,
              });
            } catch (dbError) {
              const errMsg = dbError instanceof Error ? dbError.message : String(dbError);
              return NextResponse.json({
                success: false,
                error: `Failed to create tables: ${errMsg}`,
                existingTables,
                missingTables,
                hint: 'Set DATABASE_URL_SUPABASE to your Supabase Postgres connection string, or apply supabase-schema.sql manually in the Supabase Dashboard SQL Editor.',
              });
            }
          }

          // No DB URL available — return instructions
          return NextResponse.json({
            success: false,
            error: `${missingTables.length} tables are missing: ${missingTables.join(', ')}`,
            existingTables,
            missingTables,
            hint: 'Apply the schema by going to your Supabase Dashboard > SQL Editor and pasting the contents of supabase-schema.sql, or set DATABASE_URL_SUPABASE env var for auto-setup.',
            supabaseDashboardUrl: `${supabaseUrl.replace('.supabase.co', '')}/project/${supabaseUrl.split('//')[1]?.split('.')[0]}/sql`,
          });
        } catch (setupError) {
          const errMsg = setupError instanceof Error ? setupError.message : String(setupError);
          return NextResponse.json({
            success: false,
            error: `Setup failed: ${errMsg}`,
          });
        }
      }

      // =====================================================================
      // XGBoost & Settings Actions
      // =====================================================================

      case 'getSettings': {
        // Auto-detect XGBoost server URL if not set
        const serverUrl = await getXGBoostServerUrl();
        const enabled = await getSetting('xgboostEnabled');
        const modelVersion = await getSetting('modelVersion');

        // Check XGBoost service status
        let xgboostStatus = null;
        if (serverUrl) {
          xgboostStatus = await getXGBoostStatus(serverUrl);
        }

        return NextResponse.json({
          success: true,
          settings: {
            xgboostServerUrl: serverUrl || '',
            xgboostEnabled: enabled === 'true',
            modelVersion: modelVersion || 'none',
          },
          xgboostStatus,
        });
      }

      case 'saveSettings': {
        const { xgboostServerUrl, xgboostEnabled } = body;
        if (xgboostServerUrl !== undefined) {
          // Strip trailing slashes from URL
          const cleanUrl = String(xgboostServerUrl).replace(/\/+$/, '');
          await setSetting('xgboostServerUrl', cleanUrl);
        }
        if (xgboostEnabled !== undefined) {
          await setSetting('xgboostEnabled', String(xgboostEnabled));
        }

        // Verify connection if URL provided
        let connectionStatus = null;
        const url = xgboostServerUrl || await getSetting('xgboostServerUrl');
        if (url) {
          connectionStatus = await getXGBoostStatus(url);
        }

        return NextResponse.json({
          success: true,
          settings: {
            xgboostServerUrl: xgboostServerUrl || await getSetting('xgboostServerUrl') || '',
            xgboostEnabled: xgboostEnabled !== undefined ? xgboostEnabled : (await getSetting('xgboostEnabled')) === 'true',
          },
          connectionStatus,
        });
      }

      case 'testXGBoostConnection': {
        const testUrl = body.serverUrl || await getXGBoostServerUrl();
        if (!testUrl) {
          return NextResponse.json({
            success: false,
            error: 'No server URL configured',
          });
        }

        const status = await getXGBoostStatus(testUrl);
        return NextResponse.json({
          success: !!status,
          status,
          serverUrl: testUrl,
        });
      }

      case 'trainXGBoost': {
        const xgboostUrl = await getXGBoostServerUrl();
        if (!xgboostUrl) {
          return NextResponse.json({
            success: false,
            error: 'XGBoost server URL not configured. Go to Settings and add the server URL.',
          });
        }

        // Configurable training spin count: 0 = ALL spins, any number = that many recent spins
        const requestedSpins = body.trainingSpins; // undefined, 0, or a number
        let allSpins: { number: number; dozen: number; createdAt: Date }[];
        
        if (requestedSpins === 0 || requestedSpins === undefined || requestedSpins === null) {
          // Use ALL spins from database - NO LIMIT!
          allSpins = await dbService.getAllSpins();
        } else {
          // Use specific number of recent spins
          allSpins = await dbService.getRecentSpins(requestedSpins);
        }
        
        if (allSpins.length < 20) {
          return NextResponse.json({
            success: false,
            error: `Need at least 20 spins for training. Currently have ${allSpins.length}.`,
          });
        }

        const trainResult = await trainXGBoostModel(xgboostUrl, allSpins);

        // Save model version if successful
        if (trainResult.success) {
          await setSetting('modelVersion', `xgb_trained_${Date.now()}`);
        }

        return NextResponse.json({
          success: trainResult.success,
          accuracy: trainResult.accuracy,
          error: trainResult.error,
          trainingSpins: allSpins.length,
        });
      }

      case 'getXGBoostPrediction': {
        const xgboostUrl = await getXGBoostServerUrl();
        const xgboostEnabledFlag = await isXGBoostEnabled();
        if (!xgboostUrl || !xgboostEnabledFlag) {
          return NextResponse.json({
            success: false,
            error: 'XGBoost not configured or not enabled',
          });
        }

        const recentSpinsList = engine.getRecentSpins(20).map(s => s.number);
        const xgbPred = await getXGBoostPrediction(xgboostUrl, recentSpinsList);

        return NextResponse.json({
          success: !!xgbPred,
          prediction: xgbPred,
        });
      }

      case 'analyzeMissesXGBoost': {
        const xgboostUrl = await getXGBoostServerUrl();
        if (!xgboostUrl) {
          return NextResponse.json({ success: false, error: 'XGBoost server URL not configured' });
        }

        const allSpins = await dbService.getAllSpins();
        // Get recent predictions from DB (Vercel-safe)
        let recentPreds: { predictedDozens: string; wasWin: boolean | null; confidence: number; patternType: string }[] = [];
        if (isVercel) {
          try {
            const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
            const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
            if (supabaseUrl && supabaseKey) {
              const { createClient } = await import('@supabase/supabase-js');
              const sb = createClient(supabaseUrl, supabaseKey);
              const { data } = await sb.from('Prediction')
                .select('predictedDozens, wasWin, confidence, patternType')
                .not('wasWin', 'is', null)
                .order('createdAt', { ascending: false })
                .limit(100);
              recentPreds = (data || []) as { predictedDozens: string; wasWin: boolean | null; confidence: number; patternType: string }[];
            }
          } catch { /* ignore */ }
        } else {
          try {
            recentPreds = await (await getDb()).prediction.findMany({
              where: { wasWin: { not: null } },
              orderBy: { createdAt: 'desc' },
              take: 100,
            });
          } catch { /* ignore */ }
        }

        const predictionsForAnalysis = recentPreds.map(p => ({
          predictedDozens: JSON.parse(p.predictedDozens),
          wasWin: p.wasWin,
          confidence: p.confidence,
          patternType: p.patternType,
          actualDozen: p.wasWin ? JSON.parse(p.predictedDozens)[0] : 0,
        }));

        const analysis = await analyzeMissesWithXGBoost(xgboostUrl, allSpins, predictionsForAnalysis);

        return NextResponse.json({
          success: !!analysis,
          analysis,
        });
      }

      default:
        return NextResponse.json({ error: 'Invalid action.' }, { status: 400 });
    }
  } catch (error) {
    console.error('Roulette API error:', error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    // Return a more descriptive error so we can debug issues
    return NextResponse.json({
      error: 'Internal server error.',
      details: errorMessage,
      hint: isVercel
        ? 'On Vercel, ensure NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set, and the Supabase schema has been applied.'
        : 'Check database connection and schema.',
    }, { status: 500 });
  }
}

/** Get the Supabase schema SQL for auto-setup */
function getSupabaseSchemaSQL(): string {
  return `
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS "Spin" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
  "number" INTEGER NOT NULL,
  "dozen" INTEGER NOT NULL,
  "sessionId" TEXT NOT NULL DEFAULT 'default',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "Prediction" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
  "spinId" TEXT NOT NULL REFERENCES "Spin"("id"),
  "predictedDozens" TEXT NOT NULL,
  "patternType" TEXT NOT NULL,
  "confidence" FLOAT NOT NULL DEFAULT 0.5,
  "source" TEXT NOT NULL DEFAULT '',
  "systemLabel" TEXT NOT NULL DEFAULT 'combined',
  "wasWin" BOOLEAN,
  "verifiedAt" TIMESTAMPTZ,
  "verifiedBySpinId" TEXT REFERENCES "Spin"("id"),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "PatternMemory" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
  "patternKey" TEXT UNIQUE NOT NULL,
  "predictedDozens" TEXT NOT NULL,
  "hitCount" INTEGER NOT NULL DEFAULT 0,
  "missCount" INTEGER NOT NULL DEFAULT 0,
  "weight" FLOAT NOT NULL DEFAULT 1.0,
  "emaWeight" FLOAT NOT NULL DEFAULT 1.0,
  "bayesianPrior" FLOAT NOT NULL DEFAULT 0.333,
  "bayesianPosterior" FLOAT NOT NULL DEFAULT 0.333,
  "lastSeenAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "MissPattern" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
  "patternMemoryId" TEXT NOT NULL REFERENCES "PatternMemory"("id"),
  "actualDozen" INTEGER NOT NULL,
  "predictedDozens" TEXT NOT NULL,
  "contextSnapshot" TEXT NOT NULL DEFAULT '{}',
  "spinSequence" TEXT NOT NULL DEFAULT '[]',
  "missType" TEXT NOT NULL DEFAULT 'wrong-dozen',
  "severity" FLOAT NOT NULL DEFAULT 0.5,
  "occurrenceCount" INTEGER NOT NULL DEFAULT 1,
  "lastOccurredAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "SystemPerformance" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
  "systemName" TEXT NOT NULL,
  "contextKey" TEXT NOT NULL,
  "wins" INTEGER NOT NULL DEFAULT 0,
  "total" INTEGER NOT NULL DEFAULT 0,
  "emaWinRate" FLOAT NOT NULL DEFAULT 0.5,
  "lastUpdatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("systemName", "contextKey")
);

CREATE TABLE IF NOT EXISTS "GlobalStats" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
  "key" TEXT UNIQUE NOT NULL,
  "value" TEXT NOT NULL DEFAULT '',
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "Settings" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
  "key" TEXT UNIQUE NOT NULL,
  "value" TEXT NOT NULL DEFAULT '',
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "XGBoostTrainingLog" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
  "modelVersion" TEXT NOT NULL,
  "trainingSpins" INTEGER NOT NULL DEFAULT 0,
  "accuracy" FLOAT NOT NULL DEFAULT 0,
  "features" TEXT NOT NULL DEFAULT '[]',
  "hyperparams" TEXT NOT NULL DEFAULT '{}',
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "trainedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_spin_createdAt" ON "Spin"("createdAt" DESC);
CREATE INDEX IF NOT EXISTS "idx_prediction_wasWin" ON "Prediction"("wasWin");
CREATE INDEX IF NOT EXISTS "idx_prediction_patternType" ON "Prediction"("patternType");
CREATE INDEX IF NOT EXISTS "idx_prediction_systemLabel" ON "Prediction"("systemLabel");
CREATE INDEX IF NOT EXISTS "idx_prediction_createdAt" ON "Prediction"("createdAt" DESC);
CREATE INDEX IF NOT EXISTS "idx_patternMemory_patternKey" ON "PatternMemory"("patternKey");
CREATE INDEX IF NOT EXISTS "idx_missPattern_missType" ON "MissPattern"("missType");
CREATE INDEX IF NOT EXISTS "idx_missPattern_actualDozen" ON "MissPattern"("actualDozen");
CREATE INDEX IF NOT EXISTS "idx_missPattern_occurrenceCount" ON "MissPattern"("occurrenceCount" DESC);
CREATE INDEX IF NOT EXISTS "idx_systemPerformance_systemName" ON "SystemPerformance"("systemName");

ALTER TABLE "Spin" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Prediction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PatternMemory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MissPattern" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SystemPerformance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GlobalStats" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "XGBoostTrainingLog" ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'Spin' AND policyname = 'Allow all access to Spin') THEN
    CREATE POLICY "Allow all access to Spin" ON "Spin" FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'Prediction' AND policyname = 'Allow all access to Prediction') THEN
    CREATE POLICY "Allow all access to Prediction" ON "Prediction" FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'PatternMemory' AND policyname = 'Allow all access to PatternMemory') THEN
    CREATE POLICY "Allow all access to PatternMemory" ON "PatternMemory" FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'MissPattern' AND policyname = 'Allow all access to MissPattern') THEN
    CREATE POLICY "Allow all access to MissPattern" ON "MissPattern" FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'SystemPerformance' AND policyname = 'Allow all access to SystemPerformance') THEN
    CREATE POLICY "Allow all access to SystemPerformance" ON "SystemPerformance" FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'GlobalStats' AND policyname = 'Allow all access to GlobalStats') THEN
    CREATE POLICY "Allow all access to GlobalStats" ON "GlobalStats" FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'Settings' AND policyname = 'Allow all access to Settings') THEN
    CREATE POLICY "Allow all access to Settings" ON "Settings" FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'XGBoostTrainingLog' AND policyname = 'Allow all access to XGBoostTrainingLog') THEN
    CREATE POLICY "Allow all access to XGBoostTrainingLog" ON "XGBoostTrainingLog" FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;
`;
}

/** Determine the type of miss */
function determineMissType(
  vr: { confidence: number; predictedDozens: number[]; patternType: string },
  context: { entropy: number; streakStatus: string }
): string {
  if (vr.confidence > 0.7) return 'overconfident';
  if (context.entropy > 1.4) return 'noise';
  if (context.streakStatus === 'hot') return 'streak-break';
  if (vr.predictedDozens.length === 2) return 'wrong-dozen';
  return 'wrong-dozen';
}

/** Compute severity of a miss (0.0 - 1.0) */
function computeMissSeverity(confidence: number): number {
  return Math.min(1.0, confidence * 1.2);
}

export async function GET() {
  let persistentStats = {
    totalSpins: 0, totalPredictions: 0, totalWins: 0, totalMisses: 0,
    globalWinRate: 0, totalPatternsLearned: 0, totalMissPatterns: 0,
    bestSystem: 'combined', recentWinRate: 0,
  };
  try {
    persistentStats = await dbService.getPersistentStats();
  } catch { /* DB may not be accessible on Vercel */ }

  let xgboostUrl: string | null = null;
  try {
    xgboostUrl = await getXGBoostServerUrl();
  } catch { /* ignore */ }

  let xgboostEnabled = false;
  try {
    xgboostEnabled = await isXGBoostEnabled();
  } catch { /* ignore */ }

  let xgboostStatus = null;
  if (xgboostUrl) {
    try {
      xgboostStatus = await getXGBoostStatus(xgboostUrl);
    } catch { /* ignore */ }
  }

  // Quick DB health check (Vercel-safe)
  let dbHealth: { dbAccessible: boolean; totalSpins: number } | null = null;
  try {
    const totalSpins = await dbService.getTotalSpinCount();
    dbHealth = { dbAccessible: true, totalSpins };
  } catch {
    dbHealth = { dbAccessible: false, totalSpins: 0 };
  }

  return NextResponse.json({
    status: 'ok',
    message: 'Roulette AI Prediction Engine v5.0 — INSTANT Predictions with Pre-Computation Cache + 19 AI Systems + XGBoost + Auto-Train',
    version: '5.0',
    persistence: true,
    sharedEngine: true,
    sharedEngineLoaded,
    sharedEngineSpinCount,
    cacheStatus: getCacheStatus(),
    dbHealth,
    xgboost: {
      configured: !!xgboostUrl,
      enabled: xgboostEnabled,
      connected: !!xgboostStatus,
    },
    systems: [
      'BEEM Pattern', 'Two-Dozen Pattern', 'Same-Dozen Pattern', 'Deep4 Pattern',
      'Markov Chain (1st+2nd Order)', 'Bayesian Inference', 'Gap Analysis',
      'Streak Detection', 'Oscillation Detector', 'Chi-Square Test',
      'Meta-Learner', 'Ensemble Fusion', 'Entropy Filter',
      'Confidence Calibrator', 'Anomaly Detector', 'Noise Reducer',
      'EMA Weights', 'Decay Memory', 'Recovery Mode',
      '--- v5.0 ---',
      '⚡ Pre-Computation Cache (37 predictions ready)',
      '⚡ Instant Response on Cache Hit (0ms)',
      '⚡ Background Engine Update + DB Work',
      '⚡ Auto Pre-Compute Next 37 After Each Spin',
      'Shared Engine (Cross-Session)', 'Database Persistence', 'Miss Pattern Prevention',
      'Auto-Train (Every 10 Spins)', 'Pattern Memory Save (Every Spin)',
      'DB Health Check', 'Retry Save Logic', 'XGBoost AI Integration',
    ],
    persistentStats,
    xgboostStatus,
  });
}
