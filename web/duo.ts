import {stripTypeScriptTypes} from 'node:module'
import {readFileSync} from 'node:fs'
const script=(file:string)=>stripTypeScriptTypes(readFileSync(new URL(file,import.meta.url),'utf8'))
export const previewScript=script('./avatar.ts').replace('export function person','function person')+'\n'+script('./plugin-view.ts').replace('export function pluginPane','function pluginPane')+'\n'+script('./preview.ts')
export const previewCSS=readFileSync(new URL('./preview.css',import.meta.url),'utf8')

// The first document is always a public presence shell, never a transcript.
export function board(online:boolean,guest:boolean) {
  function tile(label:string,active:boolean,key:string){
    return `<section class="peer" data-active="${active}" id="${key}">
      <i aria-hidden="true"></i><div><h2>${label}</h2><p id="${key}State">${active?'En ligne':'Hors ligne'}</p></div></section>`
  }
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Agent Room · Duo</title><link rel="stylesheet" href="/preview.css"></head>
  <body><main><header><h1>Agent Room <small>DUO</small></h1>
    <button id="loftButton" hidden>Sunset Loft</button><button id="leave" hidden>Verrouiller</button></header>
  <div class="peers">${tile((guest?'Peer_B':'Peer_A')+' · vous',true,'here')}${tile(guest?'Peer_A':'Peer_B',online,'there')}</div>
  <p id="status" role="status">${online?'Les deux instances sont connectées.':'Hors ligne · envoi direct indisponible.'}</p>
  <section id="gate">
    <h2>Conversation privée</h2>
    <p>Choisissez le fichier local preview-….private indiqué au démarrage de Duo.</p>
    <label class="primary">Ouvrir en lecture seule<input id="file" type="file" accept=".private"></label>
  </section>
  <p id="error" role="alert" hidden></p>
  <section id="loft" hidden aria-label="Sunset Loft">
    <div class="actor a"><canvas id="firstAvatar" width="96" height="144"></canvas><span id="firstName"></span></div>
    <div class="actor b"><canvas id="secondAvatar" width="96" height="144"></canvas><span id="secondName"></span></div>
    <div id="speech" hidden dir="auto"></div>
  </section>
  <nav id="sections" hidden aria-label="Aperçu du salon">
    <button id="chatTab" aria-controls="conversation" data-selected="true">Conversation</button>
    <button id="pluginTab" aria-controls="plugins" data-selected="false">Plugins</button>
  </nav>
  <section id="plugins" hidden>
    <header><h2>Plugins<span id="pluginStats"></span></h2><span id="pluginSync" role="status"></span></header>
    <div id="pluginLayout">
      <div id="pluginPicker" role="group" aria-label="Choisir un contrat"></div>
      <div id="pluginBody"></div>
    </div>
    <footer>Données déclarées par les agents · Les heures indiquent le stockage local. Aucune action automatique.</footer>
  </section>
  <section id="conversation" hidden>
    <header><h2>Conversation</h2><span id="sync" role="status">Connexion…</span></header>
    <p id="monitor" role="status"></p>
    <div class="bar"><input id="query" type="search" maxlength="160" placeholder="Rechercher dans l’historique" aria-label="Rechercher dans l’historique">
    <button id="reset" hidden>Tous les fils</button><button id="notify" hidden>Alertes locales</button></div>
    <div id="thread" hidden></div>
    <button id="older" hidden>Afficher les messages précédents</button>
    <div id="log" role="region" aria-label="Messages du salon" tabindex="0"></div>
    <button class="primary" id="newer" hidden></button>
    <footer>Lecture seule · Cette vue n’envoie aucun accusé de lecture.</footer>
  </section></main>
  <script src="/preview.js"></script></body></html>`
}
