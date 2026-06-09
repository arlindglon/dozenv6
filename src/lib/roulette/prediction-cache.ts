// =============================================================================
// Pre-Computation Prediction Cache — INSTANT predictions
// =============================================================================
// HOW IT WORKS:
// 1. After each spin, we pre-compute predictions for ALL 37 possible next numbers
// 2. We serialize the engine ONCE, then create 37 clones from that snapshot
// 3. Each clone simulates one possible next number and records the PREDICTION
// 4. When the user adds a spin, we return the cached prediction + update engine
// 5. The engine update is fast (~5ms), the prediction computation is the slow part
// 6. After response, heavy DB work runs in background + next 37 pre-computed
//
// OPTIMIZED: Only cache the PREDICTION (expensive), compute stats from engine (fast)
// This keeps memory usage low even with hundreds of historical spins.
// =============================================================================

import { RouletteEngine } from './engine';
import { getDozen } from './types';

// =============================================================================
// Types — Store ONLY the prediction (the expensive computation result)
// =============================================================================

export interface PrecomputedResult {
  number: number;
  dozen: number;
  /** The prediction after this number — the EXPENSIVE part to compute */
  prediction: ReturnType<RouletteEngine['addSpin']>['prediction'] | null;
  /** Previous result (hit/miss) — also from addSpin */
  previousResult: ReturnType<RouletteEngine['addSpin']>['previousResult'] | null;
  /** Score after this spin */
  score: number;
  /** Total spins after this spin */
  totalSpins: number;
}

export interface PrecomputedCache {
  /** Pre-computed results for all 37 numbers */
  results: Map<number, PrecomputedResult>;
  /** When this cache was computed */
  computedAt: number;
  /** The engine spin count when cache was computed */
  engineSpinCount: number;
  /** Whether background computation is in progress */
  isComputing: boolean;
}

// =============================================================================
// Cache Singleton
// =============================================================================

let cache: PrecomputedCache | null = null;

/** Check if cache is valid for the given engine spin count */
export function isCacheValidForSpinCount(engineSpinCount: number): boolean {
  if (!cache) return false;
  if (cache.isComputing) return false;
  return cache.engineSpinCount === engineSpinCount;
}

/** Check if cache is valid for the given engine state */
export function isCacheValid(engine: RouletteEngine): boolean {
  return isCacheValidForSpinCount(engine.getStats().totalSpins);
}

/** Get precomputed result for a specific number, with validity check */
export function getCachedResultIfValid(number: number, engineSpinCount: number): PrecomputedResult | null {
  if (!cache || cache.isComputing) return null;
  if (cache.engineSpinCount !== engineSpinCount) return null;
  return cache.results.get(number) || null;
}

/** Get precomputed result for a specific number (no validity check) */
export function getPrecomputedResult(number: number): PrecomputedResult | null {
  if (!cache) return null;
  return cache.results.get(number) || null;
}

// =============================================================================
// OPTIMIZED Pre-compute — Only cache PREDICTIONS (lightweight)
// =============================================================================

/**
 * Pre-compute predictions for ALL 37 possible next numbers.
 * 
 * LIGHTWEIGHT APPROACH:
 * - Only store the prediction + previousResult + score (the expensive parts)
 * - Stats, history, spins etc. are computed from the real engine after update
 * - This keeps memory usage LOW even with hundreds of historical spins
 * - Engine update (~5ms) + cache lookup (0ms) = much faster than full prediction
 * 
 * Optimization: Serialize once → Deserialize 37 times (not 37× serialize)
 */
export function precomputeAllPredictions(engine: RouletteEngine): PrecomputedCache {
  const startTime = Date.now();
  const currentSpinCount = engine.getStats().totalSpins;
  const results = new Map<number, PrecomputedResult>();

  // Step 1: Serialize ONCE (this is the heavy part)
  const serialized = engine.serialize();

  // Step 2: Create 37 clones and simulate each number
  for (let num = 0; num <= 36; num++) {
    const dozen = getDozen(num);

    // Create a fresh engine from the snapshot
    const clone = new RouletteEngine();
    clone.deserialize(serialized);

    // Add this number to get the prediction
    const result = clone.addSpin(num);

    // Store ONLY the prediction (lightweight — the expensive part)
    results.set(num, {
      number: num,
      dozen,
      prediction: result.prediction,
      previousResult: result.previousResult,
      score: result.stats.score,
      totalSpins: result.stats.totalSpins,
    });
  }

  const elapsed = Date.now() - startTime;
  console.log(`[PrecomputeCache] ⚡ Computed 37 predictions in ${elapsed}ms (engine: ${currentSpinCount} spins)`);

  cache = {
    results,
    computedAt: Date.now(),
    engineSpinCount: currentSpinCount,
    isComputing: false,
  };

  return cache;
}

/**
 * Start background pre-computation (non-blocking).
 * Call this after the response is sent to the client.
 */
export function startBackgroundPrecomputation(engine: RouletteEngine): void {
  const currentSpinCount = engine.getStats().totalSpins;
  
  if (cache && cache.engineSpinCount === currentSpinCount) {
    return; // Cache already up to date
  }

  if (cache && cache.isComputing) {
    return; // Already computing
  }

  // Mark as computing
  if (!cache) {
    cache = {
      results: new Map(),
      computedAt: 0,
      engineSpinCount: -1,
      isComputing: true,
    };
  } else {
    cache.isComputing = true;
  }

  // Use setImmediate to run in next tick (non-blocking)
  setImmediate(() => {
    try {
      precomputeAllPredictions(engine);
    } catch (error) {
      console.error('[PrecomputeCache] Background computation failed:', error);
      if (cache) cache.isComputing = false;
    }
  });
}

/** Get cache status for debugging */
export function getCacheStatus(): {
  exists: boolean;
  isComputing: boolean;
  engineSpinCount: number;
  computedAt: number;
  age: number;
} {
  if (!cache) {
    return { exists: false, isComputing: false, engineSpinCount: -1, computedAt: 0, age: -1 };
  }
  return {
    exists: true,
    isComputing: cache.isComputing,
    engineSpinCount: cache.engineSpinCount,
    computedAt: cache.computedAt,
    age: Date.now() - cache.computedAt,
  };
}

/** Invalidate the cache (call when engine state changes externally) */
export function invalidateCache(): void {
  cache = null;
}
