# Kit de edição das pregações — Ministério IDE

Com este kit, você edita o culto gravado e posta no YouTube da igreja (**Assembleia de Deus IDE-Fazei Discípulos**):
a **pregação completa** e **5 cortes verticais** para Reels, Shorts e TikTok. Tudo num app simples, o **Kit IDE**,
com o Claude fazendo o trabalho pesado.

## O que o kit faz
1. Acha a gravação do culto no HD e as marcações do Midas ("Início do sermão" / "Fim do sermão").
2. Transcreve a pregação e analisa o som e a imagem: onde o pregador fala mais forte, onde a igreja reage
   (amém, palmas, risos), onde ele aparece na tela.
3. O Claude sugere **o que tirar** da pregação (avisos, assuntos internos, tempo morto, piadas da casa) e
   **os 5 melhores trechos** para cortes. Você revisa tudo no app: liga, desliga, ajusta.
4. Gera os cortes verticais: tira as pausas, segue o rosto do pregador, texto palavra por palavra com 2-3 palavras
   em destaque e um cartão com a frase mais forte. Sem tela final (prende mais quem assiste); o convite fica na legenda do post.
5. Renderiza a pregação completa em 1080p com a vinheta do IDE no começo e no fim, e legenda (.srt).
6. O Claude posta a pregação e os cortes (como Shorts) no canal.

## Instalar (uma vez só)
1. Assine o **Claude** (plano Pro ou maior) e instale o app **Claude para Windows**: https://claude.ai/download
2. Instale o **Google Chrome** e a extensão **Claude in Chrome** (https://claude.ai/chrome). Entre na extensão com a
   mesma conta do Claude.
3. No Chrome, entre na **sua conta Google** (a que recebeu o convite do canal). Abra o e-mail do YouTube e **aceite o
   convite** de Editor do canal.
4. Descompacte este .zip numa pasta fixa, por exemplo `Documentos\Kit IDE`.
5. Abra o app Claude → aba **Code** → nova sessão → escolha a pasta `Kit IDE`.
6. Escreva: **"Primeira vez: prepara o computador."** O Claude instala Python, ffmpeg e os programas de transcrição e
   imagem (o Windows pode pedir para você clicar em "Sim"), e cria o atalho **Kit IDE** na área de trabalho.

## Toda semana
1. Conecte o HD com as gravações e abra o **Kit IDE** (atalho na área de trabalho). Ele se atualiza sozinho.
2. **Gravação:** escolha a pasta do HD → Procurar → "Usar esta gravação".
3. **Preparar:** "Preparar tudo" (uns 5–20 min). Depois "Pedir sugestões". Se o app pedir, abra o Claude na pasta
   `Kit IDE` e escreva **"sugere os cortes"**.
4. **Pregação:** confira o que vai sair. Clique num item para assistir; desligue o que deve ficar. Dá para marcar
   cortes seus e acertar o começo e o fim.
5. **Cortes:** assista os 5 trechos, ajuste título ou tempo, "Gerar cortes marcados".
6. **Publicar:** confira título e descrição → "Renderizar pregação completa".
7. No Claude, escreva **"posta a pregação e os cortes no YouTube"**. Na primeira vez o Chrome pergunta se o YouTube
   pode acessar "dispositivos na rede local": clique **Permitir**. No fim ele te manda os links.

## Bom saber
- Uma pregação de 1 hora leva mais ou menos: 10–20 min para preparar, 30–60 min para renderizar, 1–2 min por corte,
  10–30 min para subir. Deixe o notebook **na tomada**.
- Os vídeos prontos ficam em `Vídeos\Sermoes IDE`. O kit **nunca apaga nada do HD** da igreja.
- O Claude nunca digita senha: se o Google pedir login ou código, você mesmo digita.
- Se ele errar algo (título, onde termina a pregação, um corte ruim), corrija. Ele anota em `lessons.md` e não repete.
- Para mudar vinheta, estilo do título, Público/Não listado ou o rodapé da descrição: peça ao Claude ou edite `kit.json`.
- O visual dos cortes (legenda, cores, título) vem de `style\clips.json` e chega pelas atualizações.

## O que tem no kit
| Pasta/arquivo | O que é |
|---|---|
| `Kit IDE.pyw` | Abre o app (o atalho da área de trabalho aponta para ele) |
| `app\` | O app Kit IDE (abre no navegador, só no seu computador) |
| `tools\` | Programinhas: marcações, transcrição, análise, sugestões, cortes, render, upload |
| `style\clips.json` | Visual dos cortes verticais |
| `.claude\skills\ide-sermon-edit\` | As instruções completas para o Claude |
| `kit.json` | Configurações: canal, vinheta, título, visibilidade, rodapé |
| `assets\` | Vinheta, logo, fontes |
| `update.py` | Atualização automática pelo GitHub (seus arquivos `work\`, `kit.json`, `log.md`, `lessons.md` ficam) |
