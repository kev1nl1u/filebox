# Filebox

I file del server, dal telefono: PWA privata su https://files.lkev.in per sfogliare, leggere, modificare,
caricare, scaricare, spostare ed eliminare (con cestino) tutto ciò che l'utente `ubuntu` può toccare.

## Come è fatta

- `server/`: Node 22, nessuna dipendenza a runtime. API JSON su `/api/*`, file statici da `public/`.
- `client/`: JS senza framework + CodeMirror 6, compilato da esbuild in `public/` (`npm run build`).
- Tre temi (Quaderno, Metropolitana, Standard), chiaro/scuro, scelti in Impostazioni e salvati sul server.
- Pagina Server (`/server`): CPU, RAM, rete e disco dell'ultima ora, servizi systemd, container Docker e
  processi. Il server campiona ogni 2 secondi anche a pagina chiusa e tiene l'ultima ora in memoria (si azzera
  se Filebox riparte); servizi e processi si misurano solo mentre qualcuno guarda.
- Sistema visivo: `DESIGN.md`. Prodotto: `PRODUCT.md`.

## Sicurezza

- Login: lo stesso Google di deemix e musica (oauth2-proxy via `forward_auth` in Caddy). Caddy scarta gli
  header d'identità mandati dal client prima di chiedere a oauth2-proxy.
- L'app ricontrolla l'email contro lo stesso file di oauth2-proxy
  (`~/music-stack/oauth2-proxy/authenticated-emails.txt`), riletto quando cambia.
- Ascolta solo su `/run/filebox.sock` (systemd, `ubuntu:caddy`, 0660): niente porta TCP, niente accesso da
  PHP/`www-data` o dai container.
- API: solo dalla stessa origine (`Sec-Fetch-Site`, `Origin`, header `X-Filebox`), mai in cache (`no-store`).
  I file aperti direttamente girano in sandbox CSP; HTML e SVG non vengono mai eseguiti.
- Ogni modifica finisce in `~/.local/state/filebox/audit.log` (chi, da dove, cosa).
- Pagina Server: legge `/proc` e i cgroup, parla con Docker su `/var/run/docker.sock` (ubuntu è nel gruppo
  docker). Da lì si terminano solo i processi di ubuntu e si avviano, riavviano o fermano i container; i
  servizi di root restano da guardare. Il container `oauth2-proxy` si può solo riavviare: fermarlo chiuderebbe
  fuori anche Filebox. Ogni azione finisce nell'audit log.
- Gira come `ubuntu`: i file di root sono in sola lettura. Chi entra in Filebox può comunque fare tutto
  quello che può fare `ubuntu` (che ha sudo): il login Google è l'unica porta, va protetto con la 2FA.

## Dati

- Cestino: `~/.local/share/filebox/trash` (30 giorni, poi svuotato da solo).
- Caricamenti in corso: `~/.local/share/filebox/uploads` (pezzi da 8 MB, scartati dopo 24 h).
- Impostazioni: `~/.config/filebox/settings.json`.

## Operazioni

```sh
npm run build                      # dopo ogni modifica al client
sudo systemctl restart filebox     # dopo build o modifiche al server
journalctl -u filebox -f           # log
tail -f ~/.local/state/filebox/audit.log
```

Unit systemd e blocco Caddy di riferimento in `deploy/`.
