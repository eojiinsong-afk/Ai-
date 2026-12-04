import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'; // 헷갈리는 i l o u 제외

let lastTime = 0;
let counter = 0;

/**
 * 고유 번호: 앞 10자리는 만든 시각, 뒤 12자리는 무작위.
 * 만든 순서대로 정렬되며, 같은 밀리초에 여러 개를 만들어도 순서가 유지된다.
 */
export function newId(prefix: 'b' | 'p'): string {
  let now = Date.now();
  if (now <= lastTime) {
    counter++;
    if (counter > 31) {
      // 같은 순간에 32개를 넘으면 시각을 1ms 앞당겨 순서를 지킨다
      lastTime++;
      counter = 0;
    }
    now = lastTime;
  } else {
    lastTime = now;
    counter = 0;
  }
  let time = '';
  let t = now;
  for (let i = 0; i < 9; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const seq = ALPHABET[counter]!;
  const rand = [...randomBytes(12)].map((b) => ALPHABET[b % 32]).join('');
  return `${prefix}_${time}${seq}${rand}`;
}
