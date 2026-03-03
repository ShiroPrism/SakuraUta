#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { exec } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 首先编译 TypeScript
console.log('Compiling TypeScript...');
exec('npx tsc', { cwd: __dirname }, (error) => {
  if (error) {
    console.error('TypeScript compilation failed:', error);
    process.exit(1);
  }

  console.log('TypeScript compiled successfully!');
  
  // 启动 Vite 开发服务器
  console.log('Starting Vite dev server...');
  const viteProcess = spawn('npm', ['run', 'dev:vite'], {
    cwd: __dirname,
    stdio: 'inherit',
    shell: true
  });

  // 延迟启动 Electron，等待 Vite 启动
  setTimeout(() => {
    console.log('Starting Electron...');
    const electronProcess = spawn('electron', ['.'], {
      cwd: __dirname,
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_ENV: 'development'
      }
    });

    electronProcess.on('exit', (code) => {
      viteProcess.kill();
      process.exit(code ?? 0);
    });

    process.on('SIGINT', () => {
      electronProcess.kill();
      viteProcess.kill();
      process.exit(0);
    });
  }, 2000);
});

