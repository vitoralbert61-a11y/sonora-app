# Sonora para Android

App do Sonora, o player de música do servidor Umbrel.

## O que o app faz
- Usa a mesma tela do Sonora, que fica dentro do app e abre mesmo sem internet.
- Toca pelo **player nativo do Android**:
  - continua tocando com a tela desligada;
  - tem controles na notificação, na tela de bloqueio e no fone bluetooth;
  - pausa sozinho ao tirar o fone.
- Baixa músicas, álbuns, artistas e playlists para ouvir **offline** (aba **Baixadas**).
- Sem conexão com o servidor, mostra só as músicas baixadas.
- Tem **dois endereços** (⚙): o do servidor (ex.: `192.168.0.10:4600`) e um opcional para fora de casa (ex.: Tailscale `100.x.x.x:4600`). O app usa o que estiver respondendo. Na primeira vez, o app já abre a tela do endereço.
- Envia músicas do celular para o servidor (botão ⬆).
- Separa as músicas por **estilo** (Rock Clássico, Flashback, Funk, Phonk, Trap Nacional...) para a reprodução automática, os mixes e os chips de Gêneros. As músicas baixadas do YouTube vêm sem gênero, então o estilo sai da lista de artistas em `app/src/main/assets/web/estilos-artistas.js`: artista novo que tocar no estilo errado, é só colocar o nome dele lá.

## Como gerar o APK
A cada envio para a branch `main`, a aba **Actions** do GitHub roda **"Gerar APK"** sozinha. Também dá para rodar na mão em *Run workflow*.

Quando a execução ficar verde:
1. Abra a execução.
2. Baixe **Sonora-apk** em *Artifacts*.
3. Extraia o `.zip` e instale o `app-debug.apk`.

O APK de teste é assinado sempre com a mesma chave (`app/sonora.keystore`). Por isso as versões novas instalam **por cima** e mantêm os downloads. Essa chave está pública aqui, então **nunca** use para a Play Store.

## Arquivos
- `app/src/main/assets/web/` — a tela (a mesma do servidor, com o modo app ativado).
- `app/src/main/assets/web/estilos-artistas.js` — o estilo de cada artista.
- `MainActivity.java` — o WebView e a ponte entre a tela e o Android.
- `PlaybackService.java` — o player (ExoPlayer/Media3) e a notificação.
- `Server.java` — os endereços, o login e as chamadas ao servidor.
- `Downloads.java` — as músicas offline e o cache de capas.

## Meus estilos
No primeiro login cada pessoa escolhe os estilos de que gosta, entre os que existem na biblioteca (3 músicas ou mais; os de `BLOCKED_STYLES` não aparecem). Fica em `tastes` no `data.json` do usuário e muda em **Menu → Meus estilos**. O Início usa só esses estilos, e cada prateleira, mix e fila automática segue **um estilo só** (não existem mais estilos "vizinhos").

## Modo demonstração
Sem servidor, o app oferece **"Experimentar sem servidor"**: ele liga um servidor de mentira dentro do próprio app (`DemoServer.java`, só em 127.0.0.1) com 9 músicas de exemplo em `app/src/main/assets/demo/`. Playlists e gostos da demonstração ficam no celular; **"Sair da demonstração"** apaga tudo isso.

As músicas e as capas foram geradas por código (`tools/demo/synth.py` e `tools/demo/covers.py`), então não têm direitos de terceiros. Para refazer: gere os `.wav` e as capas, monte as pastas `Eletrônica/`, `Flashback/` e `Instrumental/` em mp3, rode o servidor com `MUSIC_DIR` nelas e salve o `/api/library` como `assets/demo/library.json`. No app, cada música vira `<id>.ogg` (Opus 44 kbps, metade do tamanho do mp3; acerte o campo `size`), e o campo `cover` aponta para a capa.

## Publicar na Play Store
A Play Store recebe um arquivo `.aab` assinado com uma **chave de upload** que fica só com você (fora do GitHub).

1. No PC (com Java instalado), crie a chave uma vez e guarde o arquivo e as senhas num lugar seguro:
   ```
   keytool -genkeypair -v -keystore sonora-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Gere o texto da chave em base64:
   - Linux/Mac: `base64 -w0 sonora-upload.jks > chave.txt`
   - Windows (PowerShell): `[Convert]::ToBase64String([IO.File]::ReadAllBytes("sonora-upload.jks")) > chave.txt`
3. No GitHub, em **Settings → Secrets and variables → Actions**, crie 4 secrets:
   - `SONORA_UPLOAD_KEYSTORE_B64`: o conteúdo de `chave.txt`
   - `SONORA_KEYSTORE_PASSWORD`: a senha do arquivo
   - `SONORA_KEY_ALIAS`: `upload`
   - `SONORA_KEY_PASSWORD`: a senha da chave
4. Rode **"Gerar APK"** em *Run workflow*. Além do APK, sai o artefato **Sonora-aab** (e a branch `aab`), que é o arquivo para enviar no Play Console.
5. No Play Console, deixe ativada a **Assinatura de apps do Google Play**: o Google guarda a chave final e a sua é só a de envio.

Antes de cada envio, aumente `versionCode` em `app/build.gradle`.

O app da loja tem outra assinatura, então não instala por cima do APK de teste: desinstale o de teste antes (os downloads dele se perdem).
