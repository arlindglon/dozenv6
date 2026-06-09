-- =============================================================================
-- Supabase SQL Schema — Roulette AI Prediction Engine
-- =============================================================================
-- Run this SQL in the Supabase SQL Editor to create all required tables.
-- This replaces the Prisma/SQLite schema for Vercel deployment.
-- =============================================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Spins table
CREATE TABLE IF NOT EXISTS "Spin" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
  "number" INTEGER NOT NULL,
  "dozen" INTEGER NOT NULL,
  "sessionId" TEXT NOT NULL DEFAULT 'default',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Predictions table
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

-- Pattern Memory table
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

-- Miss Pattern table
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

-- System Performance table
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

-- Global Stats table
CREATE TABLE IF NOT EXISTS "GlobalStats" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
  "key" TEXT UNIQUE NOT NULL,
  "value" TEXT NOT NULL DEFAULT '',
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Settings table
CREATE TABLE IF NOT EXISTS "Settings" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
  "key" TEXT UNIQUE NOT NULL,
  "value" TEXT NOT NULL DEFAULT '',
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- XGBoost Training Log table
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

-- =============================================================================
-- Indexes for performance
-- =============================================================================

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

-- =============================================================================
-- RLS Policies (Row Level Security) — Allow service role full access
-- =============================================================================

-- Disable RLS for simplicity (service role key bypasses RLS anyway)
-- If you want RLS, enable it and add policies for anon key access

ALTER TABLE "Spin" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Prediction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PatternMemory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MissPattern" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SystemPerformance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GlobalStats" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "XGBoostTrainingLog" ENABLE ROW LEVEL SECURITY;

-- Allow service role full access (this is the default, but let's be explicit)
-- These policies allow both anon and service_role keys
CREATE POLICY "Allow all access to Spin" ON "Spin" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all access to Prediction" ON "Prediction" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all access to PatternMemory" ON "PatternMemory" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all access to MissPattern" ON "MissPattern" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all access to SystemPerformance" ON "SystemPerformance" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all access to GlobalStats" ON "GlobalStats" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all access to Settings" ON "Settings" FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow all access to XGBoostTrainingLog" ON "XGBoostTrainingLog" FOR ALL USING (true) WITH CHECK (true);

-- Allow select for anon users (read-only access)
-- CREATE POLICY "Allow read access to Spin" ON "Spin" FOR SELECT USING (true);
