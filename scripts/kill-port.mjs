#!/usr/bin/env node
import { execSync } from 'node:child_process';

const port = process.argv[2] || '3001';

try {
  if (process.platform === 'win32') {
    // Windows: Use netstat + taskkill
    try {
      const output = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf-8', shell: true });
      if (output.trim()) {
        const lines = output.trim().split('\n');
        for (const line of lines) {
          const parts = line.trim().split(/\s+/);
          const pid = parts[parts.length - 1];
          if (pid && !isNaN(pid) && pid !== 'PID') {
            try {
              execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore' });
              console.log(`✓ Killed process on port ${port} (PID: ${pid})`);
            } catch {
              // Process already dead
            }
          }
        }
      } else {
        console.log(`✓ Port ${port} is free`);
      }
    } catch (e) {
      // netstat found nothing (port is free)
      console.log(`✓ Port ${port} is free`);
    }
  } else {
    // macOS / Linux: Use lsof + kill
    try {
      const output = execSync(`lsof -ti:${port}`, { encoding: 'utf-8' }).trim();
      if (output) {
        const pids = output.split('\n').filter(pid => pid.length > 0);
        for (const pid of pids) {
          try {
            execSync(`kill -9 ${pid}`, { stdio: 'ignore' });
            console.log(`✓ Killed process on port ${port} (PID: ${pid})`);
          } catch {
            // Process already dead
          }
        }
      } else {
        console.log(`✓ Port ${port} is free`);
      }
    } catch {
      console.log(`✓ Port ${port} is free`);
    }
  }
} catch (error) {
  console.error(`Error checking port ${port}:`, error.message);
  process.exit(1);
}
