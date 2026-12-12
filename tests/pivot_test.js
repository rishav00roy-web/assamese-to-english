const E = require('../engine.js');
const phrases = require('./phrases.json').map(as => ({ as }));
const conv = require('./conv.json');
const all = [...conv, ...phrases];
const f = fetch;
(async () => {
  const rows = [];
  for (const t of all) {
    try {
      const en = await E.gtxOne(t.as, 'as', 'en', f);
      const hi = await E.gtxOne(t.as, 'as', 'hi', f);
      const hien = await E.gtxOne(hi, 'hi', 'en', f);
      const bn = await E.gtxOne(t.as, 'as', 'bn', f);
      const bnen = await E.gtxOne(bn, 'bn', 'en', f);
      rows.push({ as: t.as.slice(0, 40), en, hien, bnen, fHi: +E.wordF1(en, hien).toFixed(2), fBn: +E.wordF1(en, bnen).toFixed(2) });
    } catch (e) { rows.push({ as: t.as, err: String(e) }); }
  }
  for (const r of rows) console.log(JSON.stringify(r));
  require('fs').writeFileSync('pivot_result.json', JSON.stringify(rows, null, 1));
})();
