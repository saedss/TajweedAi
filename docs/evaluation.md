# Evaluating audible interruptions

No teacher-labeled recordings or provider performance claims ship with this project. The automated tests exercise the arithmetic and file checks on artificial inputs. The **95% precision per rule** figure is an initial product target.

## Prepare a private study

Obtain separate consent for the proposed processing and evaluation, including any provider access. Keep recordings, private labels and consent records in access-controlled storage outside the repository. Use pseudonyms in the manifest. Collect clean controls, expected issues, pauses and joined readings, and include a range of voices, reading speeds, accents and phone microphones. Keep speakers disjoint between calibration and evaluation. Reserve the evaluation split before tuning. Include repeated readings that isolate one change, e.g. the same speaker and microphone on 1:7 changing only the initial alif.

Use independent, qualified teacher labels and preserve disagreements. Record every target opportunity and every audible alert, including early and duplicate alerts. An omission from the manifest cannot be detected statistically. Use provider outputs captured under the same permitted configuration in an isolated evaluation environment. The script does no networking. It verifies local recordings and scores the supplied decisions. It cannot establish whether a provider, reviewer or consent record is authentic. Do not supply guided examples.

Create a JSON manifest beside the WAVs. Each WAV must use the [canonical PCM16 format](content.md#reference-recordings). Use `shasum -a 256 filename.wav` for its digest. All durations and offsets are integer milliseconds measured from capture start. Use the file duration rounded to the nearest millisecond. Capture feedback time at the start of actually audible playback. Do not use the provider's event production timestamp.

The following is a non-runnable data shape. Replace placeholders, enter the actual decisions and labels, and set flags to true only after checks.

```json
{
  "version": 1,
  "consentVerified": false,
  "qualifiedTeachersVerified": false,
  "lessonVersion": 1,
  "provider": "nabr",
  "providerVersion": "<release>",
  "configuration": "<policy-and-adapter-revision>",
  "recordings": [{
    "id": "<clip>", "speaker": "<speaker>", "split": "evaluation",
    "consentRecord": "<reference>", "file": "<clip>.wav",
    "sha256": "<64 lowercase hex digits>", "durationMs": 0,
    "voice": "<group>", "speed": "<pace>", "accent": "<group>", "microphone": "<device-class>",
    "targets": [{
      "rule": "madd-lazim", "site": "first-alif",
      "surah": 1, "ayah": 7, "word": 9, "context": "stop",
      "acceptable": [6], "completedMs": 0,
      "teachers": [{"reviewer": "<alias>", "label": "<issue|clear|uncertain>"}],
      "result": {"decision": "<silent|abstain>"}
    }]
  }]
}
```

- For an interruption use `{"decision":"interrupt","feedbackMs":[...actual offsets...]}`. A deliberately silent decision and an abstention are distinct. A warm-up or practice run belongs to `calibration`.
- For paired recordings, add an identical `pairId` to exactly two records. Use the same speaker, device class, speed, passage, sites and pause context. One target's consensus label must change. Keep unadjudicated unmatched cases outside the paired subset and include them as standalone records.
- Use one target per rule per clip. Both 1:7 sites may share a recording. The second site uses `madd-arid`, `final-ya`, word 9 and `[2,4,6]` at a stop. In the `joined` context use `[]` as a negative control for this stop-only rule. For 108:1 word 1 use `ghunnah`, `doubled-nun` and `["full-ghunnah"]`.
- Use short ASCII tags with letters, digits, dots, underscores or dashes. No path components in filenames. Each recording must have unique content and a unique ID. Keep the exact provider version, lesson version, rule policy, collection method and privacy approvals in the study record.

```sh
npx tsx scripts/evaluate.ts /path/outside/study.json calibration
npx tsx scripts/evaluate.ts /path/outside/study.json evaluation
```

## Read the report

Each partition reports a separate row per rule. A hit requires a teacher-labeled issue and a matching audible cue at or after sound completion. Count only the first such cue as a hit. Early, duplicate and clean-control cues count as false interruptions. Every issue without an eligible cue counts as missed, including abstentions. A unanimous uncertain label or disagreement is recorded separately, along with any unresolved alerts. Exclude those targets and their durations from scored denominators.

- Precision is hits divided by all scored cues. Recall is hits divided by all adjudicated issues. Empty denominators return null.
- Report the raw counts, abstentions, coverage of the sample groups and [95% Wilson intervals](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm). These intervals are descriptive. Repeated speakers and paired readings induce correlation. Use a speaker-level analysis for release decisions.
- False interruptions per ten minutes uses scored recording duration for the rule. Timing p50 and p95 use nearest-rank quantiles of elapsed time from completed sound to the first eligible cue on each hit.
- Inspect disagreements, unresolved cues, outliers and each subgroup separately. Re-run on independently held-out speakers when changing a threshold or model.

## Enablement and withdrawal

The harness never changes a live policy. Before adding a provider/version/rule/site entry to `validated` in `shared/policy.ts`, document sample sufficiency, speaker diversity, the operating point, agreed minimum recall, maximum false-interruption rate, delay, uncertainty, failure review and qualified teacher approval. Require the [lesson review](content.md#importing-a-revision) and a reviewed implementation of the specific provider evidence mapping. The default allowlist is empty.

To withdraw a rule, remove its allowlist entry, rebuild and restart the backend, close old sessions, and check that only tentative review remains. A provider, model, audio, alignment, policy or teaching-content revision requires renewed checks and fresh evaluation before re-enabling. The guided trace stays isolated from this process.
