---
Task ID: 1
Agent: Main Agent
Task: Fix "Reload History from Database" Internal Server Error on Vercel + Apply Supabase schema

Work Log:
- Analyzed root cause: Supabase tables don't exist in new database + getPersistentStats() calls not wrapped in .catch() in success paths
- Updated .env with new Supabase credentials (URL + service role key)
- Fixed loadHistory success path: added .catch() fallback to getPersistentStats() call
- Fixed ALL 6 instances of getPersistentStats() across route.ts to use .catch() with default values
- Fixed outer catch block to include error details (errorMessage) and hint for Vercel users
- Made Prisma db import lazy (getDb() function) to prevent Vercel crashes from SQLite import
- Added setupDatabase API action for checking/creating Supabase tables
- Added getSupabaseSchemaSQL() function for auto-setup when DATABASE_URL_SUPABASE is provided
- Made Supabase service more resilient: getRecentSpins() returns [] on missing tables, getTotalSpinCount() returns 0 on missing tables
- Improved loadHistory error messages to detect missing tables and suggest "Setup Database"
- Added "Setup Database Tables" button in frontend UI (appears after loadHistory fails with table-related error)
- Added setupDbResult state and setupDatabase callback in page.tsx
- Verified loadHistory API works correctly locally (200 spins reloaded successfully)
- Verified addSpin with cache works correctly (cache hit confirmed)
- Lint passes with no errors

Stage Summary:
- Root cause: Missing Supabase tables + unprotected getPersistentStats() calls causing "Internal server error"
- All getPersistentStats() calls now have .catch() fallback (6 instances)
- Prisma import is now lazy to prevent Vercel crash
- Supabase service gracefully handles missing tables
- New setupDatabase action added for table creation
- Frontend has "Setup Database Tables" button for easy recovery
- User needs to apply supabase-schema.sql to new Supabase database for Vercel deployment
