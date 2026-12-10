**An LLM proposes data quality tests, code validates them, you vouch for them.**

dqvouch reads what your pipeline already says about each table (schema, descriptions, the SQL that builds it, lineage), lets a language model propose data quality tests, checks every proposal in code against the real schema and data, and shows you the result before anything runs. Then it keeps running the tests you confirmed and tells you when one starts failing.

**New in this version: Test key works again**
- With google-genai 3.1, a fresh install's "Test key" always failed with "Cannot send a request, as the client has been closed". It now lists the models your key can use. Upgrade with `pip install -U dqvouch`; your runs are kept.
- Try it without installing: the [live demo](https://fuzzyladuzzy.github.io/porfolio/dqvouch-demo/) replays a real run on the fictional orders example in your browser.

0.2.1 put dqvouch on PyPI, and 0.2.0 brought change detection on scheduled runs: see their [release notes](https://github.com/FuzzyLaDuzzy/dqvouch/releases).

**Install** (Python 3.11 or newer), then open the step-by-step interface:

```bash
pip install dqvouch
dqvouch ui
```

To try it on the fictional orders example, with its planted defects, follow the [Quickstart](https://github.com/FuzzyLaDuzzy/dqvouch#quickstart-fictional-orders-example).
