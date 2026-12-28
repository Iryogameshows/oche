// node test/lib/measure.mjs <ansicht> <seed> [jitter-px]
import { run, views } from './vision.js';
const [v, s, j] = process.argv.slice(2), q = run(views[v], +s, { turns: 8, jitter: +(j || 0) });
console.log(`${v} seed ${s}: ${q.right}/${q.n} median ${q.err[q.err.length >> 1].toFixed(1)} mm, >4mm: ${q.err.filter(e => e > 4).length}, gezogen ${q.takeout}/${q.turns}`);
if (process.env.V) console.log(q.wrong.map(w => '   ' + w).join('\n'));
