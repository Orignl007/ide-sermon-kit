# Suggestions: what to cut from the sermon, and the 5 clips

Input: `work/culto.sheet.txt` (made by `tools/signals.py`). Each line has the time, the loudness compared
with the sermon's average, pace, pauses, `REAÇÃO` (the church responded: amém, palmas, risos) and whether
the preacher's face is on screen, then the words. Read the WHOLE sheet before choosing anything.

Output: `work/suggest.json`, exactly this shape (times in SOURCE seconds, as in the sheet):

```json
{
  "sermon": {"from": 2472.0, "to": 5103.5},
  "cuts": [
    {"from": 2600.0, "to": 2655.0, "kind": "aviso", "why": "Avisos da semana e oferta, não é a pregação", "on": true}
  ],
  "clips": [
    {"from": 3010.2, "to": 3068.9, "title": "Deus não desistiu de você", "why": "Clímax: frase forte, igreja reagiu", "score": 9, "on": true}
  ],
  "meta": {"tema": "", "pregador": "", "texto_base": "", "titulo": "", "descricao": "", "tags": []}
}
```

## Cuts in the full sermon (`cuts`)

The full sermon on YouTube is for people OUTSIDE the church too. Suggest cutting a stretch when it is:

| kind | what | default `on` |
|---|---|---|
| `aviso` | announcements, offering, events, "next Sunday…", birthdays | true |
| `igreja` | inside talk: names of members, "irmão Fulano que está aí atrás", jokes about people in the room, technical problems ("liga o microfone"), asking people to sit or stand | true |
| `fora` | long tangent that leaves the theme and comes back | false (ask) |
| `piada` | a joke that only works in the room | false (ask): many jokes are part of the preaching; suggest only when it needs context from the room |
| `pausa` | dead time: song/prayer of someone else, long silence, waiting | true |

Rules:
- Never cut Bible reading, the main argument, the call/appeal at the end, or a prayer by the preacher.
- Cut on sentence boundaries: `from` = start of the first segment to remove, `to` = start of the first segment to keep.
- Fewer, bigger cuts beat many small ones. Don't suggest cuts shorter than 8 s (except `igreja`).
- `why` in Portuguese, one short line the editor can judge without playing it.

## The 5 clips (`clips`)

Vertical clips (Reels / Shorts / TikTok) for people who never heard this preacher. Each one must work ALONE.

Pick 5 (best first), each 30–90 s:
1. **Starts strong.** The first sentence is a hook: a question, a strong statement, the start of a story. Never start
   with "e", "então", "porque", "ok", or in the middle of a thought.
2. **Ends complete.** The last sentence lands the point (a conclusion, the punchline, the verse). Never end on a question
   that the next minute answers.
3. **One idea.** Someone who saw nothing else understands it.
4. **Signals help but don't decide:** `+dB` and `REAÇÃO` mark the moments of strength; the words decide.
   A loud stretch of announcements is not a clip.
5. **Face on screen** (`rosto`) for most of it; avoid stretches marked `sem-rosto` (slides, wide shots).
6. Prefer: the central truth of the message, a personal story with a lesson, a verse explained in one breath,
   the appeal/climax, a sentence people will want to share.
7. Avoid: inside jokes, names of members, money/offering, anything that only makes sense in the room.
8. Clips must not overlap each other and must not fall inside a cut.
9. **Midas clip marks** (`midas_clips` in marks.json): someone in the booth pressed "Clipe" at that moment. Always
   build one of the 5 clips around each of them (stretch it to 30–90 s on sentence edges so it works alone), unless
   it truly can't stand alone: then say why in that clip's `why`.

`title` = the hook text shown on top of the clip for 3 s: max 6 words, Portuguese, no emoji, no clickbait lies.
`score` 1–10 = how sure you are it works alone.

## Meta

`tema` (the message in 3–6 words), `pregador` (ask the editor if not said), `texto_base` (main verse, e.g. "João 3:16"),
`titulo` from `kit.json` `title_template`, `descricao` = 2–3 sentences in the preacher's spirit + the verse + the
footer from `kit.json`; `tags` from `kit.json` plus 3–5 about the theme.

After writing the file, run `py tools\suggest.py check` (it validates and fixes overlaps) and tell the editor to
review in the app.
