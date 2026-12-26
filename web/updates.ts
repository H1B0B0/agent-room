type UpdateView={version:string,auto:boolean,busy:boolean,phase:string,last:number,upstream:string,available:string,commit:string,rollback:string}
export function updatePanel(){
  const $=(key:string)=>document.getElementById(key)!
  const button=(key:string)=>$(key) as HTMLButtonElement
  const picker=$('adminFile') as HTMLInputElement
  const panel=$('upgradePanel'),trigger=button('upgrades'),feedback=$('upgradeFeedback')
  let admin='',viewer='',epoch=0,sending=false,latest:UpdateView|undefined
  const phases:Record<string,string>={
    idle:'Aucune vérification effectuée.',checking:'Vérification sur GitHub…',current:'Aucun nouveau correctif signé compatible.',
    available:'Correctif disponible · signature validée par GitHub.',staging:'Préparation et vérification des fichiers…',
    switching:'Sauvegarde et redémarrage du service…',installed:'Correctif installé. Service vérifié.',
    rolledBack:'Version précédente restaurée. Mode automatique désactivé.',
    recovered:'Le démarrage a échoué. Version précédente relancée. Mode automatique désactivé.',
    interrupted:'Bascule interrompue. Vérifiez le service avant de continuer.',
    failed:'Vérification ou installation impossible. Contrôlez la connexion et la publication.',
    busyRoom:'Envoi en cours. Installation reportée.',review:'Ce changement nécessite une mise à jour manuelle.'
  }
  function hide(){
    epoch++
    admin=''
    sending=false
    picker.value=''
    feedback.textContent=''
    panel.hidden=true
  }
  function lock(){
    hide()
    latest=undefined
    viewer=''
    trigger.hidden=true
    for(const id of ['upgrades','buildInfo','upgradeStatus','upgradeDate','candidate','automatic','rollback'])$(id).textContent=''
  }
  function draw(){
    const s=latest
    if(!s)return
    trigger.hidden=false
    trigger.textContent='↑ '+s.version+' · '+(s.available?'Installer '+s.available:'Mises à jour')
    trigger.dataset.ready=String(!!s.available)
    $('buildInfo').textContent='Duo '+s.version+' · Auto '+(s.auto?'activé':'désactivé')
    $('upgradeStatus').textContent=phases[s.phase]||'État indisponible'
    $('upgradeDate').textContent=s.last?'Dernier contrôle · '+new Date(s.last).toLocaleString():''
    $('candidate').textContent=s.available?'Duo '+s.available+' · '+s.commit:
      s.upstream&&s.upstream!==s.version?'Version sur main · '+s.upstream+' (information uniquement)':''
    $('upgradeActions').hidden=!admin
    $('adminPrompt').hidden=!!admin
    $('installPatch').hidden=!s.available
    $('rollback').hidden=!s.rollback
    $('rollback').textContent='Revenir à la '+s.rollback
    $('automatic').textContent=s.auto?'Désactiver le mode auto':'Activer le mode auto'
    for(const id of ['installPatch','automatic','rollback','checkPatch'])
      button(id).disabled=sending||s.busy&&!(s.auto&&id==='automatic')
  }
  function show(status:UpdateView,token:string){
    if(viewer!==token)lock()
    viewer=token
    latest=status
    draw()
  }
  trigger.onclick=()=>{if(panel.hidden){panel.hidden=false;draw()}else hide()}
  $('closeUpgrades').onclick=hide
  window.addEventListener('keydown',e=>{if(e.key==='Escape')hide()})
  picker.onchange=async()=>{
    const file=picker.files?.[0],generation=epoch
    picker.value=''
    if(!file||!viewer)return
    try{
      if(file.size>1024)throw Error()
      const v=JSON.parse(await file.text())
      if(generation!==epoch)return
      if(v.role!=='duo-updates'||v.origin!==location.origin||!/^[-_a-zA-Z0-9]{43}$/.test(v.token))throw Error()
      admin=v.token
      feedback.textContent=''
      draw()
    }catch{if(generation===epoch)feedback.textContent='Choisissez le fichier updates.private de ce poste.'}
  }
  async function submit(action:string,target?:string){
    if(sending||!admin||!viewer||!latest)return
    const prompt=action==='enable'?'Autoriser GitHub et installer automatiquement les correctifs 0.8.x vérifiés sur ce poste ? Le service pourra redémarrer.':
      action==='install'?'Sauvegarder et installer Duo '+latest.available+' ? Le salon se reconnectera après le redémarrage.':
      action==='rollback'?'Revenir à Duo '+target+' et désactiver les mises à jour automatiques ?':''
    if(prompt&&!window.confirm(prompt))return
    const generation=epoch
    sending=true
    draw()
    feedback.textContent=''
    try{
      const res=await fetch('/maintenance',{method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{'Content-Type':'application/json',Authorization:'Maintenance '+admin,'X-Duo-Viewer':'Viewer '+viewer},
        body:JSON.stringify({action,target})})
      if(generation!==epoch)return
      if(!res.ok){
        if(res.status===401)admin=''
        feedback.textContent='Action refusée. Vérifiez la version et les fichiers locaux.'
      }else if(target)feedback.textContent='Après redémarrage, rechargez et ouvrez le nouveau fichier preview-….private.'
    }catch{if(generation===epoch)feedback.textContent='Réponse incertaine. Vérifiez la version avant de réessayer.'}
    finally{if(generation===epoch){sending=false;draw()}}
  }
  $('automatic').onclick=()=>submit(latest?.auto?'disable':'enable')
  $('checkPatch').onclick=()=>submit('check')
  $('installPatch').onclick=()=>submit('install',latest?.commit)
  $('rollback').onclick=()=>submit('rollback',latest?.rollback)
  return {show,lock}
}
