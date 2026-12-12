(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var els = {
    mic: $('mic'), micBig: $('micBig'), micSmall: $('micSmall'), hint: $('hint'), msg: $('msg'),
    heardCard: $('heardCard'), heard: $('heard'), engCard: $('engCard'), english: $('english'),
    badge: $('badge'), alt: $('alt'), altText: $('altText'), again: $('againBtn'), clear: $('clearBtn'),
    voice: $('voiceBtn'), voiceTxt: $('voiceTxt'), typed: $('typed'), typedBtn: $('typedBtn'),
    typeBox: $('typeBox'), fixBtn: $('fixBtn'), glList: $('glList'), glA: $('glA'), glE: $('glE'), glAdd: $('glAdd'),
    typeBox: $('typeBox'), stage: $('stage'), histList: $('histList'), histClear: $('histClear'), histBox: $('histBox'), wave: $('wave')
  };

  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var state = 'idle'; // idle | listening | translating
  var rec = null, finalText = '', interimText = '', finalConf, errKind = '', safety = null;
  var lastEnglish = '';
  var voiceOn = load('voiceOn', true);

  // ---------- storage ----------
  function load(k, d) { try { var v = localStorage.getItem('as2en.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem('as2en.' + k, JSON.stringify(v)); } catch (e) {} }

  // ---------- messages (Assamese + English) ----------
  var MSG = {
    denied: ['মাইক্ৰফোনৰ অনুমতি দিয়ক', 'The microphone is blocked. Please allow Microphone for this app in the phone settings, then try again.'],
    nospeech: ['কোনো শব্দ শুনা নগ\'ল', 'I did not hear anything. Please hold the phone closer and try again.'],
    network: ['ইণ্টাৰনেট নাই', 'No internet. Please connect to the internet and try again.'],
    mic: ['মাইক্ৰফোন কাম কৰা নাই', 'The microphone is not working. Please check it and try again.'],
    lang: ['এই ফোনত অসমীয়া কথা বুজি নাপায়', 'Assamese voice is not available on this phone. You can type instead.'],
    unsupported: ['Chrome ব্যৱহাৰ কৰক', 'Voice does not work in this browser. Please open this page in Chrome. You can type instead.'],
    translate: ['অনুবাদ কৰিব পৰা নগ\'ল', 'Could not translate. Please check the internet and try again.']
  };
  var lastText = '', lastConf;
  function showMsg(key) {
    var m = MSG[key];
    els.msg.textContent = '';
    var b = document.createElement('b'); b.textContent = m[0];
    els.msg.appendChild(b); els.msg.appendChild(document.createTextNode(m[1]));
    if ((key === 'translate' || key === 'network') && lastText) {
      var rb = document.createElement('button');
      rb.type = 'button'; rb.id = 'retryBtn'; rb.className = 'btn primary'; rb.style.marginTop = '10px'; rb.style.width = '100%';
      rb.textContent = 'আকৌ চেষ্টা কৰক · Try again';
      rb.addEventListener('click', function () { process(lastText, lastConf); });
      els.msg.appendChild(rb);
    }
    els.msg.classList.add('show');
  }
  function hideMsg() { els.msg.classList.remove('show'); }

  // ---------- UI state ----------
  function setState(s) {
    state = s;
    els.mic.classList.toggle('listening', s === 'listening');
    els.mic.classList.toggle('busy', s === 'translating');
    els.mic.disabled = false;
    if (s === 'idle') {
      var has = !!lastEnglish;
      els.micBig.textContent = has ? 'আকৌ কওক' : 'কওক';
      els.micSmall.textContent = has ? 'Speak again' : 'Tap and speak';
      els.mic.setAttribute('aria-label', 'Speak Assamese');
    } else if (s === 'listening') {
      els.micBig.textContent = 'শুনি আছোঁ';
      els.micSmall.textContent = 'Tap when you finish';
      els.mic.setAttribute('aria-label', 'Listening. Tap to finish.');
    } else {
      els.micBig.textContent = 'অনুবাদ হৈ আছে';
      els.micSmall.textContent = 'Translating…';
      els.mic.disabled = true;
    }
    els.again.disabled = !lastEnglish || s === 'translating';
    els.clear.disabled = !lastEnglish && !els.heard.textContent;
  }

  function showHeard(t, live) {
    els.heardCard.hidden = !t;
    els.heard.textContent = t || '';
    els.heard.classList.toggle('live', !!live);
    if (t) els.hint.hidden = true;
  }

  function icon(d) {
    var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '22'); s.setAttribute('height', '22'); s.setAttribute('aria-hidden', 'true');
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '3'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    p.setAttribute('d', d); s.appendChild(p); return s;
  }

  function showResult(r) {
    lastEnglish = r.en;
    els.engCard.hidden = false;
    els.english.textContent = r.en;
    els.english.classList.remove('placeholder');
    els.badge.textContent = '';
    var b = document.createElement('span');
    if (r.level === 'unchecked') { b = null; }
    else if (r.level === 'ok') { b.className = 'badge ok'; b.appendChild(icon('M5 12.5l4.5 4.5L19 7.5')); b.appendChild(document.createTextNode('ঠিকেই আছে · Looks right')); }
    else { b.className = 'badge check'; b.appendChild(icon('M12 4v10M12 18.5v.5')); b.appendChild(document.createTextNode('ভালদৰে চাওক · Please double check')); }
    if (b) els.badge.appendChild(b);
    if (r.showAlt) { els.alt.hidden = false; els.altText.textContent = r.showAlt; } else { els.alt.hidden = true; els.altText.textContent = ''; }
    els.clear.disabled = false;
    // if the answer would sit under the bottom bar, scroll it to the top of the screen
    requestAnimationFrame(function () {
      try {
        var e = els.engCard.getBoundingClientRect(), m = els.mic.getBoundingClientRect();
        if (e.bottom > m.top - 8) els.engCard.scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch (err) {}
    });
  }

  function resetView() {
    lastEnglish = ''; finalText = ''; interimText = '';
    showHeard('', false);
    els.engCard.hidden = true; els.english.textContent = ''; els.badge.textContent = ''; els.alt.hidden = true;
    els.hint.hidden = false; hideMsg(); els.stage.classList.remove('compact');
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    setState('idle');
  }

  // ---------- speech out ----------
  function pickVoice() {
    if (!('speechSynthesis' in window)) return null;
    var vs = speechSynthesis.getVoices() || [], i;
    var prefs = ['en-IN', 'en_IN', 'en-GB', 'en-US', 'en'];
    for (var p = 0; p < prefs.length; p++) for (i = 0; i < vs.length; i++) if ((vs[i].lang || '').replace('_', '-').indexOf(prefs[p]) === 0) return vs[i];
    return null;
  }
  function speak(text) {
    if (!('speechSynthesis' in window) || !text) return;
    try {
      speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      var v = pickVoice(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-IN';
      u.rate = 0.9;
      speechSynthesis.speak(u);
    } catch (e) {}
  }
  function renderVoice() {
    els.voice.setAttribute('aria-pressed', voiceOn ? 'true' : 'false');
    els.voice.setAttribute('aria-label', 'Read English aloud: ' + (voiceOn ? 'on' : 'off'));
    els.voiceTxt.textContent = voiceOn ? 'Voice on' : 'Voice off';
    els.wave.style.display = voiceOn ? '' : 'none';
  }

  // ---------- translate ----------
  function process(text, conf) {
    text = window.Engine.cleanAs(text);
    if (!text) return;
    lastText = text; lastConf = conf;
    hideMsg();
    showHeard(text, false);
    // never leave the previous English on screen next to a new sentence
    lastEnglish = '';
    els.engCard.hidden = true; els.english.textContent = ''; els.badge.textContent = ''; els.alt.hidden = true; els.altText.textContent = '';
    els.stage.classList.add('compact');
    setState('translating');
    if (!navigator.onLine) { showMsg('network'); setState('idle'); return; }
    window.Engine.translateChecked(window.Engine.applyGlossary(text, load('gloss', [])), { confidence: conf }).then(function (r) {
      showResult(r);
      setState('idle');
      r.text = text; remember(r);
      if (voiceOn) speak(r.en);
    }).catch(function () {
      showMsg(navigator.onLine ? 'translate' : 'network');
      setState('idle');
    });
  }

  // ---------- her word list ----------
  function renderGloss() {
    var g = load('gloss', []);
    els.glList.textContent = '';
    g.forEach(function (x, i) {
      var li = document.createElement('li');
      var s = document.createElement('span'); s.textContent = x.a + '  \u2192  ' + x.e;
      var d = document.createElement('button'); d.type = 'button'; d.textContent = '\u09ae\u099a\u0995 \u00b7 Delete';
      d.addEventListener('click', function () { var l = load('gloss', []); l.splice(i, 1); save('gloss', l); renderGloss(); });
      li.appendChild(s); li.appendChild(d); els.glList.appendChild(li);
    });
  }
  els.glAdd.addEventListener('click', function () {
    var a = els.glA.value.trim(), e = els.glE.value.trim();
    if (!a || !e) return;
    var l = load('gloss', []); l.push({ a: window.Engine.cleanAs(a), e: e }); save('gloss', l);
    els.glA.value = ''; els.glE.value = ''; renderGloss();
  });
  // fix a wrongly heard word: put the text in the box to edit, then translate again
  els.fixBtn.addEventListener('click', function () {
    els.typed.value = lastText; els.typeBox.open = true;
    try { els.typeBox.scrollIntoView({ block: 'center' }); els.typed.focus(); } catch (e) {}
  });

  // ---------- history ----------
  function remember(r) {
    var h = load('hist', []);
    h.unshift({ a: r.text, e: r.en, t: Date.now() });
    save('hist', h.slice(0, 20));
    renderHist();
  }
  function renderHist() {
    var h = load('hist', []);
    els.histList.textContent = '';
    h.forEach(function (x) {
      var li = document.createElement('li');
      var a = document.createElement('div'); a.className = 'a'; a.textContent = x.a;
      var e = document.createElement('div'); e.className = 'e'; e.textContent = x.e;
      var bt = document.createElement('button'); bt.type = 'button'; bt.textContent = 'শুনক · Listen';
      bt.addEventListener('click', function () { speak(x.e); });
      li.appendChild(a); li.appendChild(e); li.appendChild(bt);
      els.histList.appendChild(li);
    });
    els.histClear.hidden = !h.length;
  }

  // ---------- listening ----------
  function startListening() {
    if (state === 'translating') return;
    if (state === 'listening') { try { rec.stop(); } catch (e) {} return; }
    hideMsg();
    if (!SR) { showMsg('unsupported'); els.typeBox.open = true; return; }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    finalText = ''; interimText = ''; finalConf = undefined; errKind = '';
    rec = new SR();
    rec.lang = 'as-IN';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onresult = function (e) {
      var f = '', it = '';
      for (var k = 0; k < e.results.length; k++) {
        var r = e.results[k];
        if (r.isFinal) { f += r[0].transcript; finalConf = r[0].confidence; } else it += r[0].transcript;
      }
      finalText = f; interimText = it;
      showHeard((f + ' ' + it).trim(), !f);
    };
    rec.onerror = function (e) { errKind = e.error || 'error'; };
    rec.onend = function () {
      clearTimeout(safety);
      var t = (finalText || interimText || '').trim();
      if (errKind === 'not-allowed' || errKind === 'service-not-allowed') { showMsg('denied'); showHeard('', false); setState('idle'); return; }
      if (errKind === 'language-not-supported') { showMsg('lang'); els.typeBox.open = true; setState('idle'); return; }
      if (errKind === 'audio-capture') { showMsg('mic'); setState('idle'); return; }
      if (errKind === 'network' && !t) { showMsg('network'); setState('idle'); return; }
      if (!t) { if (errKind !== 'aborted') showMsg('nospeech'); showHeard('', false); setState('idle'); return; }
      process(t, finalConf);
    };
    try {
      rec.start();
      setState('listening');
      safety = setTimeout(function () { try { rec.stop(); } catch (e) {} }, 25000);
    } catch (e) { setState('idle'); showMsg('mic'); }
  }

  // ---------- events ----------
  els.mic.addEventListener('click', startListening);
  els.again.addEventListener('click', function () { speak(lastEnglish); });
  els.clear.addEventListener('click', resetView);
  els.voice.addEventListener('click', function () {
    voiceOn = !voiceOn; save('voiceOn', voiceOn); renderVoice();
    if (!voiceOn && 'speechSynthesis' in window) speechSynthesis.cancel();
  });
  els.typedBtn.addEventListener('click', function () {
    var t = els.typed.value.trim();
    if (t) process(t);
  });
  els.histClear.addEventListener('click', function () { save('hist', []); renderHist(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { try { if (rec && state === 'listening') rec.abort(); } catch (e) {} if ('speechSynthesis' in window) speechSynthesis.cancel(); }
  });
  window.addEventListener('offline', function () { showMsg('network'); });
  window.addEventListener('online', hideMsg);
  if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = function () {};

  renderVoice(); renderHist(); renderGloss(); setState('idle');
  if (!SR) { els.mic.setAttribute('title', 'Voice is not supported in this browser'); }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }
})();
