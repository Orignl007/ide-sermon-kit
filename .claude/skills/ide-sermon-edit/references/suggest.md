# Suggestions: what to cut from the sermon, and the 5 clips

Input: `work/culto.sheet.txt` (made by `tools/signals.py`). Each line has the time, the loudness compared
with the sermon's average, pace, pauses, `REAÇÃO` (the church responded: amém, palmas, risos) and whether
the preacher's face is on screen, then the words. Read the WHOLE sheet before choosing anything.

Output: `work/suggest.json`, exactly this shape (times in SOURCE seconds: the sheet shows H:MM:SS for reading; take exact seconds from `work\culto.json` segment `start`).
The transcript runs 2 min before and after the Midas marks (`work\session.json` from/to) so you can see the host's
hand-over (the preacher's name) and the closing prayer; `sermon.from/to` may move into that margin:

```json
{
  "sermon": {"from": 2472.0, "to": 5103.5},
  "cuts": [
    {"from": 2600.0, "to": 2655.0, "kind": "aviso", "why": "Avisos da semana e oferta, não é a pregação", "on": true}
  ],
  "clips": [
    {"from": 3010.2, "to": 3068.9, "title": "Deus não desistiu de você", "why": "Clímax: frase forte, igreja reagiu", "score": 9, "on": true,
     "enfase": ["desistiu", "você"], "cartoes": [{"from": 3041.0, "to": 3043.0, "text": "ele não *desistiu.*"}],
     "radio": [{"from": 3030.2, "to": 3032.0}],
     "legenda": "você achou que ele tinha desistido?

manda pra alguém que precisa ouvir isso.

#adide #pregação #fé"}
  ],
  "hook": {"from": 3116.4, "to": 3129.0, "why": "A frase que prende: 'não é só para o pastor... é para toda a igreja'",
           "enfase": ["pastor", "toda"], "cartoes": []},
  "meta": {"tema": "", "pregador": "", "texto_base": "", "titulo": "", "descricao": "", "tags": [], "thumb_text": ""}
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
Engagement decides everything here. The full rules are in the Editor's guide `video-church-sermon-clips`; this is the
part you need:

Pick 5 (best first), each 30–90 s, **under 60 s when the idea fits**:
1. **The hook is the first sentence, heard at second 0.** It is a question or claim aimed at "você" ("Qual foi a última
   vez que você…?", "Você não é todo mundo"), a dare, or the start of a story with a payoff. If the strongest line
   comes later, START the clip there. Never start with "e", "então", "porque", "ok", "aleluia", a greeting, or in
   the middle of a thought.
2. **It ends on the most quotable line** (12 words or fewer, a conclusion, the punchline, the verse). Choose the
   last line first. Nothing after it: the clip stops on that word (there is no outro). Never end on a question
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

`title` = the clip's name and file name (max 6 words, Portuguese, no emoji, no clickbait lies). It is not drawn on the
video (no title box: the spoken hook does that job).
`enfase` = 2–3 single words from the clip's own speech (the ideas: "discernimento", "palavra", "diferente"). They show
big, in the accent colour, the first time they are said. Never connectors ("que", "de") or "Deus/Jesus" every time.
`cartoes` = 1 (at most 2) punch cards: the most quotable phrase of the clip, ≤5 words, lowercase, exactly as he says it.
`from`/`to` = the source seconds while he says it (0.7–3 s). The screen goes dark with the phrase big; his voice keeps going.
Put the *key words* of the card between asterisks: they show huge in the serif ("você não é *todo mundo.*").
`radio` = optional, at most 1: a line where he voices someone else (a member's excuse "mas, pastor…", God's words "eu
já tenho a resposta", a quote). `from`/`to` = source seconds of that line. It turns black and white with a radio voice.
`flash` = optional, up to 3 source times `{"from": s}` for white flash transitions on the biggest turns. Leave it out and
the kit picks the 2 biggest sentence turns itself.
`legenda` = the post caption: line 1 the hook as a question or claim, a blank line, one call to action
("salva pra lembrar", "manda pra alguém que precisa ouvir isso", "comenta amém se…" only when honest), then 3–6
lowercase hashtags. The CTA lives here, never in the video.
`score` 1–10 = how sure you are it works alone.

## The opening hook (`hook`)

The full sermon on YouTube opens with its most gripping moment, BEFORE the intro (16:9, word captions,
punch-ins, a flash, cinematic music, a hit going into the intro; no B&W, no radio voice). Pick ONE moment that
makes a stranger stay: a build that lands ("não é só para o pastor… não é só para os líderes… é para toda a
igreja!"), a bold claim, a question that stings. A complete thought, ends on its strongest word; starts on a fresh
sentence. As long as the moment needs: a punchy line 8-12 s, a build that lands 20-25 s (never past 25 s; cut at
25). Don't pad a short line, don't cut a build before it lands. From the kept sermon (not inside a cut); it may overlap a clip, but prefer a
different line from clip 1 so the video and the Short don't open the same. `enfase`: 1-2 key words; `cartoes`
rarely (a hook is fast). No `hook` → the first 15 s of the first clip.

## Meta

`tema` (the message in 3–6 words), `pregador` (the name as said in the service or the host's hand-over; never guess:
empty if unsure, he fills it in the review screen), `texto_base` (main verse, e.g. "João 3:16"),
`titulo` from `kit.json` `title_template` (no preacher name: drop that part, e.g. "Discernir o corpo do Senhor | AD IDE Orlando";
the review screen rebuilds it when he types the name), `descricao` = 2–3 sentences in the preacher's spirit + the verse + the
footer from `kit.json`; `tags` from `kit.json` plus 3–5 about the theme.
`thumb_text` = the thumbnail words: 2–5 words, the theme as a punch ("Discernir o *corpo* do Senhor"); the `*word*`
between asterisks is drawn in yellow. `tools\thumb.py` uses it (falls back to `tema`).

After writing the file, run `py -3.12 tools\suggest.py check` (it validates and fixes overlaps) and tell the editor to
review in the app.
