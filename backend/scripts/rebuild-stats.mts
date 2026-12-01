/**
 * Recompute dashboard read models (stats/stock, dailyStats) from balances,
 * movements and slips. Safe to run any time.
 *
 *   npx tsx --conditions=react-server backend/scripts/rebuild-stats.mts
 */
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
const { rebuildStats } = await import("../stats/rebuild");
const res = await rebuildStats();
console.log(`✔ Rebuilt stats from ${res.balances} balances and ${res.movements} movements (${res.days} days).`);
process.exit(0);
