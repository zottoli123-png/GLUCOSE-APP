# Glucose Journal

- Web app (`GlucoseWeb/`), iPhone app (`GlucoseJournal/`), research tool (`glucose-evidence/`).
- This repository is public. Never add patient records, passphrases or personal data. Debug with made-up data.
- Bump the service worker cache version when web assets change. Don't change the bundle ID after a release.

## Checks
Turn on the pre-commit hook once per clone: `git config core.hooksPath .githooks`
It runs:
```
node --test GlucoseWeb/tests/*.test.mjs
python GlucoseJournal/Tests/check_storage.py
python -m unittest discover -s glucose-evidence
```
The iOS compile only runs in CI.

## Done means tested
- Check the result against a known answer before calling it done.
- List the edge cases before writing code (empty, missing, wrong, repeated).
- Error messages say what went wrong and what to do, in plain words.
- Make small changes, each with a note saying what and why.
- Read the diff a second time before finishing.
- Keep it simple. Don't add features or layers nobody asked for.

## Past mistakes
Add one line here when something goes wrong, so it isn't repeated.
