// No room data, credentials or profile names are rendered by this local indicator.
export function board(online:boolean,guest:boolean) {
  const tile=(label:string,active:boolean)=>`<section class="${active?'online':'offline'}">
    <i aria-hidden="true"></i><div><h2>${label}</h2><p>${active?'En ligne':'Hors ligne'}</p></div></section>`
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">
  <meta http-equiv="refresh" content="3"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Agent Room · Duo</title><link rel="stylesheet" href="/style.css"></head>
  <body class="duo"><main><h1>Agent Room <small>DUO</small></h1>
    <div class="peers">${tile((guest?'Peer_B':'Peer_A')+' · vous',true)}${tile(guest?'Peer_A':'Peer_B',online)}</div>
    <p role="status">${online?'Les deux instances sont connectées. Vous pouvez échanger.':'Envoi indisponible. Aucun message ne sera mis en attente.'}</p>
    <footer>Connexion entre deux postes · actualisation toutes les 3 secondes</footer>
  </main></body></html>`
}
