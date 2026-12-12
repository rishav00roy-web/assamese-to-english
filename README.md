# Assamese to English

A small installable web app (PWA) that listens to Assamese speech and shows the English translation, built for one person: my mother.

- Speech to text: the browser's built-in recognizer (Chrome, `as-IN`)
- Translation: Google Translate (unofficial endpoint, free, no key)
- Checker: translates again through Hindi and Bengali and warns when the three disagree
- Letter clean-up (Bengali ra to Assamese ra), a "Fix a word" button and a personal word list ("My words")
- No backend, no keys. Everything is static files.

Live: https://assamese-to-english.vercel.app

## Run locally

    python3 -m http.server 8765

Open http://localhost:8765 in Chrome.

## Tests

    pip install playwright && python3 tests/ui_test.py   # needs Chrome and the server above
    node tests/engine_test.js

`tests/phrases.json` holds 25 sentences taken from sj24.in (?lang=as).

## Known limits

- Chrome's Assamese speech recognition is weak and differs by phone. Planned fix: record audio and send it to Sarvam Saaras (`saaras:v3`, `as-IN`, translate mode) through a small serverless function, with the key kept in an environment variable.
- The checker misses consistent mistakes.
