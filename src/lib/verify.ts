import type { Business } from './types';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Comprueba desde el navegador si la URL responde. Con `no-cors` no se puede leer
 * la respuesta, pero sí distinguir "respondió" de "no hubo conexión / DNS / timeout".
 */
async function probe(url: string): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: ctl.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

export async function verifyAll(
  items: Business[],
  isCurrent: () => boolean,
  onProgress: (done: number, total: number) => void,
): Promise<void> {
  const queue = items.filter((i) => i.url);
  const total = queue.length;
  let done = 0;
  onProgress(0, total);
  const worker = async () => {
    while (queue.length && isCurrent()) {
      const it = queue.shift()!;
      let ok = await probe(it.url);
      if (!ok && isCurrent()) {
        await sleep(2000);
        ok = await probe(it.url);
      }
      if (!isCurrent()) return;
      it.state = ok ? 'encontrada' : 'inaccesible';
      done++;
      onProgress(done, total);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}
