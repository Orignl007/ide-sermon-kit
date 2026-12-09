# Mailing clips to the finishing editor (Gmail in Chrome)

When post.json `send` lists clip indexes, those clips go by e-mail to `clips_to` (another editor adds music and the
finish). He chose this on the review screen; clicking the button is his OK to send. Send ONLY to `clips_to`, only
the files in `clip_files` for those indexes. Clips are 20-45 MB each, so Gmail turns them into Google Drive links:
that is expected.

1. Serve the files: put them in `work\mail\` (hard links, like the upload), then as a background command
   `py -3.12 tools\localserve.py "work\mail" 8766`.
2. New Chrome tab → `https://mail.google.com/mail/u/0/#inbox?compose=new`. Check the signed-in account is the
   editor's (the avatar's e-mail). Not signed in → he signs in himself.
3. Fill the compose window (read_page/find for the fields): **To** = `clips_to`; **Subject** =
   `Cortes para editar · <tema> · <date>`; **Body** (pt-BR, short):
   `Oi! Seguem os cortes da pregação de <date> (<pregador>) para colocar música e finalizar.` then one line per clip:
   `<NN> · <title> — <legenda first sentence>`, and `Enviado pelo Kit IDE.`
4. Attach each file with the same fetch → DataTransfer trick as the YouTube upload, on the compose window's file
   input (`document.querySelectorAll('input[type=file]')`, the one inside the open compose dialog), port 8766.
   Poll until every attachment shows (Drive chips for big files). First time: Chrome asks about the **local
   network** for mail.google.com → he clicks **Permitir**.
5. Send. If Gmail asks about Drive sharing ("os destinatários não têm acesso"), choose that the recipient
   can view (or "Qualquer pessoa com o link") and send.
6. Report: `py -3.12 tools\auto.py post --link email="<clips_to> (N cortes)"`. Close the tab; stop the server.

If attaching fails twice: upload the files to drive.google.com in the same way, share them with `clips_to` as viewer,
and send the links in the e-mail instead. Never send to anyone else, never from another account.
