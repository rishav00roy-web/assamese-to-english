(function () {
  'use strict';
  var VERSION = 'v8';
  var $ = function (id) { return document.getElementById(id); };
  var els = {
    mic: $('mic'), micBig: $('micBig'), micSmall: $('micSmall'), hint: $('hint'), msg: $('msg'),
    heardCard: $('heardCard'), heard: $('heard'), engCard: $('engCard'), english: $('english'),
    badge: $('badge'), alt: $('alt'), altText: $('altText'), again: $('againBtn'), clear: $('clearBtn'),
    voice: $('voiceBtn'), voiceTxt: $('voiceTxt'), typed: $('typed'), typedBtn: $('typedBtn'),
    typeBox: $('typeBox'), fixBtn: $('fixBtn'), glList: $('glList'), glA: $('glA'), glE: $('glE'), glAdd: $('glAdd'),
    stage: $('stage'), histList: $('histList'), histClear: $('histClear'), wave: $('wave'),
    stop: $('stopBtn'), stopSmall: $('stopSmall'), install: $('installBtn'),
    permCard: $('permCard'), permBtn: $('permBtn'), permHelp: $('permHelp')
  };

  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var state = 'idle'; // idle | listening | hearing (Bhashini) | translating
  var rec = null, finalText = '', interimText = '', finalConf, errKind = '', safety = null;
  var lastEnglish = '';
  var voiceOn = load('voiceOn', true);

  // ---------- storage ----------
  function load(k, d) { try { var v = localStorage.getItem('as2en.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem('as2en.' + k, JSON.stringify(v)); } catch (e) {} }

  // ---------- messages (Assamese + English) ----------
  var MSG = {
    denied: ['মাইক্ৰফোনৰ অনুমতি দিয়ক', 'The microphone is blocked. Use the yellow box above to allow it, then try again.'],
    nospeech: ['কোনো শব্দ শুনা নগ\'ল', 'I did not hear anything. Please hold the phone closer and try again.'],
    network: ['ইণ্টাৰনেট নাই', 'No internet. Please connect to the internet and try again.'],
    mic: ['মাইক্ৰফোন কাম কৰা নাই', 'The microphone is not working. Please check it and try again.'],
    lang: ['এই ফোনত অসমীয়া কথা বুজি নাপায়', 'Assamese voice is not available on this phone. You can type instead.'],
    unsupported: ['Chrome ব্যৱহাৰ কৰক', 'Voice does not work in this browser. Please open this page in Chrome. You can type instead.'],
    translate: ['অনুবাদ কৰিব পৰা নগ\'ল', 'Could not translate. Please check the internet and try again.'],
    asr: ['কথাখিনি বুজিব পৰা নগ\'ল', 'Could not understand the recording. Please try again, or type instead.'],
    install: ['ফোনত এপ ৰাখক', 'In Chrome, tap the ⋮ menu at the top right, then "Install app" or "Add to Home screen".']
  };
  var lastText = '', lastConf, lastAudio = null, audioFailed = false;
  function showMsg(key) {
    var m = MSG[key];
    if (key === 'denied') showPerm('denied');
    els.msg.textContent = '';
    var b = document.createElement('b'); b.textContent = m[0];
    els.msg.appendChild(b); els.msg.appendChild(document.createTextNode(m[1]));
    var retry = null;
    if (audioFailed && lastAudio && (key === 'asr' || key === 'network')) retry = function () { sendAudio(lastAudio); };
    else if ((key === 'translate' || key === 'network') && lastText) retry = function () { process(lastText, lastConf); };
    if (retry) {
      var rb = document.createElement('button');
      rb.type = 'button'; rb.id = 'retryBtn'; rb.className = 'btn primary retry';
      rb.textContent = 'আকৌ চেষ্টা কৰক · Try again';
      rb.addEventListener('click', retry);
      els.msg.appendChild(rb);
    }
    els.msg.classList.add('show');
  }
  function hideMsg() { els.msg.classList.remove('show'); }

  // ---------- UI state ----------
  // green Start button and red Stop button: never the same button, so a double tap cannot undo itself
  var tick = null, startedAt = 0;
  var MAX_SEC = 30;
  function setState(s) {
    state = s;
    clearInterval(tick);
    els.mic.classList.toggle('busy', s === 'translating' || s === 'hearing');
    els.mic.disabled = false;
    els.mic.hidden = s === 'listening';
    els.stop.hidden = s !== 'listening';
    if (s === 'idle') {
      var has = !!lastEnglish;
      els.micBig.textContent = has ? 'আকৌ কওক' : 'কথা কওক';
      els.micSmall.textContent = has ? 'Talk again' : 'Start talking';
      els.mic.setAttribute('aria-label', 'Start talking in Assamese');
    } else if (s === 'listening') {
      startedAt = Date.now();
      var upd = function () {
        var sec = Math.floor((Date.now() - startedAt) / 1000);
        els.stopSmall.textContent = 'Stop · 0:' + (sec < 10 ? '0' : '') + Math.min(sec, 99);
      };
      upd(); tick = setInterval(upd, 500);
      try { els.stop.focus({ preventScroll: true }); } catch (e) {}
    } else if (s === 'hearing') {
      els.micBig.textContent = 'বুজি আছোঁ';
      els.micSmall.textContent = 'Reading your words…';
      els.mic.disabled = true;
    } else {
      els.micBig.textContent = 'অনুবাদ হৈ আছে';
      els.micSmall.textContent = 'Translating…';
      els.mic.disabled = true;
    }
    els.again.disabled = !lastEnglish || s === 'translating' || s === 'hearing';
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
    els.badge.textContent = '';
    var b = document.createElement('span');
    if (r.level === 'unchecked') { b = null; }
    else if (r.level === 'ok') { b.className = 'badge ok'; b.appendChild(icon('M5 12.5l4.5 4.5L19 7.5')); b.appendChild(document.createTextNode('ঠিকেই আছে · Looks right')); }
    else { b.className = 'badge check'; b.appendChild(icon('M12 4v10M12 18.5v.5')); b.appendChild(document.createTextNode('ভালদৰে চাওক · Please double check')); }
    if (b) els.badge.appendChild(b);
    if (r.showAlt) { els.alt.hidden = false; els.altText.textContent = r.showAlt; } else { els.alt.hidden = true; els.altText.textContent = ''; }
    els.clear.disabled = false;
    // bring "You said" and the English to the top of the scrolling area
    requestAnimationFrame(function () {
      try { els.heardCard.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (err) {}
    });
  }

  function resetView() {
    lastEnglish = ''; finalText = ''; interimText = '';
    showHeard('', false);
    els.engCard.hidden = true; els.english.textContent = ''; els.badge.textContent = ''; els.alt.hidden = true;
    els.hint.hidden = false; hideMsg(); els.stage.classList.remove('compact');
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    cancelRecording();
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
    lastText = text; lastConf = conf; audioFailed = false;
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
      els.hint.classList.add('seen');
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

  // ---------- listening through Bhashini ----------
  // Record her voice, turn it into 16 kHz mono WAV, and let api/asr.js send it to Bhashini.
  // Chrome's own Assamese recognizer below stays as the fallback.
  var useServer = false, serverReady = Promise.resolve(), recPending = false, recorder = null, recStream = null, recChunks = [], recSafety = null, recCancelled = false;
  var canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder &&
    (window.AudioContext || window.webkitAudioContext) && (window.OfflineAudioContext || window.webkitOfflineAudioContext));

  function checkServer() {
    if (!canRecord || !window.fetch) return;
    serverReady = fetch('api/asr', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (d) { useServer = !!(d && d.configured); }, function () { useServer = false; });
  }

  function stopStream() {
    if (recStream) { try { recStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} }
    recStream = null;
  }
  function stopRecording() { clearTimeout(recSafety); try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (e) {} }
  function cancelRecording() { if (recPending) { recCancelled = true; return; } if (recorder && recorder.state !== 'inactive') { recCancelled = true; stopRecording(); } }

  function startRecording() {
    hideMsg();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    setState('listening');
    recPending = true; recCancelled = false; recorder = null;
    navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .then(function (s) {
        recPending = false;
        micWorked();
        recStream = s; recChunks = [];
        if (recCancelled) { recCancelled = false; stopStream(); setState('idle'); return; } // Stop pressed before the mic was ready
        try { recorder = new MediaRecorder(s); } catch (e) { stopStream(); useServer = false; setState('idle'); startListening(); return; }
        recorder.ondataavailable = function (e) { if (e.data && e.data.size) recChunks.push(e.data); };
        recorder.onstop = function () {
          clearTimeout(recSafety);
          stopStream();
          if (recCancelled) { recCancelled = false; setState('idle'); return; }
          sendAudio(new Blob(recChunks, { type: recorder.mimeType || 'audio/webm' }));
        };
        recorder.start();
        recSafety = setTimeout(stopRecording, MAX_SEC * 1000);
      }, function (err) {
        recPending = false;
        var n = err && err.name;
        showMsg(n === 'NotAllowedError' || n === 'SecurityError' ? 'denied' : 'mic');
        setState('idle');
      });
  }

  function sendAudio(blob) {
    lastAudio = blob; audioFailed = false;
    hideMsg();
    setState('hearing');
    if (!navigator.onLine) { audioFailed = true; showMsg('network'); setState('idle'); return; }
    toWavBase64(blob).then(function (b64) {
      return fetch('api/asr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audio: b64 }) });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status)); return d; });
    }).then(function (d) {
      var t = String(d.text || '').trim();
      if (!t) { showMsg('nospeech'); showHeard('', false); setState('idle'); return; }
      lastAudio = null;
      process(t);
    }).catch(function (e) {
      if (e && e.message === 'short') { showMsg('nospeech'); setState('idle'); return; }
      audioFailed = true;
      showMsg(navigator.onLine ? 'asr' : 'network');
      setState('idle');
    });
  }

  // decode whatever the phone recorded (webm/ogg/mp4), mix to mono, resample to 16 kHz, write WAV
  function toWavBase64(blob) {
    var read = blob.arrayBuffer ? blob.arrayBuffer() : new Promise(function (res, rej) {
      var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = rej; fr.readAsArrayBuffer(blob);
    });
    return read.then(function (buf) {
      var AC = window.AudioContext || window.webkitAudioContext, ac = new AC();
      return new Promise(function (res, rej) { ac.decodeAudioData(buf, res, rej); }).then(function (ab) {
        try { ac.close(); } catch (e) {}
        var len = Math.ceil(ab.duration * 16000);
        if (len < 8000) throw new Error('short'); // under half a second
        var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext, oc = new OAC(1, len, 16000);
        var src = oc.createBufferSource(); src.buffer = ab; src.connect(oc.destination); src.start(0);
        return oc.startRendering();
      }, function (e) { try { ac.close(); } catch (x) {} throw e; });
    }).then(function (r) { return wavBase64(r.getChannelData(0), 16000); });
  }

  function wavBase64(samples, rate) {
    var peak = 0, i;
    for (i = 0; i < samples.length; i++) { var a = Math.abs(samples[i]); if (a > peak) peak = a; }
    if (peak < 0.01) throw new Error('short'); // silence
    var gain = peak < 0.5 ? 0.9 / peak : 1; // lift a quiet voice
    var n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    function str(o, s) { for (var k = 0; k < s.length; k++) v.setUint8(o + k, s.charCodeAt(k)); }
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, n * 2, true);
    for (i = 0; i < n; i++) {
      var x = Math.max(-1, Math.min(1, samples[i] * gain));
      v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
    }
    var bytes = new Uint8Array(buf), bin = '';
    for (i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  // ---------- listening ----------
  function startTalking() {
    if (state !== 'idle') return;
    els.mic.disabled = true; // no second start while we check
    serverReady.then(function () {
      if (state !== 'idle') return;
      if (useServer) startRecording(); else startListening();
    });
  }
  function stopTalking() {
    if (state !== 'listening') return;
    if (Date.now() - startedAt < 700) return; // a quick double tap on Start must not stop at once
    if (useServer) {
      if (recPending) { recCancelled = true; return; }
      stopRecording();
    } else { try { rec.stop(); } catch (e) {} }
  }

  function startListening() {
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
      safety = setTimeout(function () { try { rec.stop(); } catch (e) {} }, MAX_SEC * 1000);
    } catch (e) { setState('idle'); showMsg('mic'); }
  }

  // ---------- events ----------
  els.mic.addEventListener('click', startTalking);
  els.stop.addEventListener('click', stopTalking);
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
    if (document.hidden) { cancelRecording(); try { if (rec && state === 'listening') rec.abort(); } catch (e) {} if ('speechSynthesis' in window) speechSynthesis.cancel(); }
  });
  window.addEventListener('offline', function () { showMsg('network'); });
  window.addEventListener('online', hideMsg);
  // Chrome loads its voices late; listening for them makes getVoices() fill in
  if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = function () {};

  // ---------- download (install the app on the phone) ----------
  var installEvt = null;
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
  if (!standalone) els.install.hidden = false;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; els.install.hidden = false; });
  window.addEventListener('appinstalled', function () { installEvt = null; els.install.hidden = true; hideMsg(); });
  els.install.addEventListener('click', function () {
    if (!installEvt) { showMsg('install'); return; }
    installEvt.prompt();
    installEvt.userChoice.then(function (c) { if (c && c.outcome === 'accepted') els.install.hidden = true; installEvt = null; }, function () {});
  });

  // ---------- microphone permission ----------
  // The box shows only until the mic has worked once, or when it is blocked. Android may hand out
  // "only this time" grants, so the browser can say "prompt" again next launch: that alone is no
  // reason to show the box again, since tapping Start asks anyway.
  var micState = 'prompt';
  function showPerm(st) {
    micState = st;
    var label = { granted: 'allowed', denied: 'blocked', prompt: load('micOk', false) ? 'asks each time' : 'not asked yet' }[st] || st;
    $('status').textContent = VERSION + ' · Mic: ' + label;
    var show = st === 'denied' || (st === 'prompt' && !load('micOk', false));
    els.permCard.hidden = !show;
    els.permHelp.hidden = st !== 'denied';
    if (st === 'denied') { try { els.permCard.scrollIntoView({ block: 'start' }); } catch (e) {} }
  }
  function micWorked() { save('micOk', true); if (micState !== 'granted') showPerm('granted'); }
  function askMic() {
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) return;
    els.permBtn.disabled = true;
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (s) {
      s.getTracks().forEach(function (t) { t.stop(); });
      micWorked(); hideMsg();
    }, function () { showPerm('denied'); }).then(function () { els.permBtn.disabled = false; });
  }
  els.permBtn.addEventListener('click', askMic);
  function checkMic() {
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) return;
    var fallback = function () { showPerm(load('micOk', false) ? 'granted' : 'prompt'); };
    if (!(navigator.permissions && navigator.permissions.query)) return fallback();
    navigator.permissions.query({ name: 'microphone' }).then(function (p) {
      showPerm(p.state);
      p.onchange = function () { showPerm(p.state); };
    }, fallback);
  }
  if (load('hist', []).length) els.hint.classList.add('seen');

  renderVoice(); renderHist(); renderGloss(); setState('idle'); checkServer(); checkMic();
  if (!SR) { els.mic.setAttribute('title', 'Voice is not supported in this browser'); }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }
})();
