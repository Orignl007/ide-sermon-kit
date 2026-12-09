# Uploading to YouTube Studio through Claude in Chrome

Why this way: the Claude in Chrome `file_upload` tool only takes files up to 10 MB, and the Windows file picker
can't be driven. A sermon is 1-2 GB. So the video is served from this computer on 127.0.0.1 (local only, nothing
goes on the internet except to YouTube), and the Studio page fetches it and drops it into its own upload box.

Load the Chrome tools in ONE ToolSearch call first:
`select:mcp__claude-in-chrome__tabs_context_mcp,mcp__claude-in-chrome__tabs_create_mcp,mcp__claude-in-chrome__navigate,mcp__claude-in-chrome__computer,mcp__claude-in-chrome__javascript_tool,mcp__claude-in-chrome__find,mcp__claude-in-chrome__read_page,mcp__claude-in-chrome__tabs_close_mcp`

## 1. Serve the folder (background)
Put ONLY the files to upload in a folder, e.g. `work\up\` (hard link, no copy:
`New-Item -ItemType HardLink -Path work\up\v.mp4 -Target "<render>"` — same drive only; otherwise point the server
at the render's folder). Then, as a background command:
`py -3.12 tools\localserve.py "<folder>" 8765`

## 2. Open Studio on the RIGHT channel
- New tab → `https://studio.youtube.com/channel/<channel_id from kit.json>/videos/upload?d=ud`
- Check the channel before anything (javascript_tool):
  `({chan: document.querySelector('#entity-name')?.textContent?.trim(), input: !!document.querySelector('input[name=Filedata]')})`
  `chan` must match `channel_name` in kit.json. If it doesn't, or Studio says it has no access: STOP. Tell the editor
  to switch channel (avatar → Switch account) or sign in with the account that got the invitation. Never upload to
  another channel.
- Not signed in → ask him to sign in himself. Never type passwords or codes.

## 3. Drop the file in (background promise, then poll)
The fetch of a big file takes longer than one tool call, so start it and poll:
```js
window.__st = 'fetching';
(async () => {
  try {
    const r = await fetch('http://127.0.0.1:8765/v.mp4');
    const b = await r.blob();
    const f = new File([b], 'TITLE.mp4', {type: 'video/mp4'});   // file name = first title, fixed in step 4
    const dt = new DataTransfer(); dt.items.add(f);
    const inp = document.querySelector('input[name=Filedata]');
    inp.files = dt.files; inp.dispatchEvent(new Event('change', {bubbles: true}));
    window.__st = 'dropped ' + Math.round(b.size / 1e6) + ' MB';
  } catch (e) { window.__st = 'error ' + e; }
})();
```
Poll `window.__st` every ~20 s until it says `dropped`.
- **The first time, Chrome asks "allow access to devices on your local network"** for studio.youtube.com. The editor
  must click **Allow** himself. Tell him before you start.
- Chrome keeps a copy of the file in memory/C: until the page reloads: reload Studio after each upload.

## 4. Fill the details (dialog page "Details")
Use `find`/`read_page` to get refs, then click and type (the title and description boxes are contenteditable
`#textbox` elements: select all and type over).
- Title: the approved title (max 100 characters).
- Description: the approved description.
- "Show more" → Tags: `kit.json` tags plus 2-3 from the sermon (theme, book of the Bible, preacher).
- Audience: "No, it's not made for kids" (`tp-yt-paper-radio-button[name=VIDEO_MADE_FOR_KIDS_NOT_MFK]`).
- Language (under Show more): Portuguese, if offered.

## 4b. Thumbnail (the sermon only)
The picked file is `work\thumbs\<post.json "thumb">` (1280x720 JPG, under 2 MB). Serve it like step 1 (hard link it
into the same `work\up` folder) and drop it into the thumbnail file input with the step 3 trick
(`type: 'image/jpeg'`); the input is the one under the "Thumbnail" heading:
`document.querySelector('ytcp-thumbnails-compact-editor-uploader input[type=file]') || document.querySelector('input[type=file][accept*=image]')`.
Check the preview shows it. Greyed out or "feature not available" = the channel isn't verified for custom thumbnails
(only the channel owner can turn that on, once, at youtube.com/verify): skip it, YouTube picks a frame, and say so in
the closing message.

## 5. Video elements → Subtitles (optional)
If "Add subtitles" is there: Upload file → "With timing" → the `.srt` next to the render (serve it the same way and
drop it into the file input that appears, as in step 3, with `type: 'text/plain'`). If this step fights you, skip
it; YouTube makes automatic subtitles anyway. Not worth more than a few minutes.

## 6. Visibility + publish
`#next-button` until the Visibility page → click the radio for `kit.json` `visibility`
(`tp-yt-paper-radio-button[name=PUBLIC]`, `UNLISTED` or `PRIVATE`). Wait until the progress text no longer says
"Uploading" (checks can keep running, that's fine), then `#done-button` (says Publish / Save). Read the video link
from the dialog that follows (`https://youtu.be/...`) and close it.

Tell the app at each stage: `py -3.12 tools\auto.py post --state postando --progress "<what is happening>"`, and
each link as soon as you have it: `--link sermon=<url>`, clips `--link <clip number from post.json>=<url>`.

## 7. Check
Open the link: plays, right title, intro at the start. Stop the local server (and remove the hard link).
All done: `py -3.12 tools\auto.py post --state postado`.
