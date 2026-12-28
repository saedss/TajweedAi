# Riwaq development record

The product specification is the owner's Riwaq-Codex-Prompt.md (outside the repo). This file tracks resumable work. See README for run commands and docs/ for contracts and operating notes.

- Workspace initialized from the empty saedss/TajweedAi main branch.
- M1 in progress – verified edition, studio, microphone, guest history and deletion.
- M2 planned – modes, lesson review, guided events, review drills and examples.
- M3 planned – streaming assessment, on-demand tutor, scoped storage, versioned contracts.
- M4 planned – controlled audio, cross-browser checks, evaluation harness and handoff.

No keys or database configured at initial setup. Do not enable real interruptions without review and per-rule validation. Never check in learner recordings or private review data.

### First integration checkpoint

- M1 studio running. Local Web Audio capture and PCM replay, 15-minute memory bound, retry, history and deletion wired. Production assets built. Tested 16/44.1/48/96 kHz.
- M2 four modes wired plus six deterministic event paths, Arabic/English UI, MSA/Egyptian/English instructions and local-only speech fallback. Imported 25 numbered ayahs. Fixed mobile overflow and first-alif mark spacing in 1:7.
- M3 Fastify, private adapters, generated contracts and browser streaming client wired. PostgreSQL 16 ownership and migration tests passed in isolation. Connected report, disputes and on-demand tutor controls in progress.
- M4 early browser tests moved onto a credential-free production build to avoid hot-reload interruptions. No real learners or vendor accounts used.
