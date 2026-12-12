/* Assamese -> English engine with a built-in translation checker.
   Works in the browser (window.Engine) and in Node (module.exports) so it can be tested. */
(function (root) {
  'use strict';

  var GTX = 'https://translate.googleapis.com/translate_a/single';

  // ---------- text helpers ----------
  function normAs(s) {
    return String(s || '')
      .replace(/[‌‍়]/g, '')
      .replace(/র/g, 'ৰ') // Bengali ra -> Assamese ra
      .replace(/ৱ/g, 'ব') // Assamese wa -> ba
      .replace(/[০-৯]/g, function (d) { return String(d.charCodeAt(0) - 0x09e6); })
      .replace(/[\s.,;:!?'"`’‘“”()\[\]\-–—।|]/g, '')
      .toLowerCase();
  }

  function bigrams(s) {
    var out = {}, n = 0;
    for (var i = 0; i < s.length - 1; i++) { var g = s.substr(i, 2); out[g] = (out[g] || 0) + 1; n++; }
    return { map: out, n: n };
  }

  function dice(a, b) {
    a = normAs(a); b = normAs(b);
    if (!a || !b) return 0;
    if (a === b) return 1;
    var A = bigrams(a), B = bigrams(b);
    if (!A.n || !B.n) return 0;
    var inter = 0;
    for (var g in A.map) if (B.map[g]) inter += Math.min(A.map[g], B.map[g]);
    return (2 * inter) / (A.n + B.n);
  }

  var STOP = { a: 1, an: 1, the: 1, of: 1, in: 1, on: 1, at: 1, to: 1, is: 1, are: 1, was: 1, were: 1, and: 1, or: 1, for: 1, with: 1, by: 1, from: 1, it: 1, this: 1, that: 1 };
  function words(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(function (w) { return w && !STOP[w]; });
  }
  function wordF1(a, b) {
    var A = words(a), B = words(b);
    if (!A.length || !B.length) return 0;
    var cb = {}, inter = 0, i;
    for (i = 0; i < B.length; i++) cb[B[i]] = (cb[B[i]] || 0) + 1;
    for (i = 0; i < A.length; i++) if (cb[A[i]] > 0) { inter++; cb[A[i]]--; }
    var p = inter / A.length, r = inter / B.length;
    return p + r ? (2 * p * r) / (p + r) : 0;
  }

  // split long text so each request stays small
  function chunk(text, max) {
    max = max || 400;
    var parts = String(text).split(/(?<=[।.?!])\s+/), out = [], cur = '';
    parts.forEach(function (p) {
      if ((cur + ' ' + p).trim().length > max && cur) { out.push(cur.trim()); cur = p; }
      else cur = (cur + ' ' + p).trim();
    });
    if (cur) out.push(cur);
    return out.length ? out : [String(text)];
  }

  // ---------- engines ----------
  function withTimeout(fetchFn, url, ms) {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, ms || 9000) : null;
    return fetchFn(url, ctl ? { signal: ctl.signal } : undefined).then(function (r) {
      if (t) clearTimeout(t);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }, function (e) { if (t) clearTimeout(t); throw e; });
  }

  function gtxTry(text, sl, tl, fetchFn) {
    var url = GTX + '?client=gtx&sl=' + sl + '&tl=' + tl + '&dt=t&q=' + encodeURIComponent(text);
    return withTimeout(fetchFn, url).then(function (d) {
      if (!d || !d[0]) throw new Error('empty');
      var out = d[0].map(function (x) { return x[0] || ''; }).join('').trim();
      if (!out) throw new Error('empty');
      return out;
    });
  }
  // one blip on a phone connection should not cost her the sentence: retry twice
  function gtxOne(text, sl, tl, fetchFn) {
    var waits = [0, 500, 1200], i = 0;
    function go() {
      return gtxTry(text, sl, tl, fetchFn).catch(function (e) {
        if (++i >= waits.length) throw e;
        return new Promise(function (res) { setTimeout(res, waits[i]); }).then(go);
      });
    }
    return go();
  }
  function many(one, text, sl, tl, fetchFn) {
    return Promise.all(chunk(text).map(function (c) { return one(c, sl, tl, fetchFn); })).then(function (a) { return a.join(' '); });
  }

  // ---------- main entry ----------
  // The checker translates the same Assamese a second and third way (through Hindi and
  // through Bengali) and compares the English. Where the three disagree, the translation
  // is shaky and we ask her to double check. opts: { fetch, confidence }
  function pivot(text, mid, f) {
    return many(gtxOne, text, 'as', mid, f).then(function (m) { return many(gtxOne, m, mid, 'en', f); }).catch(function () { return null; });
  }

  function translateChecked(text, opts) {
    opts = opts || {};
    var f = opts.fetch || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);
    text = String(text || '').trim();
    if (!text) return Promise.reject(new Error('empty'));

    var direct = many(gtxOne, text, 'as', 'en', f);
    // start the checks at the same time as the main translation
    var viaHi = pivot(text, 'hi', f), viaBn = pivot(text, 'bn', f);

    return direct.then(function (en) {
      return Promise.all([viaHi, viaBn]).then(function (r) {
        var cands = [];
        if (r[0]) cands.push({ t: r[0], f: wordF1(en, r[0]) });
        if (r[1]) cands.push({ t: r[1], f: wordF1(en, r[1]) });
        var agree = cands.length ? Math.min.apply(null, cands.map(function (c) { return c.f; })) : null;
        var verdict = judge({ agree: agree, confidence: opts.confidence, en: en });
        var showAlt = null;
        if (verdict.level === 'check' && cands.length) {
          cands.sort(function (a, b) { return a.f - b.f; });
          if (cands[0].t.toLowerCase() !== en.toLowerCase()) showAlt = cands[0].t;
        }
        return { text: text, en: en, showAlt: showAlt, agree: agree, level: verdict.level, why: verdict.why };
      });
    });
  }

  // thresholds were tuned on tests/pivot_test.js
  var T = { agreeMin: 0.68, conf: 0.45 };

  function judge(m) {
    var why = [];
    if (!m.en || /^[\s\W]*$/.test(m.en)) return { level: 'check', why: ['empty'] };
    if (/[ঀ-৿]/.test(m.en)) why.push('untranslated');
    if (typeof m.confidence === 'number' && m.confidence > 0 && m.confidence < T.conf) why.push('lowconf');
    if (m.agree !== null && m.agree < T.agreeMin) why.push('disagree');
    if (m.agree === null && !why.length) return { level: 'unchecked', why: [] };
    return { level: why.length ? 'check' : 'ok', why: why };
  }

  // Chrome often writes Bengali-style letters for Assamese speech; put the Assamese ones back
  function cleanAs(s) {
    return String(s || '').replace(/\u09b0/g, '\u09f0').replace(/\s+/g, ' ').trim();
  }
  // her own word list: swap a known Assamese word for its English meaning before translating
  function applyGlossary(text, list) {
    var t = String(text || '');
    (list || []).slice().sort(function (a, b) { return b.a.length - a.a.length; }).forEach(function (g) {
      if (!g || !g.a || !g.e) return;
      var from = cleanAs(g.a), esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      t = t.replace(new RegExp(esc, 'g'), g.e);
    });
    return t;
  }

  var api = { cleanAs: cleanAs, applyGlossary: applyGlossary, translateChecked: translateChecked, dice: dice, wordF1: wordF1, normAs: normAs, chunk: chunk, judge: judge, T: T, gtxOne: gtxOne };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
