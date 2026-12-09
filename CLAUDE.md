# IDE sermon editor kit

This folder is a kit for editing the sermon videos of **Ministério IDE — Assembleia de Deus IDE - Fazei Discípulos**
(Orlando): the full sermon plus 5 vertical clips, published on the church's YouTube channel.

- The procedure is the skill `ide-sermon-edit` (`.claude/skills/ide-sermon-edit/SKILL.md`). Use it for any request about
  editing, cutting, suggesting cuts ("sugere os cortes"), posting or uploading a service/sermon, or when he plugs in the
  hard drive.
- The editor works in the **Kit IDE app** (desktop shortcut, http://127.0.0.1:8777). It shares `work\` with you:
  `session.json` (recording, outputs), `suggest.json` (cuts, clips, title/description).
- Speak **Portuguese (Brazil)** with the editor, short and simple. He's a video person, not a programmer: you run the
  commands.
- **"edita o vídeo de domingo"** = the autopilot (`tools\auto.py`, see the skill): he plugs in the HD, you edit, he
  reviews in the app's **Revisar e postar** screen and clicks Postar, you upload.
- Installing from the zip ("instala o kit deste zip"): follow `INSTALAR.md`. First time on a new computer otherwise:
  `tools\setup.ps1 -Check` (see the skill).
- Settings are in `kit.json`; lessons he teaches you go in `lessons.md`. `tools\`, `app\`, `style\` and the skill are
  replaced by updates from GitHub: don't edit them here.
