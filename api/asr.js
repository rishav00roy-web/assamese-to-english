// Vercel serverless function: Assamese speech -> Assamese text through Bhashini ASR.
// The browser sends 16 kHz mono WAV as base64. Keys stay here, in environment variables:
//   BHASHINI_USER_ID      (Udyat "My Profile" -> User ID)
//   BHASHINI_API_KEY      (Udyat "My Profile" -> ulcaApiKey)
//   BHASHINI_PIPELINE_ID  (optional, defaults to the MeitY pipeline)
//   BHASHINI_ASR_SERVICE  (optional, force one ASR serviceId)
//   BHASHINI_INFERENCE_KEY (optional, Udyat "Inference" key: works alone, or as backup if the config call fails)
'use strict';

const CONFIG_URL = 'https://meity-auth.ulcacontrib.org/ulca/apis/v0/model/getModelsPipeline';
// MeitY first, then AI4Bharat: Bhashini answers "No supported tasks" when a pipeline lacks Assamese ASR
const DEFAULT_PIPELINES = ['64392f96daac500b55c543cd', '643930aa521a4b1ba0f4c41d'];
const INFER_URL = 'https://dhruva-api.bhashini.gov.in/services/inference/pipeline';
const DEFAULT_ASR = 'bhashini/ai4bharat/conformer-multilingual-asr'; // lists Assamese
const MAX_B64 = 3 * 1024 * 1024; // about 90 s of 16 kHz WAV; Vercel's body limit is 4.5 MB

let cached = null; // { at, url, authName, authValue, serviceId }

function env() {
  return {
    userId: process.env.BHASHINI_USER_ID || '',
    apiKey: process.env.BHASHINI_API_KEY || '',
    pipelines: process.env.BHASHINI_PIPELINE_ID ? [process.env.BHASHINI_PIPELINE_ID] : DEFAULT_PIPELINES,
    service: process.env.BHASHINI_ASR_SERVICE || '',
    inferenceKey: process.env.BHASHINI_INFERENCE_KEY || ''
  };
}

async function postJson(fetchFn, url, headers, body, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetchFn(url, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json' }, headers),
      body: JSON.stringify(body),
      signal: ctl.signal
    });
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { /* not JSON */ }
    if (!r.ok) {
      const err = new Error('HTTP ' + r.status);
      err.status = r.status;
      err.detail = String(text).slice(0, 300);
      throw err;
    }
    return data;
  } finally {
    clearTimeout(t);
  }
}

// Step 1 (Bhashini "pipeline config"): which ASR service serves Assamese, and where to call it.
// Without the config call: Udyat also shows a ready inference key, used straight on the compute URL.
function directConfig(e) {
  return { at: Date.now(), url: INFER_URL, authName: 'Authorization', authValue: e.inferenceKey, serviceId: e.service || DEFAULT_ASR, direct: true };
}

async function getConfig(fetchFn, e) {
  if (cached && Date.now() - cached.at < 60 * 60 * 1000) return cached;
  if (!(e.userId && e.apiKey)) return (cached = directConfig(e));
  try {
    return await configCall(fetchFn, e);
  } catch (err) {
    err.stage = 'config';
    if (!e.inferenceKey) throw err;
    console.error('bhashini config failed, using inference key:', err.message);
    return (cached = directConfig(e));
  }
}

async function configCall(fetchFn, e) {
  let last;
  for (const id of e.pipelines) {
    for (const withLang of [true, false]) {
      try { return await configOne(fetchFn, e, id, withLang); } catch (err) { last = err; }
    }
  }
  throw last;
}

async function configOne(fetchFn, e, pipelineId, withLang) {
  const d = await postJson(fetchFn, CONFIG_URL, { userID: e.userId, ulcaApiKey: e.apiKey }, {
    pipelineTasks: [withLang ? { taskType: 'asr', config: { language: { sourceLanguage: 'as' } } } : { taskType: 'asr' }],
    pipelineRequestConfig: { pipelineId }
  }, 15000);
  const ep = d && d.pipelineInferenceAPIEndPoint;
  const key = ep && ep.inferenceApiKey;
  const task = ((d && d.pipelineResponseConfig) || []).find((x) => x && x.taskType === 'asr');
  const cfgs = (task && task.config) || [];
  const asCfg = cfgs.find((c) => c && c.language && c.language.sourceLanguage === 'as') || (withLang ? cfgs[0] : null);
  const serviceId = e.service || (asCfg && asCfg.serviceId);
  if (!ep || !ep.callbackUrl || !key || !key.value || !serviceId) {
    const err = new Error('bad config response');
    err.detail = 'no Assamese ASR service in pipeline ' + pipelineId;
    throw err;
  }
  cached = { at: Date.now(), url: ep.callbackUrl, authName: key.name || 'Authorization', authValue: key.value, serviceId };
  return cached;
}

// Step 2 (Bhashini "pipeline compute"): send the audio, get the Assamese text.
async function recognise(fetchFn, e, audioB64) {
  const c = await getConfig(fetchFn, e);
  const d = await postJson(fetchFn, c.url, { [c.authName]: c.authValue }, {
    pipelineTasks: [{
      taskType: 'asr',
      config: {
        language: { sourceLanguage: 'as' },
        serviceId: c.serviceId,
        audioFormat: 'wav',
        samplingRate: 16000
      }
    }],
    inputData: { audio: [{ audioContent: audioB64 }] }
  }, 30000);
  const out = d && d.pipelineResponse && d.pipelineResponse[0] && d.pipelineResponse[0].output;
  return { text: String((out && out[0] && out[0].source) || '').trim(), service: c.serviceId };
}

// Only our own pages may use the key: a request from another website is refused.
function sameSite(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin fetches from some browsers omit it
  try { return new URL(origin).host === req.headers.host; } catch (e) { return false; }
}

function isConfigured(e) { return !!((e.userId && e.apiKey) || e.inferenceKey); }

async function handler(req, res, fetchFn) {
  fetchFn = fetchFn || fetch;
  const e = env();
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') {
    return res.status(200).json({ configured: isConfigured(e), userKeys: !!(e.userId && e.apiKey), inferenceKey: !!e.inferenceKey });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method' });
  }
  if (!sameSite(req)) return res.status(403).json({ error: 'origin' });
  if (!isConfigured(e)) return res.status(503).json({ error: 'notconfigured' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (x) { body = null; } }
  const audio = body && typeof body.audio === 'string' ? body.audio : '';
  if (!audio || audio.length > MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(audio)) {
    return res.status(400).json({ error: 'audio' });
  }

  try {
    const r = await recognise(fetchFn, e, audio);
    return res.status(200).json(r);
  } catch (err) {
    // an expired inference key is the usual cause: fetch the config again once
    if (cached && (err.status === 401 || err.status === 403)) {
      cached = null;
      try { return res.status(200).json(await recognise(fetchFn, e, audio)); } catch (err2) { err = err2; }
    }
    console.error('bhashini asr failed:', err.message, err.detail || '');
    // reason without secrets, so failures can be read from the phone or curl
    return res.status(502).json({ error: 'asr', stage: err.stage || 'compute', status: err.status || null, why: String(err.detail || err.message || '').replace(/[A-Za-z0-9_\-]{24,}/g, '***').slice(0, 200) });
  }
}

module.exports = (req, res) => handler(req, res);
module.exports.handler = handler;
module.exports._reset = () => { cached = null; };
