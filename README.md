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
2. Abra o app Claude → aba **Code** → nova sessão (qualquer pasta, por exemplo Downloads) e escreva:
   **"instala o kit deste zip: Downloads\Kit IDE.zip"** (ou arraste o .zip para a conversa).
   O Claude faz o resto: cria a pasta `Kit IDE` na sua pasta de usuário (`C:\Users\<você>\Kit IDE`, fora do OneDrive), instala os programas e cria o atalho **Kit IDE**
   na área de trabalho. Leva uns 20–30 minutos. Enquanto isso:
   - se o Windows pedir, clique **Sim**;
   - embaixo da caixa de mensagem do Claude, mude o modo de permissões para **Auto** (assim a edição da noite não
     para esperando você); se ainda pedir permissão para um comando, escolha **Sempre permitir**.
3. Só você pode fazer (o Claude te pede na hora certa, uma de cada vez):
   - entrar no **Chrome** com a conta Google que pode subir vídeos no canal, e **aceitar o convite de Editor**
     (e-mail do YouTube);
   - instalar a extensão **Claude in Chrome** (https://claude.ai/chrome) e entrar com sua conta do Claude;
   - deixar a extensão usar o **studio.youtube.com** quando ela perguntar.

Guia com imagens: abra `COMO-COMECAR.html` nesta pasta.

## Toda semana
1. Conecte o HD com a gravação do culto (ou tenha o vídeo e o arquivo de marcações do Midas na mesma pasta).
2. No Claude (de preferência numa conversa aberta na pasta **Kit IDE**), escreva: **"edita o vídeo de domingo"**
   (ou "edita este vídeo: <caminho do vídeo>"). Pode sair: em 1 a 2 horas ele acha a gravação, corta a pregação,
   faz os 5 cortes e 3 miniaturas. Deixe o notebook **na tomada**.
   (O botão **Editar o culto mais recente** do app prepara tudo sozinho, mas para escolher os cortes ele precisa do
   Claude: o app vai pedir para você escrever **"continua a edição"** no Claude.)
3. Abra o **Kit IDE** → **Revisar e postar**:
   - assista a pregação; à direita, o que foi tirado. Clique para ouvir; se devia ficar, **Restaurar**;
   - desmarque algum corte que não deve ser postado ("Ajustar" abre o editor do corte);
   - confira pregador, título e descrição, escolha a miniatura e, se quiser, escreva uma mudança para o Claude.
4. Clique **Postar no YouTube**. O Claude faz as mudanças, renderiza de novo se você restaurou algo e posta pelo
   Chrome. O app mostra o andamento e os links. Na primeira vez o Chrome pergunta se o YouTube pode acessar
   "dispositivos na rede local": clique **Permitir**.

Quer controle passo a passo? As abas 1–6 do app (Gravação, Preparar, Pregação, Cortes, Ajustar, Publicar) continuam lá.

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
| `INSTALAR.md` | Instruções de instalação para o Claude |
| `update.py` | Atualização automática pelo GitHub (seus arquivos `work\`, `kit.json`, `log.md`, `lessons.md` ficam) |
