# Quran text, teaching content and rights

## Text and numbering

The studio uses [Tanzil Project](https://tanzil.net/) Uthmani 1.1 (February 2021). Tanzil describes its source as the [Medina Mushaf in the Ḥafṣ narration](https://tanzil.net/docs/FAQ). The pilot teaching scope is Ḥafṣ ʿan ʿĀṣim through al-Shāṭibiyyah. This app has no scholarly certification.

The [numbered UTF-8 download](https://tanzil.net/download/) uses Uthmani text, pause marks, sajdah signs and tatweel. Rubʿ signs and the font-specific sequential tanween option are off. The exact download query, full SHA-256, 25 verbatim numbered lines, excerpt SHA-256 and original copyright block are in [the source record](../content/tanzil.json). The excerpt digest covers the selected source lines in order, each ending in LF. The upstream notice is also in [the published notice](../web/public/tanzil.txt), including its original spacing. The studio links to Tanzil and that notice. Keep these links and notices in future clients and redistributions.

Review the [text terms](https://tanzil.net/docs/Text_License) before downloading. Keep the text unchanged, including all diacritics and whitespace. With dependencies installed, run either import command from the repository root.

```sh
npx tsx scripts/import-quran.ts --download
# Or use a matching local copy of the full numbered archive.
npx tsx scripts/import-quran.ts /path/to/quran-uthmani.txt
node --import tsx --test tests/content.test.ts
```

A different full digest stops the import, even if only a copyright year changed. Review [upstream changes](https://tanzil.net/updates/), the full notice and import parameters first. Recheck every affected verse, font, word index, reference, lesson and downstream contract before changing pins. Never normalize or reconstruct an ayah. Matching, ornaments, navigation, focus and lesson locations are separate.

| Surah | Numbered ayahs | Basmalah |
| --- | ---: | --- |
| 1 Al-Fatihah | 7 | Numbered 1:1 |
| 108 Al-Kawthar | 3 | Unnumbered preface |
| 112 Al-Ikhlas | 4 | Unnumbered preface |
| 113 Al-Falaq | 5 | Unnumbered preface |
| 114 An-Nas | 6 | Unnumbered preface |

Tanzil puts the unnumbered preface and a space at the beginning of the first row of each of the four short surahs. The passage API exposes the exact preface as `basmalah`. Display it only before ayah 1. The numbered `ayahs` array uses element 0 for ayah 1. All lesson and socket coordinates are one-based within the numbered text. Al-Kawthar's doubled nūn belongs to 108:1 word 1. Both madd targets belong to 1:7 word 9. Pilot rows split on U+0020 and round-trip in Arabic and English through the actual reading component. A future surah with standalone pause signs needs a fresh alignment map.

## Font

[Amiri Quran 1.003](https://github.com/aliftype/amiri/blob/d3d0c5cb6fe7196cb4a58608fc5c8ecd2e6e80fa/fonts/AmiriQuran.ttf) is unmodified and locally served with the [SIL Open Font License 1.1](../web/public/fonts/Amiri-OFL.txt). Its SHA-256 is pinned in the content tests. A local FontTools and HarfBuzz check found coverage of every code point and no missing glyphs in any pilot line or isolated token. Measured ink spanned 1,250 units above and 754 below the baseline, on a 1,000-unit em. Preserve line clearance and check the actual script on target devices when changing fonts.

A specific Amiri Quran 1.003 glyph collision at 1:7 word 9 brings the maddah into contact with the following shadda. The renderer adds 0.1 em of optical spacing at the existing nonjoining alif boundary. Both graphemes and the single word identity stay intact. Browser checks in Chromium and WebKit confirmed separate marks, a single line for the word and exact text. Revisit this spacing when replacing the font.

The interface also uses locally packaged Amiri, [Noto Sans Arabic](../web/public/fonts/Noto-Sans-Arabic-OFL.txt) and [DM Sans](../web/public/fonts/DM-Sans-OFL.txt) from the locked Fontsource packages. Keep their OFL notices in the distributed build.

## Lesson sources and revisions

[The catalog](../content/lessons.json) separates the expected rule and location from any learner observations. The entries are **source-checked**. A qualified teacher still needs to review each lesson and all three language versions. No entry authorizes live correction.

| Rule and location | Guidance | Source |
| --- | --- | --- |
| `madd-lazim`, first alif after ḍād | Six counts at the reader's pace, in both contexts | [قواعد التجويد على رواية حفص عن عاصم, pp. 98–99](https://quranpedia.app/books/b11301/s10.html) |
| `madd-arid`, later yāʾ | At a stop, two, four or six counts. Defer this rule on a join or unknown context. | [قواعد التجويد](https://quranpedia.app/books/b11301/s10.html), [المختصر المفيد](https://www.islamarchive.cc/ketab_content/4640/p-13) |
| `ghunnah`, doubled nūn | Let the nasal resonance come through at the reader's pace | [قواعد التجويد](https://quranpedia.app/books/b11301/s9.html), [غاية المريد في علم التجويد](https://quranpedia.app/books/b7311/s11.html) |

The retry range covers the whole numbered ayah. The client derives every Quran token from the passage. Keep spoken instructions limited to ordinary explanatory prose. Exclude Quranic quotations, reciter imitation, provider prompts and transcript content from lesson copy. Never convert a count to a fixed time.

### Importing a revision

1. Export a packet, e.g. `npx tsx scripts/review-lesson.ts --export madd-lazim > /path/outside/revision.json`. Set `actor` to a public pseudonym and `reason` to a brief, publishable description. Leave the provided base digest, rule ID and incremented revision intact.
2. Edit the teaching copy and sources with `next.status` set to `draft`. Import via `npx tsx scripts/review-lesson.ts --import /path/outside/revision.json`. The previous snapshot, new digest, actor, reason and time enter the public history. Changing copy always starts a draft.
3. After a separate source check, export again. Import a packet with `next.status` set to `source-checked` and unchanged teaching fields. Review textual provenance, context, retry boundaries, pronunciation and translations.
4. For approval only, verify the teacher's identity, qualifications, consent to public attribution and Ed25519 public key out of band. A maintainer must separately review the addition of that public key as a PEM string under the teacher's unique alias in `content/reviewers.json`. The registry starts empty. Never add a private key. A signature alone cannot establish qualifications.
5. The teacher reviews the current source-checked item and verifies the message on their own copy of the reviewed revision. `npx tsx scripts/review-lesson.ts --message madd-lazim` produces the exact bytes to sign, including the terminal LF. This message binds the reading, path, text digest and digest of the current item. Sign those bytes directly using Ed25519 outside the application. Export the next packet, set `actor` to the registered alias, set `next.status` to `teacher-approved` and add the base64 signature at top-level `signature`. Import without changing any teaching fields.
6. Run `npx tsx scripts/review-lesson.ts --check` and `npm test`. Review the diff, including the history, before release. The checker rejects stale edits, broken chains and approvals without a registered signature. Preserve the signing registry and approved history for audit. To withdraw a lesson's approval, import a draft and disable any corresponding policy entry. A new Quran edition requires a new catalog lineage and renewed review.

## Reference recordings

**No licensed recitation is bundled.** The learner's own in-memory replay remains independent.

The simulated example uses [two fixed coaching tips](../web/src/guidance.ts) from revision 1 of the madd lāzim and ghunnah lessons. The English MP3s under `web/src/guidance/` are original synthetic speech created for Riwaq with OpenAI Sound using a catalog voice. The clips contain ordinary instructions only. Each was trimmed from a single studio take, converted to mono at 24 kHz, encoded as MP3 and checked against the displayed English caption. No learner recordings, reciter voice, verses, or private voice samples went into generation. Review the words and associated audio together with a teacher before production use. A new lesson revision disables these cues until checked again.

| File | SHA-256 |
| --- | --- |
| `madd.mp3` | `c485f5d4d75da7ee159447c90eb501348a53ad4c6b6505fb8997b0b8d6310721` |
| `ghunnah.mp3` | `381578357768f282a166c0be4121cede7c27fc500a06741675fcdacbf25bd075` |

Arabic example speech stays on the device. The voice picker accepts only Arabic voices that the browser reports as local. Standard Arabic instructions include pronunciation marks. Egyptian coaching starts with captions when no Egyptian voice is installed. A learner can select another local Arabic voice or captions only. The choice stays in local browser settings per coaching language.

Use one authorized human recording per complete numbered ayah, starting at time zero and ending at the file boundary. Verify the reciter's qualifications, reading, word boundaries and playback rights manually. Keep authorization evidence and names of reviewers in a restricted location outside the workspace. The importer checks the operator's declarations, format and file identity. It cannot determine recitation correctness, authenticity or rights from a WAV header.

Prepare metadata-free little-endian PCM16 WAV, mono or stereo, 8–96 kHz, 250 ms to three minutes, maximum 32 MiB. Use a standard 44-byte header and no ancillary chunks. Compute the reviewed file's SHA-256. Copy this shape into a private declaration, replace the placeholders and set each flag to true only after its check.

```json
{
  "surah": 1, "ayah": 7,
  "reading": "Ḥafṣ ʿan ʿĀṣim", "path": "al-Shāṭibiyyah",
  "reciter": "<public reciter name>",
  "source": "https://example.invalid/replace-with-public-provenance",
  "rights": "<public playback permission and attribution>",
  "sha256": "<64 lowercase hex digits>",
  "authorizedForPlayback": false,
  "qualifiedReciterVerified": false,
  "wholeAyahVerified": false,
  "humanRecordingVerified": false
}
```

```sh
npx tsx scripts/import-reference.ts --import /path/outside/rights.json /path/outside/ayah.wav
npx tsx scripts/import-reference.ts --check
npm run build
```

Import writes a **public playback asset** under `web/public/references/` and public attribution, clip boundaries, hash and clip ID in `content/references.json`. The local asset directory is ignored by Git and copied to the web build. Keep local manifest changes with the corresponding assets. Never commit private rights records, signatures in source URLs, or learner files. Do not publish an asset unless its rights cover that use. Remove the entry, local WAV, built copies and any distributed caches on withdrawal. Recheck and rebuild after any change.
