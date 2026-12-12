// node tests/asr_test.js  -- checks api/asr.js against a fake Bhashini
const assert = require('assert');
const mod = require('../api/asr.js');

function fakeRes() {
  const r = { code: 0, body: null, headers: {} };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}
function reply(status, obj) {
  return { ok: status < 400, status, text: async () => JSON.stringify(obj) };
}
const CONFIG = {
  pipelineResponseConfig: [{ taskType: 'asr', config: [
    { serviceId: 'svc-bn', language: { sourceLanguage: 'bn' } },
    { serviceId: 'svc-as', language: { sourceLanguage: 'as' } }
  ] }],
  pipelineInferenceAPIEndPoint: { callbackUrl: 'https://infer.example/pipeline', inferenceApiKey: { name: 'Authorization', value: 'INF' } }
};

(async () => {
  let calls = [];
  const fetchOk = async (url, opt) => {
    calls.push({ url, headers: opt.headers, body: JSON.parse(opt.body) });
    if (url.includes('getModelsPipeline')) return reply(200, CONFIG);
    return reply(200, { pipelineResponse: [{ taskType: 'asr', output: [{ source: ' মই ভাত খাইছোঁ ' }] }] });
  };

  // not configured
  delete process.env.BHASHINI_USER_ID; delete process.env.BHASHINI_API_KEY;
  let res = fakeRes();
  await mod.handler({ method: 'GET', headers: {} }, res, fetchOk);
  assert.deepStrictEqual(res.body, { configured: false });
  res = fakeRes();
  await mod.handler({ method: 'POST', headers: {}, body: { audio: 'AAAA' } }, res, fetchOk);
  assert.strictEqual(res.code, 503);

  process.env.BHASHINI_USER_ID = 'U'; process.env.BHASHINI_API_KEY = 'K';
  res = fakeRes();
  await mod.handler({ method: 'GET', headers: {} }, res, fetchOk);
  assert.deepStrictEqual(res.body, { configured: true });

  // happy path: config then compute, Assamese service picked, keys in the right headers
  mod._reset(); calls = [];
  res = fakeRes();
  await mod.handler({ method: 'POST', headers: { host: 'a.app', origin: 'https://a.app' }, body: { audio: 'UklGRg==' } }, res, fetchOk);
  assert.strictEqual(res.code, 200);
  assert.strictEqual(res.body.text, 'মই ভাত খাইছোঁ');
  assert.strictEqual(res.body.service, 'svc-as');
  assert.strictEqual(calls[0].headers.userID, 'U');
  assert.strictEqual(calls[0].headers.ulcaApiKey, 'K');
  assert.strictEqual(calls[0].body.pipelineTasks[0].config.language.sourceLanguage, 'as');
  assert.strictEqual(calls[1].url, 'https://infer.example/pipeline');
  assert.strictEqual(calls[1].headers.Authorization, 'INF');
  assert.strictEqual(calls[1].body.pipelineTasks[0].config.serviceId, 'svc-as');
  assert.strictEqual(calls[1].body.inputData.audio[0].audioContent, 'UklGRg==');
  assert.ok(!JSON.stringify(res.body).includes('INF') && !JSON.stringify(res.body).includes('"K"'), 'keys never go to the browser');

  // config is cached: second call only computes
  calls = [];
  await mod.handler({ method: 'POST', headers: {}, body: { audio: 'UklGRg==' } }, fakeRes(), fetchOk);
  assert.strictEqual(calls.length, 1);

  // other websites refused, bad audio refused, wrong method refused
  res = fakeRes();
  await mod.handler({ method: 'POST', headers: { host: 'a.app', origin: 'https://evil.example' }, body: { audio: 'UklGRg==' } }, res, fetchOk);
  assert.strictEqual(res.code, 403);
  res = fakeRes();
  await mod.handler({ method: 'POST', headers: {}, body: { audio: '<script>' } }, res, fetchOk);
  assert.strictEqual(res.code, 400);
  res = fakeRes();
  await mod.handler({ method: 'DELETE', headers: {} }, res, fetchOk);
  assert.strictEqual(res.code, 405);

  // expired inference key: config fetched again, then works
  mod._reset(); let n = 0; calls = [];
  const fetchExpire = async (url, opt) => {
    calls.push(url);
    if (url.includes('getModelsPipeline')) return reply(200, CONFIG);
    if (n++ === 0) return reply(401, { detail: 'expired' });
    return reply(200, { pipelineResponse: [{ output: [{ source: 'ঠিক' }] }] });
  };
  await mod.handler({ method: 'POST', headers: {}, body: { audio: 'UklGRg==' } }, fakeRes(), fetchOk); // fill cache
  calls = [];
  res = fakeRes();
  await mod.handler({ method: 'POST', headers: {}, body: { audio: 'UklGRg==' } }, res, fetchExpire);
  assert.strictEqual(res.code, 200);
  assert.strictEqual(res.body.text, 'ঠিক');

  // Bhashini down: 502, no crash
  mod._reset();
  res = fakeRes();
  const origErr = console.error; console.error = () => {};
  await mod.handler({ method: 'POST', headers: {}, body: { audio: 'UklGRg==' } }, res, async () => reply(500, {}));
  console.error = origErr;
  assert.strictEqual(res.code, 502);
  assert.deepStrictEqual(res.body, { error: 'asr' });

  // inference key alone: no config call, straight to the compute URL with the default Assamese service
  delete process.env.BHASHINI_USER_ID; delete process.env.BHASHINI_API_KEY;
  process.env.BHASHINI_INFERENCE_KEY = 'IK';
  mod._reset(); calls = [];
  res = fakeRes();
  await mod.handler({ method: 'GET', headers: {} }, res, fetchOk);
  assert.deepStrictEqual(res.body, { configured: true });
  res = fakeRes();
  await mod.handler({ method: 'POST', headers: {}, body: { audio: 'UklGRg==' } }, res, fetchOk);
  assert.strictEqual(res.code, 200);
  assert.strictEqual(calls.length, 1);
  assert.ok(calls[0].url.includes('dhruva-api.bhashini.gov.in'));
  assert.strictEqual(calls[0].headers.Authorization, 'IK');
  assert.strictEqual(calls[0].body.pipelineTasks[0].config.serviceId, 'bhashini/ai4bharat/conformer-multilingual-asr');

  // all keys set but config call fails: falls back to the inference key
  process.env.BHASHINI_USER_ID = 'U'; process.env.BHASHINI_API_KEY = 'K';
  mod._reset(); calls = [];
  const fetchCfgDown = async (url, opt) => {
    calls.push({ url, headers: opt.headers });
    if (url.includes('getModelsPipeline')) return reply(500, {});
    return reply(200, { pipelineResponse: [{ output: [{ source: 'হয়' }] }] });
  };
  res = fakeRes();
  console.error = () => {};
  await mod.handler({ method: 'POST', headers: {}, body: { audio: 'UklGRg==' } }, res, fetchCfgDown);
  console.error = origErr;
  assert.strictEqual(res.code, 200);
  assert.strictEqual(res.body.text, 'হয়');
  assert.strictEqual(calls[1].headers.Authorization, 'IK');
  delete process.env.BHASHINI_INFERENCE_KEY;

  console.log('asr_test: all passed');
})().catch((e) => { console.error(e); process.exit(1); });
