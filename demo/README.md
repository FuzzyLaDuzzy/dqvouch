# Live demo

dqvouch's real interface in the browser, with nothing to install: `demo/demo.js` answers the interface's `/api/...`
requests from a recorded run of the fictional orders example (`examples/orders`). The model's answers in it are
Gemini's own. The app's code is not changed: the build only adds the demo's script and a bar on top.

| File | What it does |
|---|---|
| `record.py` | Runs every stage through the local server (real database, real Gemini) and saves what the interface got in `recording.js`. Refuses to save paths of this computer or values from the `.env`. |
| `recording.js` | The recorded run (committed). |
| `replay.js` | What the server would answer, from the recording and the visitor's decisions: stage timing, review, results. An edited limit is judged again with the recorded value; an edited list of values needs dqvouch to run. |
| `demo.js` | Patches `fetch` for `/api/...` and answers with `replay.js`; Export SQL downloads the recorded file. |
| `build.py` | Copies `src/dqvouch/static` with relative paths and adds the demo. |

## Record again

Needs the example database (`docker compose up -d postgres`, then `python examples/orders/load.py`) and a Gemini key in
`.env`. A run takes about 4 minutes and a few dozen free Gemini calls.

```
python demo/record.py --config examples/orders/dqvouch.toml --env .env
```

## Build

```
python demo/build.py ../porfolio/public/dqvouch-demo
```

The portfolio serves it at https://fuzzyladuzzy.github.io/porfolio/dqvouch-demo/. Build it again after the interface
changes (`npm run build` in `frontend`) or after a new recording. The build refuses to empty a folder it did not make.

## Tests

```
python -m pytest tests/test_demo.py -q
node --test demo/*.test.js
```
