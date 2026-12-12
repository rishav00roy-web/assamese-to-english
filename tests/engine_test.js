const E = require('../engine.js');
const phrases = require('./phrases.json').map(as => ({ as }));
const conv = require('./conv.json');
const all = [...conv, ...phrases];
(async () => {
  let fail = 0, checks = 0; const rows = [];
  for (const t of all) {
    const t0 = Date.now();
    try {
      const r = await E.translateChecked(t.as, {});
      const lat = Date.now() - t0;
      let kwOk = '';
      if (t.kw) { const e = r.en.toLowerCase(); kwOk = t.kw.some(k => e.includes(k)) ? 'KW✓' : 'KW✗'; }
      if (r.level === 'check') checks++;
      rows.push({ as: t.as, en: r.en, agree: r.agree === null ? null : +r.agree.toFixed(2), showAlt: r.showAlt, level: r.level, why: r.why.join(','), ms: lat, kwOk });
    } catch (e) { fail++; rows.push({ as: t.as, err: String(e) }); }
  }
  for (const r of rows) console.log(JSON.stringify(r));
  console.log(`\nTOTAL ${all.length}  FAIL ${fail}  FLAGGED_CHECK ${checks}`);
  require('fs').writeFileSync('round_result.json', JSON.stringify(rows, null, 1));
})();
