# Sermon thumbnail style (what `thumb.py` follows)

Studied 2026-12-09: 90 recent/top thumbnails, 76 of them real sermon thumbs (36 US: Elevation, Life.Church,
Gateway, VOUS, Passion, Hillsong, Transformation Church, Church of the Highlands, Bethel/Bill Johnson, Furtick,
T.D. Jakes; 40 BR: Lagoinha Alphaville, Hillsong São Paulo, ADVEC, AD Bueno, AD Camboriú, Jhonatan Carlos,
Camila Barros, Juliano Fraga, Osiel Gomes, Moisés Leopoldino, Daniel Santana, EBENEZER, Hernandes Dias Lopes...).

## What they share (counts out of the 76 sermon thumbs)
- **The preacher is always there** (75/76), waist-up, face ~20-28 % of the height, head in the top third,
  body running off the bottom edge. Usually mid-gesture or holding the mic.
- **Text one side, preacher the other**: text left / preacher right in 46/76 (US 23/36, BR 23/40).
- **Few words**: US median 4 (2-6), BR median 5 (2-8). The title is the sermon theme, not "full sermon".
- **ALL CAPS** in 62/76 (US 26/36, BR 36/40). Condensed heavy sans (Anton/Bebas look) is the top face
  (30/76), then wide heavy sans (22), then serif (14).
- **Huge type**: each line ~14-22 % of the height; the block fills 40-55 % of the width. At 320x180 the title
  is the only text that reads; names, taglines and logos turn to mush.
- **One accent**: a single word/line set apart in 26/76: by colour (yellow/gold most common in BR, 8/40) or,
  in modern US channels, by **style** (italic serif / script word inside caps: 7/36 - Gateway "Speak the
  *Blessing*", TC "Get a *Bigger* Pitcher", Life.Church serif titles).
- **Preacher's name** in 39/76: small tracked caps under the title or in a bottom corner. Church logo small
  in a corner (US 22/36, BR only 8/40).
- **Expression**: US = warm smile (19/36) or mid-sentence; BR = intensity (preaching, pointing, praying,
  20/40). Eyes closed / mouth mid-blink never.
- **Background**: US mostly cut-out preacher on series art or a flat colour (27/36); BR mostly the real stage
  photo, darkened and graded (25/40). **Colour-block panel** (flat panel left, photo right): Hillsong
  (both), VOUS - the calmest and clearest at mobile size.

## What the best BR performers do differently
The 1M+ view BR thumbs are the *clean* ones: Jhonatan Carlos 2.3M ("COMO VENCER BATALHAS ESPIRITUAIS", flat
teal gradient, white condensed caps), Jhonatan Carlos/AD Bueno 1.5M (dark stage, grey condensed text, smiling
preacher), Camila Barros 1.2M (teal grade, cream condensed caps), ADVEC/Raquel Lima 1.1M ("E DE REPENTE...",
dark teal, name tiny). The fire/glow/brush-stroke/AI-Jesus ones (15/40) do not outperform them.
We skip: fire and light rays, glows, outlines, brush strokes, red boxes, "A MELHOR PREGAÇÃO" clickbait.

## Rules for our builder
1. Preacher right, waist-up, face ~22-26 % of the height, looking at the camera or toward the title;
   prefer expressive frames (smile or open-mouth speaking, a hand in view), never a blink or a side profile.
2. 2-5 words, ALL CAPS condensed (Anton) on 1-4 lines, as big as fits (aim: cap height >= 13 % of the height);
   the text block stays inside the left ~52 %.
3. Exactly one accent word: yellow #F5C542, or (serif variant) Playfair Display Black Italic in warm cream
   (Instrument Serif is too thin to read at 320 px).
4. Name small, tracked caps, under the title; logo small, bottom-left. Both are allowed to vanish at 320 px.
5. Calm background: darken/desaturate the stage behind the preacher so slides and LED walls go quiet;
   no borders, glows, outlines or effects.
6. The 3 thumbs = 3 proven layouts, not 3 colours:
   - **Clássico** (Jakes / Furtick / ADVEC): dark graded photo, white caps, one yellow word.
   - **Serifa** (Gateway / Transformation Church / Life.Church): caps + the accent word in italic serif.
   - **Painel** (Hillsong / Hillsong São Paulo / VOUS): flat yellow panel left with dark caps, photo right.
7. Check every thumb at 320x180 (the contact sheet's bottom row): if the title doesn't read there, it's wrong.
