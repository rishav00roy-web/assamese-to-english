const E = require('../engine.js');
const conv = require('./conv.json').map(c => c.as);
const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
const dropWord = t => { const w = t.split(' '); if (w.length < 3) return t; w.splice(Math.floor(rnd() * w.length), 1); return w.join(' '); };
const garble = t => t.split('').map(ch => (/[ক-হ]/.test(ch) && rnd() < 0.18) ? String.fromCharCode(0x0995 + Math.floor(rnd() * 37)) : ch).join('');
const cases = [];
conv.forEach(t => { cases.push(['drop-word', dropWord(t)]); cases.push(['garbled', garble(t)]); });
cases.push(['english-input', 'Where is the nearest hospital']);
cases.push(['hindi-input', 'मुझे पानी चाहिए']);
cases.push(['bengali-input', 'আমি বাজারে যাচ্ছি']);
cases.push(['digits', '১২৩৪৫']);
cases.push(['punct-only', '...?!']);
cases.push(['emoji', 'আজি বতৰ ভাল 😀']);
cases.push(['long', Array(25).fill('আজি বতৰ বৰ ভাল আৰু মই বজাৰলৈ গৈছিলোঁ।').join(' ')]);
(async () => {
  let crash = 0, flagged = 0, n = 0; const byKind = {};
  for (const [kind, text] of cases) {
    try {
      const r = await E.translateChecked(text, {});
      n++; byKind[kind] = byKind[kind] || { n: 0, flag: 0 }; byKind[kind].n++;
      if (r.level === 'check') { byKind[kind].flag++; flagged++; }
      if (!['drop-word', 'garbled'].includes(kind)) console.log(kind.padEnd(14), r.level.padEnd(9), JSON.stringify(text.slice(0, 30)), '->', JSON.stringify(r.en.slice(0, 60)));
    } catch (e) { crash++; console.log(kind.padEnd(14), 'ERROR(handled by UI):', String(e).slice(0, 60)); }
  }
  console.log('\nby kind:', JSON.stringify(byKind));
  console.log(`cases ${cases.length}, translated ${n}, errors ${crash}, flagged ${flagged}`);
})();
