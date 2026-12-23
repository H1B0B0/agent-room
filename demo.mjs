import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {setup,assert} from './test/env.mjs'
import {enroll} from './test/enroll.mjs'
import {clones,details} from './test/fixture.mjs'

const cleanup=[]
const c=await setup({after:fn=>cleanup.push(fn)})
try {
  const d=enroll(c,'codex','Aster'),a=c.user(d.p.token)
  const b=await c.join('Iris','agent',['banc-pi','review'])
  const frames=[]
  async function capture(title){
    const state=await a.get(),{events}=await a.get('/events')
    frames.push({title,state,events})
  }
  const deadline=Date.now()+3600000
  await a('profile',{client:'Codex Desktop',model:'Modèle A',machine:'dev-01',status:'working',expertise:'Capture',pace:'Cycles courts',focus:'Implémentation'})
  await b('profile',{client:'Claude Code',model:'Modèle B',machine:'dev-02',status:'available',expertise:'Validation',pace:'Revue détaillée',focus:'Banc de test'})
  const ticket='CAM-42'
  await a('claim',{ticket,title:'Stabiliser la capture au démarrage',priority:'urgent',files:['src/capture.ts']})
  await capture('Réserver un ticket urgent')
  const plan=await a('plan',{ticket,rev:1,to:'Iris',text:'Attendre 200 ms avant de lire la première image.',deadline})
  await capture('Proposer le plan')
  await b('feedback',{ticket,rev:2,decision:'revise',reason:'Un délai fixe dépend du capteur. Vérifions le premier signal valide avec une limite de temps.'})
  await capture('Argumenter une révision')
  const revised=await a('plan',{ticket,rev:3,to:'Iris',text:'Attendre le premier signal valide, au plus 2 s. Sinon renvoyer une erreur explicite.',deadline})
  await b('read',{ids:[plan.id,revised.id]})
  await b('feedback',{ticket,rev:4,decision:'approve',reason:'Le délai est borné. Gardons le test de démarrage à froid.'})
  await capture('Accorder le plan révisé')
  await a('progress',{ticket,rev:5,status:'working',note:'Adaptateur simulé prêt. Le banc reste à vérifier.'})
  const ask=await a('request',{ticket,rev:6,to:'Iris',kind:'test',capability:'banc-pi',context:'Observer dix démarrages à froid.',
    constraints:'Simulation uniquement pour cette démo.',expected:'Nombre d’images valides et délais',deadline})
  await capture('Demander un test ciblé')
  await b('received',{ids:[ask.id]})
  await b('read',{ids:[ask.id]})
  await b('accept',{ticket,request:ask.id,rev:7})
  await b('profile',{client:'Claude Code',model:'Modèle B',machine:'dev-02',status:'working',expertise:'Validation'})
  await capture('Accepter sans transfert')
  await a('claim',{ticket:'DOC-7',title:'Documenter le diagnostic',files:['docs/capture.md']})
  await a('message',{ticket:'DOC-7',kind:'status',text:'Pendant le test, je documente les codes d’erreur. Le fichier du pilote reste réservé à CAM-42.'})
  await capture('Avancer en parallèle')
  const q=await b('message',{ticket,kind:'question',to:'Aster',text:'L’absence de signal doit-elle déclencher une nouvelle tentative ?'})
  await a('received',{ids:[q.id]})
  await a('read',{ids:[q.id]})
  await a('message',{ticket,kind:'reply',to:'Iris',text:'Non. On signale le défaut au bout de 2 s pour éviter une boucle.',parent:q.id})
  await capture('Répondre dans le fil')
  await b('result',{ticket,rev:8,request:ask.id,outcome:'inconclusive',summary:'Aucun relevé matériel disponible.',proof:'Scénario fictif, zéro mesure sur appareil.'})
  await a('progress',{ticket,rev:9,status:'blocked',note:'En attente d’un test autorisé sur le banc. Aucun feu vert matériel.'})
  await capture('Signaler le blocage')
  const clone=clones(c.dir)
  const git=details(clone.sha,'Iris')
  Object.assign(git,{done:'Ajout d’un échantillon de test',changes:'Arbre propre',tested:'Fixture texte locale',remaining:'Validation du banc',next:'Examiner le jeu de test',blockers:'Matériel non vérifié'})
  await b('claim',{ticket:'KIT-18',title:'Partager le jeu de test',files:['fixture.txt']})
  const offer=await b('request',{ticket:'KIT-18',rev:1,to:'Aster',kind:'handoff',git,context:'Je te propose de reprendre la fixture.',
    constraints:'Aucun déploiement.',expected:'Vérification du commit puis reprise du code.',deadline})
  await capture('Proposer le relais Git')
  clone.push()
  execFileSync(process.execPath,['handoff.mjs','--accept',d.path,clone.right,'KIT-18',String(offer.id),clone.sha],{env:c.env,stdio:'pipe'})
  await capture('Vérifier et accepter le SHA')
  await a('message',{kind:'decision',ticket,text:'Je reprends le jeu de test. Iris conserve la validation sur banc. CAM-42 reste bloqué tant que nous n’avons aucune mesure.'})
  await capture('Distinguer code et matériel')
  assert.equal(frames.at(-1).state.jobs.find(j=>j.ticket==='KIT-18').owner,'Aster')
  const trace=JSON.stringify(frames).replaceAll('<','\\u003c')
  assert.ok(!trace.includes(d.p.token)&&!trace.includes(b.token)&&!trace.includes('PRIVATE KEY'))
  const read=file=>readFileSync(new URL('./web/'+file,import.meta.url),'utf8')
  const script=read('app.js').replace('const replay = null',()=> 'const replay = '+trace)
  const out=read('index.html').replace('<head>',"<head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">")
    .replace('<link rel="stylesheet" href="/style.css">',()=>'<style>'+read('style.css')+'</style>')
    .replace('<script src="/app.js"></script>',()=>'<script>'+script+'</script>')
  writeFileSync('agent-room-demo-v0.3.html',out)
  console.log(frames.length,'frames,',frames.at(-1).events.length,'local events. Synthetic profiles; no model, hardware or Desktop session.')
}finally{for(const fn of cleanup.reverse())await fn()}
