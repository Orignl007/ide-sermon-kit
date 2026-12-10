# Installing the kit (instructions for Claude)

The editor gave you this kit's zip and wrote something like **"instala o kit deste zip"**. Do all of it yourself; talk
to him in short, simple Brazilian Portuguese, one thing at a time. He is not a programmer.

1. **Unzip** into his user folder, NOT Documents (OneDrive often syncs Documents and would upload GBs of video every
   week). The zip already holds a `Kit IDE` folder, so extract INTO `$env:USERPROFILE`:
   `Expand-Archive -Force -Path "<zip>" -DestinationPath "$env:USERPROFILE"` → `<kit>` = `%USERPROFILE%\Kit IDE`. If a kit
   is already there, extract to a temp folder and copy over it, keeping its `work\`, `kit.json`, `log.md` and
   `lessons.md`. An older kit in Documents (`[Environment]::GetFolderPath('MyDocuments')`\Kit IDE): close the app, move
   that whole folder to `%USERPROFILE%\Kit IDE` first, then update it the same way (setup fixes the shortcut).
2. **Install the programs**, as a background command: `powershell -ExecutionPolicy Bypass -File "<kit>\tools\setup.ps1"`.
   First tell him: "Vou instalar os programas (uns 20-30 min). O Windows pode pedir para você clicar em **Sim**; e se eu
   pedir permissão para um comando, escolha **Sempre permitir**. Melhor ainda: embaixo da caixa de mensagem, mude o modo
   de permissões para **Auto**; assim eu não paro no meio da edição esperando você." It installs Python, ffmpeg, Node, transcription (and
   its 0.5-1.6 GB model), the clip engine, Chrome if missing, the desktop shortcut **Kit IDE**, and a small `kit-ide`
   skill so any new Claude conversation finds the kit. npm's "allow-scripts … esbuild" warnings are harmless.
   Then run it again with `-Check` until `ALL GOOD`. Python/Node installed just now aren't on this terminal's PATH:
   running setup once more refreshes it.
3. **Open the app:** `start "" "<kit>\Kit IDE.pyw"`. It opens http://127.0.0.1:8777 on **Revisar e postar**. Check it answers.
4. **What only he can do** (ask one at a time, wait for each, check each):
   1. **Chrome signed in to the Google account that can upload** to the church channel (the one invited as **Editor**).
      If he hasn't accepted the invitation yet: the email from YouTube → **Aceitar**. Check later in step 5.
   2. **Claude in Chrome** extension: https://claude.ai/chrome → **Usar no Chrome** (older store pages: "Adicionar ao Chrome") → **Adicionar extensão** → sign in with his Claude account.
      Check it's connected: load the Chrome tools (`list_connected_browsers` / `tabs_context_mcp`); a tab list = OK.
   3. When the extension asks to act on **studio.youtube.com**: allow it.
5. **Check the channel** (no upload): open `https://studio.youtube.com/channel/<kit.json channel_id>` in a new Chrome tab
   and read the channel name (`#entity-name`). It must be `kit.json` `channel_name`. Another channel or "no access" →
   he must accept the invitation or switch account (avatar → Trocar de conta). Close the tab.
6. **Done.** Tell him: "Pronto! Toda semana: conecte o HD (ou me mande o vídeo e o arquivo de marcações) e escreva
   **edita o vídeo de domingo**. Em 1 a 2 horas está tudo na tela **Revisar e postar** do app. Na primeira postagem o
   Chrome vai perguntar sobre **rede local** no YouTube: clique **Permitir**." From now on in this conversation, follow
   `<kit>\.claude\skills\ide-sermon-edit\SKILL.md` and run every command from the kit folder.

If something fails: say what in one sentence, fix it if you can (winget missing → "App Installer" from the Microsoft
Store; no internet → wait), never type passwords or codes for him.
