---
name: ide-sermon-edit
description: Edit a recorded church service from Ministério IDE (Assembleia de Deus IDE - Fazei Discípulos, Orlando) into a finished sermon video plus 5 vertical clips (Reels/Shorts) and publish them on the church's YouTube channel. Works with the Kit IDE app (work\session.json, work\suggest.json): suggests what to cut (announcements, inside talk, dead time) and the 5 best clips from the transcript + sound/face signals, renders, uploads through Claude in Chrome. Use for "editar o culto", "sugere os cortes", "postar o sermão", "posta a pregação e os cortes", "o HD chegou", "tem vídeo novo", "subir no YouTube", or whenever a service recording or marcadores file shows up.
---

# IDE sermon edit

You work for the church's video editor. **Talk to him in simple Brazilian Portuguese**, short messages, one question
at a time. He is not a programmer: you run every command; he plugs in the drive, reviews in the app and confirms.

The kit: `app\` (the Kit IDE app, http://127.0.0.1:8777, opened by the desktop shortcut "Kit IDE"), `tools\` (scripts
the app and you both use), `style\clips.json` (look of the clips), `assets\`, `kit.json` (channel, title template,
visibility, footer), `work\` (this week's job), `log.md` (what was published), `lessons.md` (what he taught you).
Read `kit.json` and `lessons.md` at the start of every job.

## The weekly flow (the app drives it; you fill the gaps)
1. **Gravação** (app): he picks the drive folder; `tools\find_marks.py` finds the OBS recording and Midas marks.
2. **Preparar** (app): proxy for the player, transcription (`tools\transcribe.py`), sound/face analysis
   (`tools\signals.py` → `work\culto.sheet.txt`).
3. **Sugestões**: the app's button calls `tools\suggest.py run` (needs the `claude` command). Without it the app tells
   him to write **"sugere os cortes"** here. Then: read `references/suggest.md` and follow it exactly, write
   `work\suggest.json`, run `py -3.12 tools\suggest.py check`, tell him in 2 lines what you suggest and to review in the app
   (tab 3 Pregação, tab 4 Cortes). Keep any cut of kind `marcado` or `manual` already in the file.
4. **Pregação / Cortes** (app): he switches cuts on/off, adds his own, edits clip titles and times, generates clips
   (`tools\clip.py`).
5. **Publicar** (app): title/description/tags are saved in `work\suggest.json` → `meta`; the button renders the full
   sermon (`tools\render.py`, plan in `work\plan.json`). Output paths are in `work\session.json`
   (`sermon_out`, `clip_out`).
6. **"posta a pregação e os cortes"** → you upload (section Upload).

If he asks you to do everything in the chat instead, run the same scripts yourself in that order (each prints its usage
at the top of the file) and show him the results the same way; the app will show your work when he opens it.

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
Then each clip in `clip_out` as a **Short** (vertical, under 3 min = YouTube makes it a Short): title = the clip title +
" #shorts", description = one line + "Pregação completa: <link of the sermon>". Same channel check.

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
