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
- Tem **dois endereços** (⚙): o de casa (`192.168.0.249:4600`) e o do Tailscale (`100.x.x.x:4600`). O app usa o que estiver respondendo.
- Envia músicas do celular para o servidor (botão ⬆).
- Separa as músicas por **estilo** (Rock Clássico, Flashback, Funk, Phonk, Trap Nacional...) para a reprodução automática, os mixes e os chips de Gêneros. As músicas baixadas do YouTube vêm sem gênero, então o estilo sai da lista de artistas em `app/src/main/assets/web/estilos-artistas.js`: artista novo que tocar no estilo errado, é só colocar o nome dele lá.

## Como gerar o APK
A cada envio para a branch `main`, a aba **Actions** do GitHub roda **"Gerar APK"** sozinha. Também dá para rodar na mão em *Run workflow*.

Quando a execução ficar verde:
1. Abra a execução.
2. Baixe **Sonora-apk** em *Artifacts*.
3. Extraia o `.zip` e instale o `app-debug.apk`.

O APK é assinado sempre com a mesma chave (`app/sonora.keystore`). Por isso as versões novas instalam **por cima** e mantêm os downloads.

## Arquivos
- `app/src/main/assets/web/` — a tela (a mesma do servidor, com o modo app ativado).
- `app/src/main/assets/web/estilos-artistas.js` — o estilo de cada artista.
- `MainActivity.java` — o WebView e a ponte entre a tela e o Android.
- `PlaybackService.java` — o player (ExoPlayer/Media3) e a notificação.
- `Server.java` — os endereços, o login e as chamadas ao servidor.
- `Downloads.java` — as músicas offline e o cache de capas.
