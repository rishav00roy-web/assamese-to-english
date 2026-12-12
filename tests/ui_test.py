import json, sys, time, re, os
HERE = os.path.dirname(os.path.abspath(__file__))
from playwright.sync_api import sync_playwright

URL = 'http://localhost:8765/index.html'
PHR = json.load(open(os.path.join(HERE, 'phrases.json'), encoding='utf8'))
CONV = [c['as'] for c in json.load(open(os.path.join(HERE, 'conv.json'), encoding='utf8'))]
ALL = CONV + PHR
SHOTS = '/tmp/shots/'
import os; os.makedirs(SHOTS, exist_ok=True)

FAKE = r"""
(() => {
  window.__recs = [];
  class FakeSR {
    constructor(){ this.lang=''; this.continuous=false; this.interimResults=false; this.started=false; window.__recs.push(this); }
    start(){ if (window.__startThrows) throw new Error('x'); this.started=true; }
    stop(){ if(this.started){ this.started=false; setTimeout(()=>this.onend&&this.onend(),10);} }
    abort(){ this.stop(); }
    __emit(text, isFinal, conf){ const r=[{transcript:text, confidence:conf}]; r.isFinal=isFinal; this.onresult && this.onresult({results:[r]}); }
    __error(e){ this.onerror && this.onerror({error:e}); }
    __end(){ this.started=false; this.onend && this.onend(); }
  }
  if (!window.__noSR) { window.webkitSpeechRecognition = FakeSR; window.SpeechRecognition = FakeSR; } else { window.webkitSpeechRecognition = undefined; window.SpeechRecognition = undefined; }
  window.__spoken = [];
  window.SpeechSynthesisUtterance = function(t){ this.text=t; };
  Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{speak:(u)=>window.__spoken.push(u.text),cancel(){},getVoices(){return []},onvoiceschanged:null}});
})();
"""

results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (('  -> ' + str(detail)) if detail and not ok else ''))

def new_page(ctx, extra=''):
    p = ctx.new_page()
    errs = []
    p.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    p.on('console', lambda m: errs.append('console.' + m.type + ': ' + m.text) if m.type == 'error' else None)
    p.add_init_script(extra + FAKE)
    p.goto(URL)
    p.wait_for_selector('#mic')
    p._errs = errs
    return p

def say(p, text, conf=0.9, interim=True):
    p.click('#mic')
    p.wait_for_function("document.getElementById('micBig').textContent.includes('শুনি')", timeout=3000)
    if interim:
        p.evaluate("t => window.__recs[window.__recs.length-1].__emit(t.slice(0, Math.ceil(t.length/2)), false)", text)
        p.wait_for_function("document.getElementById('heard').classList.contains('live')", timeout=3000)
    p.evaluate("([t,c]) => window.__recs[window.__recs.length-1].__emit(t, true, c)", [text, conf])
    p.evaluate("() => window.__recs[window.__recs.length-1].__end()")
    p.wait_for_function("t => { const m=document.getElementById('mic'); return !m.classList.contains('busy') && !m.classList.contains('listening') && document.getElementById('heard').textContent.trim()===t.replace(/\u09b0/g,'\u09f0').replace(/\s+/g,' ').trim(); }", arg=text, timeout=25000)
    return dict(
        heard=p.inner_text('#heard'), en=p.inner_text('#english'), badge=p.inner_text('#badge'),
        alt=p.inner_text('#altText') if p.is_visible('#alt') else '', msg=p.inner_text('#msg') if p.is_visible('#msg') else '')

with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='en-IN')

    # ---- 1. load ----
    p = new_page(ctx)
    check('loads without JS errors', not p._errs, p._errs)
    check('mic button visible without scrolling', p.evaluate("(()=>{const r=document.getElementById('mic').getBoundingClientRect();return r.bottom<=innerHeight && r.top>=0})()"))
    check('no horizontal overflow', p.evaluate("document.documentElement.scrollWidth<=innerWidth"))
    check('mic is large (>=150px)', p.evaluate("document.getElementById('mic').getBoundingClientRect().width>=150"))
    check('manifest is valid JSON with icons', p.evaluate("fetch('manifest.webmanifest').then(r=>r.json()).then(m=>m.icons.length>=3&&m.display==='standalone')"))
    for ic in ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png']:
        check('icon loads ' + ic, p.evaluate("u=>fetch(u).then(r=>r.ok)", ic))
    p.screenshot(path=SHOTS + '01_idle.png')

    # ---- 2. recognition settings + listening state ----
    p.click('#mic')
    p.wait_for_function("document.getElementById('micBig').textContent.includes('শুনি')")
    check('recognition language is as-IN', p.evaluate("window.__recs[0].lang") == 'as-IN')
    check('continuous off (reliable on Android)', p.evaluate("window.__recs[0].continuous") is False)
    check('mic turns red while listening', p.evaluate("document.getElementById('mic').classList.contains('listening')"))
    p.evaluate("window.__recs[0].__emit('আপুনি কেনে', false)")
    check('live text shows while speaking', 'আপুনি' in p.inner_text('#heard'))
    p.screenshot(path=SHOTS + '02_listening.png')
    p.click('#mic')  # tap again = finish
    time.sleep(0.4)
    check('tap again while listening ends it', p.evaluate("window.__recs[0].started") is False)
    p.wait_for_function("document.getElementById('english').textContent.length>0", timeout=20000)
    check('interim text alone still gets translated when she taps to finish', len(p.inner_text('#english')) > 0, p.inner_text('#english'))
    p.close()

    # ---- 3. every phrase end to end ----
    p = new_page(ctx)
    ok_n = 0; flagged = 0; bad = []; prev_en = None
    for i, t in enumerate(ALL):
        r = say(p, t, conf=0.9)
        good = r['en'] and not re.search(r'[ঀ-৿]', r['en'])
        spoke = p.evaluate("window.__spoken.length")
        if good: ok_n += 1
        else: bad.append((t, r))
        if 'double check' in r['badge']: flagged += 1
        if i in (1, 16, 18):
            p.screenshot(path=SHOTS + f'03_result_{i}.png')
        if p.inner_text('#english').strip() == '' : bad.append((t, 'empty'))
    check(f'all {len(ALL)} phrases produce English through the full UI', ok_n == len(ALL), bad[:3])
    check('English is read aloud for each result', p.evaluate("window.__spoken.length") == len(ALL), p.evaluate("window.__spoken.length"))
    check('history keeps the last 20', p.evaluate("JSON.parse(localStorage.getItem('as2en.hist')).length") == 20)
    print(f'   flagged "double check": {flagged} of {len(ALL)}')
    check('few false alarms (<=15% flagged)', flagged <= 0.15 * len(ALL), flagged)

    # ---- 4. result screen details ----
    r = say(p, 'আপুনি অসমীয়া কথা ক\'ব পাৰেনে?')
    check('good phrase shows green tick', 'Looks right' in r['badge'], r['badge'])
    time.sleep(0.5)
    check('mic is back to green after a result', p.evaluate("getComputedStyle(document.getElementById('mic')).backgroundColor") == 'rgb(20, 87, 59)')
    check('mic is a wide pill once a result is showing', p.evaluate("document.getElementById('mic').getBoundingClientRect().width>300"))
    check('English text is large', p.evaluate("parseFloat(getComputedStyle(document.getElementById('english')).fontSize)>=28"))
    r = say(p, 'তিনিচুকীয়া–গুৱাহাটী ৰেলপথত সঘনাই কল কাটি যায়: TRAI ৰ পৰীক্ষা')
    check('shaky phrase shows amber warning and another reading', 'double check' in r['badge'] and len(r['alt']) > 5, r)
    p.screenshot(path=SHOTS + '04_check_with_alt.png', full_page=True)
    check('low recognition confidence triggers the warning', 'double check' in say(p, 'মোৰ ফোনটো কাম কৰা নাই', conf=0.2)['badge'])
    before = p.evaluate("window.__spoken.length")
    p.click('#againBtn'); time.sleep(0.2)
    check('"Hear it again" speaks the English', p.evaluate("window.__spoken.length") == before + 1)
    # voice toggle
    p.click('#voiceBtn'); before = p.evaluate("window.__spoken.length")
    say(p, 'কালি মই বজাৰলৈ গৈছিলোঁ')
    check('voice off = stays silent', p.evaluate("window.__spoken.length") == before)
    check('voice setting is remembered', p.evaluate("localStorage.getItem('as2en.voiceOn')") == 'false')
    p.click('#voiceBtn')
    # clear
    p.click('#clearBtn'); time.sleep(0.2)
    check('Clear empties the screen and brings back the hint', p.is_visible('#hint') and not p.is_visible('#engCard') and not p.is_visible('#heardCard'))
    p.close()

    # ---- 4b. old English must vanish while a new sentence is translating ----
    p = new_page(ctx)
    say(p, 'আজি বতৰ বৰ ভাল')
    def slow(route):
        time.sleep(1.2); route.continue_()
    p.route('**/translate.googleapis.com/**', slow)
    p.click('#mic'); p.wait_for_function("document.getElementById('micBig').textContent.includes('শুনি')")
    p.evaluate("window.__recs[window.__recs.length-1].__emit('মোৰ ফোনটো কাম কৰা নাই', true, 0.9); window.__recs[window.__recs.length-1].__end()")
    time.sleep(0.4)
    check('while translating: old English is hidden', not p.is_visible('#engCard') and p.inner_text('#english') == '')
    check('while translating: mic shows "translating" and is disabled', p.evaluate("document.getElementById('mic').disabled") and 'অনুবাদ' in p.inner_text('#micBig'))
    p.screenshot(path=SHOTS + '04b_translating.png')
    p.wait_for_function("document.getElementById('english').textContent.length>0", timeout=30000)
    check('after translating: new English appears', 'phone' in p.inner_text('#english').lower(), p.inner_text('#english'))
    p.close()

    # ---- 4c. flaky network: auto retry, then Try again button ----
    p = new_page(ctx)
    cnt = {'n': 0}
    def flaky(route):
        cnt['n'] += 1
        if cnt['n'] <= 2: route.abort()
        else: route.continue_()
    p.route('**/translate.googleapis.com/**', flaky)
    r = say(p, 'আজি বতৰ বৰ ভাল')
    check('a couple of failed requests are retried automatically', 'weather' in r['en'].lower(), r)
    p.unroute('**/translate.googleapis.com/**')
    p.route('**/translate.googleapis.com/**', lambda route: route.abort())
    r = say(p, 'মোৰ ফোনটো কাম কৰা নাই')
    check('total failure: message shown, her words kept, retry button present', 'could not translate' in r['msg'].lower() and 'ফোনটো' in r['heard'] and p.is_visible('#retryBtn'), r)
    p.screenshot(path=SHOTS + '04c_retry.png')
    p.unroute('**/translate.googleapis.com/**')
    p.click('#retryBtn')
    p.wait_for_function("document.getElementById('english').textContent.length>0", timeout=25000)
    check('Try again works without speaking again', 'phone' in p.inner_text('#english').lower(), p.inner_text('#english'))
    p.close()

    # ---- 5. typed fallback ----
    p = new_page(ctx)
    p.click('#typeBox summary'); p.fill('#typed', 'মোক এগিলাচ পানী দিয়ক'); p.click('#typedBtn')
    p.wait_for_function("document.getElementById('english').textContent.length>0", timeout=20000)
    check('typing works as a fallback', 'water' in p.inner_text('#english').lower(), p.inner_text('#english'))
    p.close()

    # ---- 6. error paths ----
    def err_case(name, kind, expect, set_up=None):
        p = new_page(ctx)
        if set_up: set_up(p)
        p.click('#mic')
        p.wait_for_function("document.getElementById('micBig').textContent.includes('শুনি')")
        p.evaluate("k => { const r=window.__recs[window.__recs.length-1]; r.__error(k); r.__end(); }", kind)
        time.sleep(0.3)
        msg = p.inner_text('#msg') if p.is_visible('#msg') else ''
        check(name, expect.lower() in msg.lower(), msg)
        check(name + ': mic usable again', p.inner_text('#micBig') in ('কওক', 'আকৌ কওক'))
        p.screenshot(path=SHOTS + '06_err_' + kind + '.png')
        p.close()
    err_case('mic blocked message', 'not-allowed', 'microphone is blocked')
    err_case('no speech message', 'no-speech', 'did not hear')
    err_case('no internet message from recognizer', 'network', 'no internet')
    err_case('mic hardware message', 'audio-capture', 'not working')
    err_case('language unsupported message', 'language-not-supported', 'assamese voice is not available')

    # silence with no error event at all
    p = new_page(ctx); p.click('#mic'); p.wait_for_function("document.getElementById('micBig').textContent.includes('শুনি')")
    p.evaluate("window.__recs[0].__end()"); time.sleep(0.3)
    check('silent end shows the "did not hear" message', 'did not hear' in p.inner_text('#msg').lower())
    p.close()

    # translation while offline
    p = new_page(ctx)
    ctx.set_offline(True)
    p.click('#mic'); p.wait_for_function("document.getElementById('micBig').textContent.includes('শুনি')")
    p.evaluate("window.__recs[0].__emit('আজি বতৰ বৰ ভাল', true, 0.9); window.__recs[0].__end()")
    time.sleep(0.8)
    check('offline shows the no-internet message and keeps what she said', 'no internet' in p.inner_text('#msg').lower() and 'বতৰ' in p.inner_text('#heard'), p.inner_text('#msg'))
    ctx.set_offline(False)
    p.click('#mic'); p.wait_for_function("document.getElementById('micBig').textContent.includes('শুনি')")
    p.evaluate("window.__recs[window.__recs.length-1].__emit('আজি বতৰ বৰ ভাল', true, 0.9); window.__recs[window.__recs.length-1].__end()")
    p.wait_for_function("document.getElementById('english').textContent.length>0", timeout=20000)
    check('works again once internet returns', 'weather' in p.inner_text('#english').lower())
    p.close()

    # browser without speech recognition
    p = new_page(ctx, 'window.__noSR=true;')
    p.click('#mic'); time.sleep(0.3)
    check('no speech support: message + typing box opens', 'chrome' in p.inner_text('#msg').lower() and p.evaluate("document.getElementById('typeBox').open"))
    p.close()

    # start() throwing
    p = new_page(ctx, 'window.__startThrows=true;')
    p.click('#mic'); time.sleep(0.3)
    check('start() failure is handled gracefully', p.is_visible('#msg') and p.inner_text('#micBig') == 'কওক')
    p.close()

    # ---- 7. other screen sizes ----
    for (w, h, name) in [(360, 640, 'small'), (412, 915, 'tall'), (320, 568, 'tiny')]:
        c2 = br.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, is_mobile=True, has_touch=True)
        p = new_page(c2)
        check(f'{name} {w}x{h}: no horizontal overflow', p.evaluate("document.documentElement.scrollWidth<=innerWidth"))
        r = say(p, 'গাজাত ধুমুহা আৰু প্ৰচণ্ড বৰষুণৰ সংহাৰ : হাইপোথাৰ্মিয়াত ১১ দিনীয়া কেঁচুৱাৰ মৃত্যু, বানত বুৰিল হাজাৰ হাজাৰ আশ্ৰয় শিবিৰ')
        check(f'{name}: long result still no overflow', p.evaluate("document.documentElement.scrollWidth<=innerWidth"))
        time.sleep(1.0)
        check(f'{name}: long English is scrolled clear of the bottom bar', p.evaluate("(()=>{const e=document.getElementById('engCard').getBoundingClientRect(),m=document.getElementById('mic').getBoundingClientRect();return e.bottom<=m.top+4 || e.top<=20})()"), p.evaluate("[document.getElementById('engCard').getBoundingClientRect().top,document.getElementById('engCard').getBoundingClientRect().bottom,document.getElementById('mic').getBoundingClientRect().top]"))
        p.screenshot(path=SHOTS + f'07_{name}_afterscroll.png')
        p.evaluate("window.scrollTo(0,0)")
        check(f'{name}: mic stays on screen without scrolling after a long result', p.evaluate("(()=>{const r=document.getElementById('mic').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()"))
        check(f'{name}: Hear again + Clear also stay on screen', p.evaluate("(()=>{const r=document.getElementById('againBtn').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()"))
        p.screenshot(path=SHOTS + f'07_{name}.png')
        c2.close()

    # ---- 7b. accuracy helpers: letter clean-up, Fix a word, My words ----
    c4 = br.new_context(viewport={'width': 390, 'height': 844})
    p = new_page(c4)
    r = say(p, 'মোৰ নাম ৰিশৱ আৰু মই বজাৰলৈ যাওঁ')
    bengali = 'বজার'
    r = say(p, 'আমি বর্ষাত বজারলৈ গৈছিলোঁ')
    check('Bengali ra is shown and translated as Assamese ra', '\u09f0' in r['heard'] and '\u09b0' not in r['heard'], r['heard'])
    check('Fix a word button is visible once something was heard', p.is_visible('#fixBtn'))
    p.click('#fixBtn')
    check('Fix a word opens the type box with her words in it', p.evaluate("document.getElementById('typeBox').open") and p.input_value('#typed') == r['heard'], p.input_value('#typed'))
    p.fill('#typed', 'মই ভাত খাইছোঁ'); p.click('#typedBtn')
    p.wait_for_function("document.getElementById('heard').textContent.includes('ভাত') && !document.getElementById('mic').classList.contains('busy') && document.getElementById('english').textContent.length>0", timeout=25000)
    check('edited text is translated', 'rice' in p.inner_text('#english').lower(), p.inner_text('#english'))
    p.click('#glBox summary')
    p.fill('#glA', 'ককাই'); p.fill('#glE', 'Kokai'); p.click('#glAdd')
    check('word added to My words list', 'Kokai' in p.inner_text('#glList'))
    p.fill('#typed', 'মোৰ ককাই আজি ঘৰলৈ আহিব'); p.click('#typedBtn')
    p.wait_for_function("document.getElementById('heard').textContent.includes('ককাই') && !document.getElementById('mic').classList.contains('busy') && document.getElementById('english').textContent.length>0", timeout=25000)
    check('My words entry is used in the English', 'kokai' in p.inner_text('#english').lower(), p.inner_text('#english'))
    check('her own Assamese words stay as she said them in You said', 'ককাই' in p.inner_text('#heard'))
    p.reload(); p.wait_for_selector('#mic')
    check('My words survive a reload', 'Kokai' in p.evaluate("document.getElementById('glList').textContent"))
    p.click('#glBox summary')
    p.click('#glList button')
    check('My words entry can be deleted', p.evaluate("document.getElementById('glList').children.length") == 0)
    p.screenshot(path=SHOTS + '08_mywords.png')
    check('no JS errors in accuracy helpers', not p._errs, p._errs)
    c4.close()

    # ---- 8. service worker ----
    c3 = br.new_context(viewport={'width': 390, 'height': 844})
    p = new_page(c3)
    time.sleep(1.5)
    check('service worker registers', p.evaluate("navigator.serviceWorker.getRegistration().then(r=>!!r)"))
    p.reload(); time.sleep(1)
    c3.set_offline(True)
    try:
        p.reload(); p.wait_for_selector('#mic', timeout=5000)
        check('app opens offline from cache', True)
    except Exception as e:
        check('app opens offline from cache', False, str(e)[:100])
    c3.set_offline(False)
    c3.close()

    br.close()

fails = [r for r in results if not r[1]]
print(f'\n==== {len(results) - len(fails)} passed, {len(fails)} failed of {len(results)} ====')
for f in fails: print('FAILED:', f[0], f[2])
sys.exit(1 if fails else 0)
