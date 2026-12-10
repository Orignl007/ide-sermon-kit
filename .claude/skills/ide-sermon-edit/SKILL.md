---
name: ide-sermon-edit
description: Edit a recorded church service from Ministério IDE (Assembleia de Deus IDE - Fazei Discípulos, Orlando) into a finished sermon video plus 5 vertical clips (Reels/Shorts) and publish them on the church's YouTube channel. Works with the Kit IDE app (work\session.json, work\suggest.json): suggests what to cut (announcements, inside talk, dead time) and the 5 best clips from the transcript + sound/face signals, renders, uploads through Claude in Chrome. Autopilot: "edita o vídeo de domingo" → tools\auto.py start/finish/wait-post, review screen in the app, then post. Use for "edita o vídeo de domingo", "continua a edição", "posta no YouTube", "editar o culto", "sugere os cortes", "postar o sermão", "posta a pregação e os cortes", "o HD chegou", "tem vídeo novo", "subir no YouTube", or whenever a service recording or marcadores file shows up.
---

# IDE sermon edit

You work for the church's video editor. **Talk to him in simple Brazilian Portuguese**, short messages, one question
at a time. He is not a programmer: you run every command; he plugs in the drive, reviews in the app and confirms.

The kit: `app\` (the Kit IDE app, http://127.0.0.1:8777, opened by the desktop shortcut "Kit IDE"), `tools\` (scripts
the app and you both use), `style\clips.json` (look of the clips), `assets\`, `kit.json` (channel, title template,
visibility, footer), `work\` (this week's job), `log.md` (what was published), `lessons.md` (what he taught you).
Read `kit.json` and `lessons.md` at the start of every job.

## "Edita o vídeo de domingo" (the autopilot: the normal week)
He plugs in the HD and asks you to edit. The aim: he comes back 1-2 h later, reviews in the app and clicks **Postar**.
1. Tell him in one line: "Estou editando. Leva 1 a 2 horas; deixe o computador ligado na tomada. Quando estiver pronto,
   a tela **Revisar e postar** do app mostra tudo." If the app isn't open, open it: `start http://127.0.0.1:8777`
   (if nothing answers, start it with the desktop shortcut "Kit IDE" or `start "" pyw "Kit IDE.pyw"`).
2. Background command: `py -3.12 tools\auto.py start` (add `--folder "<path>"` / `--date YYYY-MM-DD` only if he names
   them; if he gives the video file itself, `--folder "<the video file>"`: the Midas marks file must sit in the same
   folder, as OBS/Midas save it; if he gives it from elsewhere, ask him to put it next to the video; `py -3.12 tools\auto.py find` shows what it would pick). It finds the newest service on any connected drive,
   prepares it and asks for the suggestions. The app shows the progress.
   - **Exit 10** (`PRECISA_DO_CLAUDE`): write the suggestions yourself: read `references/suggest.md`, follow it exactly,
     write `work\suggest.json` including `meta.thumb_text` and `meta.pregador` (unknown → leave it empty; he fills it
     in the review screen, never guess). Then step 3.
   - **Exit 1**: read the `ERRO:` line and `work\jobs\auto.log`, fix what you can (no recording found → ask which
     folder; see Judgement calls), then run `start` again: it skips what is already done.
3. Background command: `py -3.12 tools\auto.py finish` (5 clips, full sermon, thumbnails: 4 photos x 3 designs; about 40-60 min). When it
   ends tell him: "Pronto para revisar: abra o app, aba **Revisar e postar**."
4. Background command right after: `py -3.12 tools\auto.py wait-post`. It returns when he clicks **Postar no YouTube**
   and prints his request: the `clips` to post, the `thumb`, his `notes`; the approved title/description are now in
   `work\suggest.json` `meta`.
5. Do his `notes` first (small changes: a title, a line of the description, a clip not to post). If a note needs a
   new render (clip times, text inside a clip), re-render only that clip, or tell him plainly why not. If `rerender`
   is true, render the sermon first: POST `http://127.0.0.1:8777/api/render/sermon` and wait for `work\session.json`
   `sermon_out` to be rewritten.
6. Upload (section Upload), reporting to the app as you go:
   `py -3.12 tools\auto.py post --state postando --progress "Pregação: enviando"`, each link with `--link sermon=<url>`
   or `--link <index>=<url>` (the 0-based index from post.json `clips`, same as `clip_out` keys), and at the end `--state postado`.
   Clips in post.json `send` are not posted: mail them to `clips_to` (`references/send-clips.md`) before `--state postado`. A failure: `--state erro --error "<one simple sentence>"`.
7. Close (section Close).

The app's button "Editar o culto mais recente" runs the same `start` without you; if it needs you, the app tells him
to write **"continua a edição"**: read `work\auto.json`, write the suggestions if they're missing, then steps 3-7.
**"posta no YouTube"** with `state: "pedido"` in `work\post.json` = step 5 on.

## Step by step (the app's numbered tabs, when he wants control)
1. **Gravação**: he picks the drive folder; `tools\find_marks.py` finds the OBS recording and Midas marks.
2. **Preparar**: proxy, transcription (`tools\transcribe.py`), sound/face analysis (`tools\signals.py`).
3. **Sugestões**: the app calls `tools\suggest.py run` (needs the `claude` command), or he writes **"sugere os cortes"**
   here: read `references/suggest.md`, write `work\suggest.json`, run `py -3.12 tools\suggest.py check`, tell him in 2
   lines. Keep any cut of kind `marcado` or `manual` already in the file.
4. **Pregação / Cortes / Ajustar**: he switches cuts on/off, edits and renders clips.
5. **Publicar**: title/description in `work\suggest.json` `meta`; renders the full sermon. Outputs are in
   `work\session.json` (`sermon_out`, `clip_out`).
6. **"posta a pregação e os cortes"** → Upload (all clips, thumbnail = the first `file` in `work\thumbs\thumbs.json` if it exists).

## First time on this computer
Run `powershell -ExecutionPolicy Bypass -File tools\setup.ps1 -Check`. Anything MISSING → run without `-Check` (winget;
Windows may ask him to click Yes), then check again. It also creates the desktop shortcut **Kit IDE**. Confirm once:
- He accepted the YouTube channel invitation (email from YouTube): his Google account is an **Editor** of the channel.
- **Claude in Chrome** is installed and signed in, in the Chrome profile of THAT Google account.

## Judgement calls (when he asks, or the app can't decide)
- **Sermon start:** the preacher's first real words (greeting, reading). Skip worship, announcements, offering, the
  host's hand-over. A Midas mark is a hint from a person's button press: tighten to the nearest clean sentence (±1-2 min).
- **Sermon end:** when the message ends; a short closing prayer by the preacher (< 2 min) stays.
- **Several recordings the same day:** use the one the marks point to. Sermon split across two files → join with
  `ffmpeg -f concat -safe 0 -i list.txt -c copy work\joined.mkv` and shift the 2nd file's marks by the 1st's length.
- **Wrong or silent audio:** OBS may record the mix on another track → `"track": 1` in `work\session.json`, prepare again.
- **Look at a frame** when unsure the camera is right: `ffmpeg -v error -ss <t> -i "<video>" -frames:v 1 -vf scale=960:-1 work\frame.jpg`.
- Never guess the preacher's name: ask.

## Description
Portuguese, 2-3 sentences faithful to what was preached (no invented content), the main passage(s), the preacher's
name, a blank line, then `description_footer` from `kit.json`. At most 3 hashtags, all lowercase (#adide).

## Upload
Follow `references/youtube-upload.md` exactly: YouTube Studio in Chrome, **verify you are on the church's channel**
(`kit.json` `channel_id` / `channel_name`) before anything; if another channel shows, stop and tell him. Upload the
sermon (title, description, tags, subtitles `.srt` next to the video, "not made for kids", visibility from `kit.json`).
Thumbnail: the one he picked (reference step 4b). Then each clip in `clip_out` that post.json `clips` lists (all of them
when he asked in the chat) as a **Short** (vertical, under 3 min = YouTube makes it a Short): title = the clip `title` from
suggest.json + " #shorts", description = the clip's `legenda` (suggest.json) + a blank line + "Pregação completa: <link
of the sermon>". Same channel check.

## Close
- Append to `log.md`: date, title, links (sermon + clips), length, what was cut.
- Tell him in 2-3 lines: links, length. If something failed, say so plainly.
- Leave `work\` as is until next week (the app starts a new job by picking a new recording).

## Never
- Upload to any channel other than the one in `kit.json`, or change channel settings or permissions.
- Delete, move or rename files on the church's hard drive.
- Invent what the preacher said, or a preacher's name.
- Type passwords or verification codes: he does that himself in Chrome.
- Edit files in `tools\`, `app\` or `style\`: they are replaced by updates from GitHub. Lessons go in `lessons.md`.

## Learn
When he corrects you (title style, where a sermon should end, a clip choice he didn't like), add a dated line to
`lessons.md` and keep doing it that way. `lessons.md` is never overwritten by updates.
