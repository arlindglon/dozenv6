import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

let lastStartAttempt = 0;
const START_COOLDOWN = 10000; // 10 seconds between start attempts

/**
 * Attempt to start the XGBoost Python service if it's not already running.
 * Returns true if the service is (or was already) running, false otherwise.
 */
export async function ensureXGBoostRunning(): Promise<boolean> {
  // Don't try to start too frequently
  const now = Date.now();
  if (now - lastStartAttempt < START_COOLDOWN) return false;
  lastStartAttempt = now;

  try {
    // Check if the service is already running
    const res = await fetch('http://localhost:3030/api/status', {
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok) return true;
  } catch {
    // Service not running, try to start it
  }

  try {
    // Start the Python service using the supervisor script
    const scriptPath = process.env.XGBOOST_SERVICE_PATH || 
      `${process.cwd()}/mini-services/xgboost-service/supervisor.sh`;
    
    execAsync(`nohup bash ${scriptPath} > /tmp/xgboost-supervisor.log 2>&1 &`, {
      timeout: 5000,
      cwd: `${process.cwd()}/mini-services/xgboost-service`,
    });

    // Wait for the service to start
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      try {
        const res = await fetch('http://localhost:3030/api/status', {
          signal: AbortSignal.timeout(2000),
        });
        if (res.ok) {
          console.log('[XGBoost] Service started successfully');
          return true;
        }
      } catch {
        // Still not ready
      }
    }
    
    console.log('[XGBoost] Failed to start service after 5 attempts');
    return false;
  } catch (error) {
    console.error('[XGBoost] Error starting service:', error);
    return false;
  }
}
