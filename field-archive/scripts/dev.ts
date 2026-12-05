/**
 * npm run dev — 화면을 고치면서 볼 때: 서버(4310)와 화면 개발 서버(5173)를 함께 켠다.
 * 브라우저에서 http://127.0.0.1:5173 을 연다. 평소에는 npm start 하나면 된다.
 */
import { spawn } from 'node:child_process';

const procs = [
  spawn('npx', ['tsx', 'watch', '--clear-screen=false', 'src/server/index.ts'], { stdio: 'inherit', env: { ...process.env, NO_OPEN: '1' } }),
  spawn('npx', ['vite'], { stdio: 'inherit' }),
];
const stop = () => {
  for (const p of procs) p.kill('SIGINT');
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', () => stop());
