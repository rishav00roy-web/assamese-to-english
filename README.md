# Assamese to English

A small installable web app (PWA) that listens to Assamese speech and shows the English translation, built for one person: my mother.

- Speech to text: Bhashini ASR (Assamese) through `api/asr.js`, a Vercel function that keeps the key server-side. Falls back to Chrome's built-in recognizer (`as-IN`) when Bhashini is not configured
- Translation: Google Translate (unofficial endpoint, free, no key)
- Checker: translates again through Hindi and Bengali and warns when the three disagree
- Letter clean-up (Bengali ra to Assamese ra), a "Fix a word" button and a personal word list ("My words")
- Static files plus one serverless function (`api/asr.js`)

## Bhashini setup

In Vercel, Settings, Environment Variables, add:

- `BHASHINI_USER_ID`: User ID from Bhashini Udyat, My Profile
- `BHASHINI_API_KEY`: ulcaApiKey from the same page
- `BHASHINI_PIPELINE_ID` (optional): defaults to the MeitY pipeline `64392f96daac500b55c543cd`
- `BHASHINI_ASR_SERVICE` (optional): force one ASR serviceId
- `BHASHINI_INFERENCE_KEY` (optional): the Inference key from Udyat. Works on its own, and is the backup if the config call fails

Redeploy after adding them. Bhashini's docs limit these APIs to proof-of-concept use.

Live: https://assamese-to-english.vercel.app

## Run locally

    python3 -m http.server 8765

Open http://localhost:8765 in Chrome.

## Tests

    pip install playwright && python3 tests/ui_test.py   # needs Chrome and the server above
    node tests/engine_test.js
    node tests/asr_test.js   # api/asr.js against a fake Bhashini

`tests/phrases.json` holds 25 sentences taken from sj24.in (?lang=as).

## Known limits

- Chrome's Assamese speech recognition is weak and differs by phone; Bhashini replaces it when configured. Recordings stop after 25 seconds.
- The checker misses consistent mistakes.
