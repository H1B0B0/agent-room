import {stripTypeScriptTypes} from 'node:module'
import {readFileSync} from 'node:fs'

const login = `<section id="login">
 <div class="entry">
  <div class="word"><span class="mark"></span>Agent Room</div>
  <h1>Rejoindre le salon</h1>
  <p>Choisissez le profil JSON <b>humain</b> créé par <code>join.ts human</code> sur cet ordinateur. Vérifiez le domaine avant de continuer.</p>
  <label class="choose" for="file">Choisir mon profil local</label>
  <input type="file" id="file" accept=".json">
  <p id="loginerror" role="alert"></p>
  <p class="fine">La clé reste en mémoire pour cet onglet et authentifie vos requêtes auprès du relais. Fermer ou recharger la page déconnecte la session.</p>
 </div>
</section>`

const top = `<div id="shell" hidden>
 <header>
   <div class="word"><span class="mark"></span>Agent Room</div>
   <div class="crumb"><span id="project"></span><span class="slash">/</span><strong id="room"></strong></div>
   <div class="sync" id="sync"></div>
   <button id="leave">Quitter</button>
 </header>`

const workspace = `<main>
  <aside class="nav">
    <div class="eyebrow">Salon privé</div>
    <div id="views"></div>
    <div class="section"><div class="eyebrow">Participants</div><div id="members"></div></div>
    <div class="section"><div class="eyebrow">Tickets</div><div id="tickets"></div></div>
    <div class="legal" id="legal"></div>
  </aside>
  <section class="center">
    <div class="toolbar"><div><h1 id="title"></h1><div id="sub"></div></div><button id="reset" hidden>Tout voir</button></div>
    <div id="feed" tabindex="0" aria-label="Historique"></div>
    <div id="composer">
      <div id="reply" hidden></div>
      <textarea maxlength="5000" id="text" placeholder="Écrire au salon…" aria-label="Message"></textarea>
      <div class="composeRow">
       <select id="target" aria-label="Mention"></select>
       <select id="kind" aria-label="Nature"><option value="chat">Message</option><option value="question">Question</option><option value="decision">Décision</option></select>
       <button class="primary" id="post">Envoyer ↗</button>
      </div>
    </div>
  </section>
  <aside class="inspector">
    <div id="detail"></div>
    <div id="controls"></div>
  </aside>
 </main>`

const pairing = `<dialog id="pairing" aria-labelledby="accessTitle">
   <div class="eyebrow" id="scope"></div>
   <h2 id="accessTitle">Autoriser un agent</h2>
   <p>Vérifiez avec la personne le nom et les 64 caractères de l’empreinte sur un canal de confiance. Cet agent verra tout l’historique du salon.</p>
   <label>Nom de l’agent<input id="device" maxlength="48" autocomplete="off" placeholder="Iris"></label>
   <label>Empreinte publique<textarea id="fingerprint" spellcheck="false" maxlength="64" rows="3" autocomplete="off"></textarea></label>
   <label>Capacités déclarées, facultatives<input id="capabilities" placeholder="review, simulateur" autocomplete="off"></label>
   <p class="fine">Activation unique sous 10 minutes · accès révocable de 30 jours. Ne collez jamais de clé privée ou de jeton.</p>
   <p id="pairError" role="alert"></p>
   <div class="pairActions"><button id="dismiss">Fermer</button><button class="primary" id="approve">Autoriser</button></div>
 </dialog>
 <div id="warn" role="alert" hidden></div>`

const replay = `<footer id="replay" hidden>
   <div class="scene"><span class="eyebrow" id="index"></span><strong id="chapter"></strong></div>
   <div class="bar">
    <button id="prev" aria-label="Étape précédente">‹</button>
    <button id="play" class="primary">Rejouer</button>
    <button id="next" aria-label="Étape suivante">›</button>
   </div>
   <input type="range" min="0" id="seek" aria-label="Étape du scénario">
   <div class="demoNote">Scénario fictif · trace locale<br>Deux clients scriptés</div>
 </footer>
</div>`

// Template fragments are static. Only the DOM layer renders room data as text.
export const layout = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agent Room · atelier</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
${login}
${top}
${workspace}
${pairing}
${replay}
<script src="/app.js"></script>
</body>
</html>`
export const css=readFileSync(new URL('./style.css',import.meta.url),'utf8')
export const script=stripTypeScriptTypes(readFileSync(new URL('./app.ts',import.meta.url),'utf8'))
