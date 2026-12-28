import test from 'node:test'; import assert from 'node:assert/strict'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
export const realCheck = v => test('Wackeln, Flackern, Licht und Rauschen zusammen, Kamera ' + v, () => {
  const out = execFileSync(process.execPath, [fileURLToPath(new URL('./real.mjs', import.meta.url)), v, '8', 'alles'], { encoding: 'utf8' }); console.log(out.trim());
  const [, ok, n] = out.match(/richtig (\d+)\/(\d+)/), [, t, T] = out.match(/gezogen (\d+)\/(\d+)/); assert.ok(ok / n >= 0.8, out); assert.equal(t, T, out);
});
