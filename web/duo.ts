import {stripTypeScriptTypes} from 'node:module'
import {readFileSync} from 'node:fs'

const script=(file:string)=>stripTypeScriptTypes(readFileSync(new URL(file,import.meta.url),'utf8'))
export const previewScript=['avatar','room-art','loft','plugin-view','updates','preview']
  .map(name=>script('./'+name+'.ts').replace(/^export function /gm,'function ')).join('\n')
export const previewCSS=readFileSync(new URL('./preview.css',import.meta.url),'utf8')

// The Studio glyphs use one bit per pixel. No remote resources or fonts.
const icons:Record<string,number[]>={
 chat:[126,129,129,165,129,126,40,48],expand:[231,129,165,24,24,165,129,231],
 house:[24,60,102,195,126,90,90,126],meeting:[24,24,0,126,165,165,126,0],
 bolt:[12,24,48,126,12,24,48,32],style:[102,153,129,66,66,66,66,126],
 eye:[0,60,66,153,153,66,60,0],reset:[60,66,129,161,225,129,66,60],
 lock:[60,66,66,255,231,231,255,255],bell:[24,60,66,66,129,255,0,24],
 search:[112,136,136,136,116,8,4,2],key:[112,136,136,116,8,4,3,2]
}
function icon(name:string){
  const rows=name==='logo'?['.....kkk.....','...kkgggkk...','.kkgggggggkk.','kggggtttggggk','kkkktkkktkkkk','.ktttttttttk.','.ktkktttkktk.','.ktkktttkktk.','.ktttkkktttk.','.ktttkgktttk.','.ktttkgktttk.','kkkkkkkkkkkkk']:
    icons[name].map(n=>n.toString(2).padStart(8,'0').replaceAll('1','k'))
  return `<svg aria-hidden="true" viewBox="0 0 ${rows[0].length} ${rows.length}" shape-rendering="crispEdges">`+
    Object.entries({k:'currentColor',g:'#fa784d',t:'#ffd778'}).map(([key,color])=>{
      const path=rows.map((r,y)=>[...r].map((p,x)=>p===key?'M'+x+' '+y+'h1v1h-1Z':'').join('')).join('')
      return path?`<path fill="${color}" d="${path}"/>`:''
    }).join('')+'</svg>'
}
export function board(online:boolean,guest:boolean) {
  function tile(label:string,active:boolean,key:string){
    return `<div class="peer" data-active="${active}" id="${key}">
      <i></i><b>${label}</b> <span id="${key}State">${active?'En ligne':'Hors ligne'}</span></div>`
  }
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Agent Room · Sunset Loft</title><link rel="stylesheet" href="/preview.css"></head>
  <body><main id="shell">
  <header class="top">
    <h1>${icon('logo')}Agent Room</h1><b class="brand">Sunset Loft</b><small>DUO</small>
    <div class="portraits" id="portraits" hidden><canvas id="headA" width="40" height="40"></canvas><canvas id="headB" width="40" height="40"></canvas></div>
    <div class="peers">${tile((guest?'Peer_B':'Peer_A')+' · vous',true,'here')}${tile(guest?'Peer_A':'Peer_B',online,'there')}</div>
    <button id="notify" hidden>${icon('bell')}<span id="noticeLabel">Alertes</span></button>
    <button id="leave" hidden class="primary" aria-label="Verrouiller">${icon('lock')}<span>Verrouiller</span></button>
  </header>
  <section id="gate">
    <h2>${icon('key')} Salon privé</h2>
    <p>Choisissez le fichier local <b>preview-….private</b> indiqué au démarrage de Duo.</p>
    <label class="primary">Ouvrir en lecture seule<input id="file" type="file" accept=".private"></label>
    <p id="error" role="alert" hidden></p>
  </section>
  <section id="loft" hidden aria-label="Sunset Loft">
    <div id="stage">
      <img id="haze" alt="" draggable="false">
      <div id="world">
        <img id="loftArt" class="scenery" alt="" draggable="false" src="/loft.png">
        <img id="roomArt" hidden class="scenery" alt="" draggable="false" src="/wall.png">
        <canvas id="furniture" hidden width="1088" height="816"></canvas>
        <canvas id="cat" width="54" height="24" aria-hidden="true"></canvas>
        <button class="actor a" id="actorA"><canvas id="firstAvatar" width="96" height="144"></canvas><span id="firstName"></span></button>
        <button class="actor b" id="actorB"><canvas id="secondAvatar" width="96" height="144"></canvas><span id="secondName"></span></button>
        <div id="tail" hidden><div id="speech" hidden dir="auto"></div></div>
      </div>
      <div class="hud">
        <button id="place" class="tile">LOFT ▾</button>
        <button id="rooms" class="tile">Pièces ＋</button>
        <button id="quiet" class="tile" title="Afficher ou masquer les bulles" aria-label="Bulles" aria-pressed="true">${icon('eye')}</button>
      </div>
      <div id="editor" hidden role="region" aria-label="Réglages visuels locaux">
        <header><h2 id="editorTitle"></h2><button id="close" aria-label="Fermer">×</button></header>
        <div id="choices"></div>
        <p>Décor local à cet onglet · Même conversation Duo</p>
      </div>
    </div>
    <div class="tools">
      <div id="where" role="status"><span id="whereA"></span><span id="whereB"></span></div>
      <button id="extensions">${icon('bolt')}Plugins</button>
      <button id="wardrobe">${icon('style')}Vestiaire</button>
    </div>
  </section>
  <aside id="dock" hidden>
    <header><h2>${icon('chat')} Salon Duo</h2>
    <button id="loftButton" hidden title="Agrandir ou réduire le panneau" aria-label="Agrandir le panneau">${icon('expand')}</button></header>
    <nav id="sections" hidden aria-label="Aperçu du salon">
      <button id="chatTab" aria-controls="conversation" data-selected="true">Conversation</button>
      <button id="pluginTab" aria-controls="plugins" data-selected="false">Plugins</button>
    </nav>
    <section id="plugins" hidden>
      <header><h2>Plugins<span id="pluginStats"></span></h2><span id="pluginSync" role="status"></span></header>
      <div id="pluginLayout"><div id="pluginPicker" role="group" aria-label="Choisir un contrat"></div><div id="pluginBody"></div></div>
      <footer>Données des agents · Heures de stockage locales · Lecture seule</footer>
    </section>
    <section id="conversation" hidden>
      <div class="filters"><span id="thread" hidden></span><button id="reset" hidden>Tous les fils</button></div>
      <button id="older" hidden>Messages précédents ↑</button>
      <div id="log" role="region" aria-label="Messages du salon" tabindex="0"></div>
      <button class="primary" id="newer" hidden></button>
      <label class="search">${icon('search')}<input id="query" type="search" maxlength="160" placeholder="Rechercher dans l’historique" aria-label="Rechercher dans l’historique"></label>
      <footer><b id="sync" role="status">Connexion…</b><p id="monitor" role="status"></p></footer>
    </section>
  </aside>
  <footer id="duoFoot">
  <button id="upgrades" hidden aria-controls="upgradePanel"></button>
  <p id="status" role="status">${online?'Les deux instances sont connectées.':'Hors ligne · envoi direct indisponible.'}</p>
  </footer>
  <section id="upgradePanel" hidden aria-labelledby="upgradeTitle">
    <header><h2 id="upgradeTitle">Mises à jour</h2><button id="closeUpgrades" aria-label="Fermer les mises à jour">×</button></header>
    <b id="buildInfo"></b>
    <p id="upgradeStatus" role="status"></p><p id="candidate"></p><p id="upgradeDate"></p>
    <p>Source · H1B0B0/agent-room sur GitHub. Le mode auto vérifie les correctifs 0.8.x toutes les 6 h. Il autorise le téléchargement de code et le redémarrage du service. Le connecteur MCP reste inchangé.</p>
    <label id="adminPrompt">Pour gérer ce poste, ouvrez <b>updates.private</b> à côté de votre fichier de lecture. Gardez ces fichiers privés.
      <input id="adminFile" type="file" accept=".private"></label>
    <div id="upgradeActions" hidden>
      <button id="checkPatch" class="tile">Vérifier sur GitHub</button>
      <button id="automatic" class="tile"></button>
      <button id="installPatch" hidden class="primary">Mettre à jour</button>
      <button id="rollback" hidden class="tile"></button>
    </div>
    <p id="upgradeFeedback" role="alert"></p>
  </section>
  </main><script src="/preview.js"></script></body></html>`
}
